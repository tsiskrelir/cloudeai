// app/api/crawls/[id]/route.ts — one saved crawl: read, rename, delete.
import { NextRequest, NextResponse } from 'next/server';
import { withUser, NO_STORE } from '@/lib/auth/request';
import { getHistoricCrawl, getCrawlScore, renameCrawl, deleteCrawl } from '@/lib/db/crawls';
import { isUuid } from '@/lib/db/authz';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { rateLimit } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';
type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'projects', 120);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => NextResponse.json({ crawl: await getHistoricCrawl(sql, user.id, id), score: await getCrawlScore(sql, user.id, id) }, { headers: NO_STORE }));
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'projects-write', 60);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => {
    let body: { label?: unknown };
    try { body = await readJsonBody(request, 4 * 1024); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
    await renameCrawl(sql, user.id, id, typeof body.label === 'string' ? body.label : null);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }, { mutating: true });
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'projects-write', 30);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => { await deleteCrawl(sql, user.id, id); return NextResponse.json({ ok: true }, { headers: NO_STORE }); }, { mutating: true });
}
