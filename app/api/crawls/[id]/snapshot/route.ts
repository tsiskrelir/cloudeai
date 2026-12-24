// app/api/crawls/[id]/snapshot/route.ts — the full crawl of a background
// crawl, to open its report again in the browser.
import { NextRequest, NextResponse } from 'next/server';
import { withUser, NO_STORE } from '@/lib/auth/request';
import { crawlSnapshot } from '@/lib/jobs/crawlJob';
import { isUuid } from '@/lib/db/authz';
import { rateLimit } from '@/lib/security/rateLimit';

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
