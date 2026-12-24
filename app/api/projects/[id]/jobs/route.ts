// app/api/projects/[id]/jobs/route.ts — background crawls of a project:
// list, and start one (by a user; there are no scheduled crawls).
import { NextRequest, NextResponse, after } from 'next/server';
import { withUser, NO_STORE } from '@/lib/auth/request';
import { enqueueJob, listJobs } from '@/lib/jobs/queue';
import { backgroundSettings, CRAWL_JOB } from '@/lib/jobs/crawlJob';
import { inlineWork } from '@/lib/jobs/runner';
import { getProject } from '@/lib/db/projects';
import { isUuid } from '@/lib/db/authz';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { rateLimit } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';
export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'jobs', 120);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => NextResponse.json({ jobs: (await listJobs(sql, user.id, id)).map(({ payload, ...j }) => ({ ...j, settings: payload.settings, label: payload.label ?? null })) }, { headers: NO_STORE }));
}

export async function POST(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'jobs-start', 6);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => {
    let body: { settings?: unknown; label?: unknown; idempotencyKey?: unknown };
    try { body = await readJsonBody(request, 256 * 1024); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
    const project = await getProject(sql, user.id, id);
    const settings = backgroundSettings(body.settings, project.startUrl);
    const job = await enqueueJob(sql, user.id, id, CRAWL_JOB, { settings, label: typeof body.label === 'string' ? body.label.slice(0, 120) : null }, String(body.idempotencyKey ?? ''));
    after(() => inlineWork(sql, 50_000));
    return NextResponse.json({ job: { ...job, payload: undefined, settings } }, { status: 201, headers: NO_STORE });
  }, { mutating: true });
}
