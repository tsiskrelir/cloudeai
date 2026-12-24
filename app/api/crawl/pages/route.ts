// app/api/crawl/pages/route.ts — HTTP entry of one crawl step for the browser crawler
// (the logic is in lib/crawl/serverApi.ts, shared with the background worker).
import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { crawlPages, CrawlApiError } from '@/lib/crawl/serverApi';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, 'crawlpages', 40);
  if (limited) return limited;
  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(request, 64 * 1024);
  } catch (e) {
    if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }
  try {
    return NextResponse.json(await crawlPages(body));
  } catch (e) {
    if (e instanceof CrawlApiError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
