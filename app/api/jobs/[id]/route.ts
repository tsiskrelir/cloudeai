// app/api/jobs/[id]/route.ts — one background crawl: status, and pause,
// resume, cancel or retry. Watching a job also gives the worker time.
import { NextRequest, NextResponse, after } from 'next/server';
import { withUser, NO_STORE } from '@/lib/auth/request';
import { getJob, controlJob, type JobAction } from '@/lib/jobs/queue';
import { inlineWork } from '@/lib/jobs/runner';
import { isUuid } from '@/lib/db/authz';
import { InputError } from '@/lib/db/projects';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { rateLimit } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';
export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

const view = ({ payload, ...j }: Awaited<ReturnType<typeof getJob>>) => ({ ...j, settings: payload.settings, label: payload.label ?? null });

export async function GET(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'jobs', 120);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => {
    const job = await getJob(sql, user.id, id);
    const stale = job.state === 'running' && (!job.heartbeatAt || Date.now() - Date.parse(job.heartbeatAt) > 120_000);
    if (job.state === 'queued' || stale) after(() => inlineWork(sql, 50_000));
    return NextResponse.json({ job: view(job) }, { headers: NO_STORE });
  });
}

export async function POST(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'jobs-control', 30);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => {
    let body: { action?: unknown };
    try { body = await readJsonBody(request, 1024); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
    const action = String(body.action) as JobAction;
    if (!['pause', 'resume', 'cancel', 'retry'].includes(action)) throw new InputError('Unknown action');
    const job = await controlJob(sql, user.id, id, action);
    if (job.state === 'queued') after(() => inlineWork(sql, 50_000));
    return NextResponse.json({ job: view(job) }, { headers: NO_STORE });
  }, { mutating: true });
}
