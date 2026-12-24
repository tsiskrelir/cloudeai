// lib/jobs/queue.ts
//
// Background jobs in PostgreSQL. A worker claims a job with a lease
// (FOR UPDATE SKIP LOCKED), renews the lease while it works, keeps a
// checkpoint, and gives the job back at the end of its time slice. A job
// whose lease runs out (the worker died) is taken over by the next worker and
// counts as a failed attempt. Pause and cancel are asked for through
// `control` while a worker holds the job, and applied at once otherwise.
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Sql } from '../db/client';
import { requireProject, requireWorkspace, AccessError } from '../db/authz';
import { InputError } from '../db/projects';

export type JobState = 'queued' | 'running' | 'paused' | 'cancelled' | 'failed' | 'succeeded';
export type JobAction = 'pause' | 'resume' | 'cancel' | 'retry';

export interface Job {
  id: string; workspaceId: string; projectId: string | null; kind: string; state: JobState;
  payload: Record<string, unknown>; progress: Record<string, unknown>; attempts: number; maxAttempts: number;
  control: 'pause' | 'cancel' | null; error: string | null; createdBy: string | null; resultId: string | null;
  createdAt: string; startedAt: string | null; finishedAt: string | null; heartbeatAt: string | null; hasCheckpoint: boolean;
}

/** At most this many unfinished jobs per workspace. */
export const MAX_ACTIVE_JOBS = 3;

const toJob = (r: Record<string, unknown>): Job => ({
  id: r.id as string, workspaceId: r.workspace_id as string, projectId: (r.project_id as string) ?? null, kind: r.kind as string,
  state: r.state as JobState, payload: (r.payload as Record<string, unknown>) ?? {}, progress: (r.progress as Record<string, unknown>) ?? {},
  attempts: r.attempts as number, maxAttempts: r.max_attempts as number, control: (r.control as Job['control']) ?? null,
  error: (r.error as string) ?? null, createdBy: (r.created_by as string) ?? null, resultId: (r.result_id as string) ?? null,
  createdAt: String(r.created_at), startedAt: r.started_at ? String(r.started_at) : null, finishedAt: r.finished_at ? String(r.finished_at) : null,
  heartbeatAt: r.heartbeat_at ? String(r.heartbeat_at) : null, hasCheckpoint: !!r.has_checkpoint,
});
const COLS = 'id, workspace_id, project_id, kind, state, payload, progress, attempts, max_attempts, control, error, created_by, result_id, created_at, started_at, finished_at, heartbeat_at, (checkpoint_blob IS NOT NULL) AS has_checkpoint';

export async function enqueueJob(sql: Sql, userId: string, projectId: string, kind: string, payload: Record<string, unknown>, idempotencyKey: string): Promise<Job> {
  const p = await requireProject(sql, userId, projectId, 'editor');
  const key = idempotencyKey.slice(0, 200);
  if (!key) throw new InputError('An idempotency key is required');
  const [existing] = await sql.unsafe(`SELECT ${COLS} FROM background_jobs WHERE workspace_id = $1 AND idempotency_key = $2`, [p.workspaceId, key]);
  if (existing) return toJob(existing);
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM background_jobs WHERE workspace_id = ${p.workspaceId} AND state IN ('queued', 'running', 'paused')`;
  if (n >= MAX_ACTIVE_JOBS) throw new InputError(`This workspace already has ${n} unfinished background crawls. Wait for one to finish, or cancel one.`);
  const [row] = await sql.unsafe(`INSERT INTO background_jobs (workspace_id, project_id, kind, payload, idempotency_key, created_by)
    VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (workspace_id, idempotency_key) DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key RETURNING ${COLS}`,
    [p.workspaceId, projectId, kind, sql.json(payload as never) as never, key, userId]);
  return toJob(row);
}

export async function getJob(sql: Sql, userId: string, jobId: string): Promise<Job> {
  const [row] = await sql.unsafe(`SELECT ${COLS} FROM background_jobs WHERE id = $1`, [jobId]);
  if (!row) throw new AccessError();
  await requireWorkspace(sql, userId, row.workspace_id as string);
  return toJob(row);
}

export async function listJobs(sql: Sql, userId: string, projectId: string, limit = 20): Promise<Job[]> {
  await requireProject(sql, userId, projectId);
  const rows = await sql.unsafe(`SELECT ${COLS} FROM background_jobs WHERE project_id = $1 ORDER BY created_at DESC LIMIT $2`, [projectId, Math.min(100, limit)]);
  return rows.map(toJob);
}

/** Pause, resume, cancel or retry, by a member who may edit the project. */
export async function controlJob(sql: Sql, userId: string, jobId: string, action: JobAction): Promise<Job> {
  const job = await getJob(sql, userId, jobId);
  await requireWorkspace(sql, userId, job.workspaceId, 'editor');
  const s = job.state;
  const bad = () => { throw new InputError(`A ${s} crawl cannot be ${action === 'retry' ? 'retried' : action + 'd'}.`); };
  if (action === 'pause') {
    if (s === 'queued') await sql`UPDATE background_jobs SET state = 'paused' WHERE id = ${jobId} AND state = 'queued'`;
    else if (s === 'running') await sql`UPDATE background_jobs SET control = 'pause' WHERE id = ${jobId} AND state = 'running'`;
    else bad();
  } else if (action === 'cancel') {
    if (s === 'queued' || s === 'paused' || s === 'failed') await sql`UPDATE background_jobs SET state = 'cancelled', control = NULL, checkpoint_blob = NULL, finished_at = now() WHERE id = ${jobId} AND state = ${s}`;
    else if (s === 'running') await sql`UPDATE background_jobs SET control = 'cancel' WHERE id = ${jobId} AND state = 'running'`;
    else bad();
  } else if (action === 'resume') {
    if (s === 'paused') await sql`UPDATE background_jobs SET state = 'queued', control = NULL, run_after = now() WHERE id = ${jobId} AND state = 'paused'`;
    else if (s === 'running' && job.control === 'pause') await sql`UPDATE background_jobs SET control = NULL WHERE id = ${jobId} AND state = 'running'`;
    else bad();
  } else if (action === 'retry') {
    // Continues from the last checkpoint with a fresh set of attempts.
    if (s === 'failed') await sql`UPDATE background_jobs SET state = 'queued', attempts = 0, error = NULL, run_after = now(), finished_at = NULL WHERE id = ${jobId} AND state = 'failed'`;
    else bad();
  } else bad();
  return getJob(sql, userId, jobId);
}

/* ---- Worker side (no user: the job carries its owner) ---- */

export interface Claimed extends Job { checkpoint: Buffer | null }

/** Takes the next ready job, or one whose worker stopped renewing its lease. */
export async function claimJob(sql: Sql, workerId: string, leaseMs: number, kinds: string[]): Promise<Claimed | null> {
  for (;;) {
    const [row] = await sql.unsafe(`UPDATE background_jobs j SET state = 'running', locked_by = $1, lease_until = now() + make_interval(secs => $2),
        heartbeat_at = now(), started_at = coalesce(started_at, now()),
        attempts = CASE WHEN j.state = 'running' THEN j.attempts + 1 ELSE j.attempts END
      WHERE id = (SELECT id FROM background_jobs WHERE kind = ANY($3) AND run_after <= now()
                    AND (state = 'queued' OR (state = 'running' AND lease_until < now()))
                  ORDER BY run_after, created_at FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING ${COLS}, checkpoint_blob`, [workerId, leaseMs / 1000, kinds]);
    if (!row) return null;
    const job = { ...toJob(row), checkpoint: (row.checkpoint_blob as Buffer) ?? null };
    if (job.attempts >= job.maxAttempts) {
      await sql`UPDATE background_jobs SET state = 'failed', locked_by = NULL, lease_until = NULL, finished_at = now(),
        error = coalesce(error, 'The worker stopped before finishing, too many times.') WHERE id = ${job.id}`;
      continue;
    }
    if (job.control === 'cancel') { await finishJob(sql, job.id, workerId, 'cancelled'); continue; }
    if (job.control === 'pause') { await releaseJob(sql, job.id, workerId, 'paused'); continue; }
    return job;
  }
}

/** Renews the lease; returns the control asked for, or 'lost' when the job is no longer ours. */
export async function heartbeat(sql: Sql, jobId: string, workerId: string, leaseMs: number, progress: Record<string, unknown>): Promise<'ok' | 'pause' | 'cancel' | 'lost'> {
  const [row] = await sql`UPDATE background_jobs SET lease_until = now() + make_interval(secs => ${leaseMs / 1000}), heartbeat_at = now(), progress = ${sql.json(progress as never)}
    WHERE id = ${jobId} AND locked_by = ${workerId} AND state = 'running' RETURNING control`;
  if (!row) return 'lost';
  return (row.control as 'pause' | 'cancel' | null) ?? 'ok';
}

export const packCheckpoint = (snapshot: unknown) => gzipSync(Buffer.from(JSON.stringify(snapshot)));
export const unpackCheckpoint = <T>(blob: Buffer) => JSON.parse(gunzipSync(blob).toString('utf8')) as T;

export async function saveCheckpoint(sql: Sql, jobId: string, workerId: string, blob: Buffer): Promise<boolean> {
  if (blob.length > 64 * 1024 * 1024) throw new Error('Checkpoint too large');
  const r = await sql`UPDATE background_jobs SET checkpoint_blob = ${blob} WHERE id = ${jobId} AND locked_by = ${workerId} AND state = 'running'`;
  return r.count === 1;
}

/** Gives the job back: ready for the next slice ('queued', optionally after a delay) or paused. */
export async function releaseJob(sql: Sql, jobId: string, workerId: string, state: 'queued' | 'paused', delayMs = 0, error: string | null = null): Promise<void> {
  await sql`UPDATE background_jobs SET state = ${state}, locked_by = NULL, lease_until = NULL, control = NULL,
    run_after = now() + make_interval(secs => ${delayMs / 1000}), error = ${error}
    WHERE id = ${jobId} AND locked_by = ${workerId}`;
}

export async function finishJob(sql: Sql, jobId: string, workerId: string, state: 'succeeded' | 'failed' | 'cancelled', extra: { error?: string; resultId?: string } = {}): Promise<void> {
  await sql`UPDATE background_jobs SET state = ${state}, locked_by = NULL, lease_until = NULL, control = NULL, finished_at = now(),
    error = ${extra.error ?? null}, result_id = ${extra.resultId ?? null},
    checkpoint_blob = CASE WHEN ${state} = 'failed' THEN checkpoint_blob ELSE NULL END
    WHERE id = ${jobId} AND locked_by = ${workerId}`;
}

/** A failed slice: retried with back-off until max_attempts, then failed (checkpoint kept for a manual retry). */
export async function failAttempt(sql: Sql, job: Job, workerId: string, error: string): Promise<'retry' | 'failed'> {
  const attempts = job.attempts + 1;
  if (attempts >= job.maxAttempts) {
    await sql`UPDATE background_jobs SET attempts = ${attempts} WHERE id = ${job.id} AND locked_by = ${workerId}`;
    await finishJob(sql, job.id, workerId, 'failed', { error });
    return 'failed';
  }
  await sql`UPDATE background_jobs SET attempts = ${attempts} WHERE id = ${job.id} AND locked_by = ${workerId}`;
  await releaseJob(sql, job.id, workerId, 'queued', 30_000 * 2 ** (attempts - 1), error);
  return 'retry';
}
