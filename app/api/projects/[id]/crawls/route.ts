// app/api/projects/[id]/crawls/route.ts — crawl history of a project: list,
// and save a finished browser crawl (idempotent by key).
import { NextRequest, NextResponse } from 'next/server';
import { withUser, NO_STORE } from '@/lib/auth/request';
import { listCrawls, saveCrawl, configurationHash } from '@/lib/db/crawls';
import { validateHistoricCrawl } from '@/lib/crawl/history';
import { isUuid } from '@/lib/db/authz';
import { InputError } from '@/lib/db/projects';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { rateLimit } from '@/lib/security/rateLimit';
import { APP_VERSION } from '@/lib/audit/version';
import type { SiteScore } from '@/lib/crawl/scoringTypes';

export const runtime = 'nodejs';
export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'projects', 120);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => NextResponse.json({ crawls: await listCrawls(sql, user.id, id, { before: request.nextUrl.searchParams.get('before') || undefined }) }, { headers: NO_STORE }));
}

export async function POST(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'crawl-save', 20);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => {
    let body: { historic?: unknown; score?: unknown; idempotencyKey?: unknown; label?: unknown; coverage?: unknown };
    try { body = await readJsonBody(request, 4 * 1024 * 1024); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
    const problem = validateHistoricCrawl(body.historic);
    if (problem) throw new InputError(problem);
    const historic = body.historic as Parameters<typeof saveCrawl>[3]['historic'];
    const score = body.score && typeof body.score === 'object' && typeof (body.score as SiteScore).scoringVersion === 'string' ? body.score as SiteScore : null;
    const crawlId = await saveCrawl(sql, user.id, id, {
      historic, score, crawlerVersion: APP_VERSION, configurationHash: configurationHash(historic.scope),
      coverage: body.coverage && typeof body.coverage === 'object' ? { ...(body.coverage as object), origin: 'browser' } : { origin: 'browser' },
      idempotencyKey: String(body.idempotencyKey ?? '').slice(0, 200), label: typeof body.label === 'string' ? body.label.slice(0, 120) : null,
    });
    return NextResponse.json({ id: crawlId }, { status: 201, headers: NO_STORE });
  }, { mutating: true });
}
