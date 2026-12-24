// app/api/crawl/ai-access/route.ts — llms.txt and the answers to AI and search
// crawler user agents for one page, started by the user from the crawl report.
import { NextRequest, NextResponse } from 'next/server';
import { assertPublicDestination, BlockedRequestError } from '@/lib/security/netguard';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { checkAiAccess } from '@/lib/crawl/aiAccess';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  let body: { url?: unknown };
  try { body = await readJsonBody(request, 8 * 1024); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  if (!url) return NextResponse.json({ error: 'url is required' }, { status: 400 });
  const limited = await rateLimit(request, 'ai-access', 6);
  if (limited) return limited;
  try { await assertPublicDestination(url); } catch (e) { return NextResponse.json({ error: e instanceof BlockedRequestError ? e.message : 'Invalid URL' }, { status: 400 }); }
  try {
    return NextResponse.json(await checkAiAccess(url), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[crawl/ai-access]', e);
    return NextResponse.json({ error: 'Check failed' }, { status: 500 });
  }
}
