// app/api/crawls/[id]/snapshot/route.ts — the full data of a saved crawl, to
// open its report again in the browser (GET), and its upload for crawls saved
// from the browser (PUT, gzip-compressed JSON).
import { NextRequest, NextResponse } from 'next/server';
import { withUser, NO_STORE } from '@/lib/auth/request';
import { crawlSnapshot } from '@/lib/jobs/crawlJob';
import { isUuid } from '@/lib/db/authz';
import { rateLimit } from '@/lib/security/rateLimit';
import { readRawBody, BodyError } from '@/lib/security/body';
import { storeCrawlSnapshot, MAX_SNAPSHOT_UPLOAD } from '@/lib/db/crawls';

export const runtime = 'nodejs';
export const maxDuration = 60;
type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'snapshot', 20);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => {
    const snapshot = await crawlSnapshot(sql, user.id, id);
    if (!snapshot) return NextResponse.json({ error: 'This crawl was saved without its full data (browser crawls keep only the history record).' }, { status: 404, headers: NO_STORE });
    return NextResponse.json({ snapshot }, { headers: NO_STORE });
  });
}

export async function PUT(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'snapshot-upload', 10);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => {
    let gz: Buffer;
    try { gz = await readRawBody(request, MAX_SNAPSHOT_UPLOAD); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
    return NextResponse.json(await storeCrawlSnapshot(sql, user.id, id, gz), { headers: NO_STORE });
  }, { mutating: true });
}
