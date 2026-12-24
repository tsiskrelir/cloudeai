// lib/db/artifacts.ts — storage for large crawl artifacts (full crawl
// snapshots, exports). Stored gzip-compressed in the `artifacts` table, scoped
// to a workspace. An object-store backend can implement the same interface;
// it is not wired up yet because the artifacts are private and the store must
// support private, authenticated reads (see docs/DATABASE.md).
import { gzipSync, gunzipSync } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import type { Sql } from './client';
import { requireWorkspace } from './authz';

/** Upper bound per artifact after compression. */
export const MAX_ARTIFACT_BYTES = 32 * 1024 * 1024;

export async function putArtifact(sql: Sql, userId: string, workspaceId: string, contentType: string, body: Buffer | string, ttlDays: number | null = null): Promise<string> {
  await requireWorkspace(sql, userId, workspaceId, 'editor');
  const raw = typeof body === 'string' ? Buffer.from(body) : body;
  const gz = gzipSync(raw);
  if (gz.length > MAX_ARTIFACT_BYTES) throw new Error(`Artifact too large (${gz.length} bytes compressed)`);
  const key = `${workspaceId}/${randomUUID()}`;
  await sql`INSERT INTO artifacts (key, workspace_id, content_type, body, size, expires_at)
    VALUES (${key}, ${workspaceId}, ${contentType}, ${gz}, ${raw.length}, ${ttlDays ? new Date(Date.now() + ttlDays * 86_400_000) : null})`;
  return key;
}

export async function getArtifact(sql: Sql, userId: string, key: string): Promise<{ contentType: string; body: Buffer } | null> {
  const [a] = await sql`SELECT workspace_id, content_type, body FROM artifacts WHERE key = ${key} AND (expires_at IS NULL OR expires_at > now())`;
  if (!a) return null;
  await requireWorkspace(sql, userId, a.workspace_id as string);
  return { contentType: a.content_type as string, body: gunzipSync(a.body as Buffer) };
}

/** Deletes expired artifacts; run from the retention job or `npm run db:cleanup`. */
export async function deleteExpiredArtifacts(sql: Sql): Promise<number> {
  const r = await sql`DELETE FROM artifacts WHERE expires_at IS NOT NULL AND expires_at <= now()`;
  return r.count;
}
