// app/api/crawl/sample/route.ts
//
// One sampled measurement of one crawled page, started by the user from the
// crawl report: Core Web Vitals through PageSpeed Insights (kind "cwv"), or a
// headless Chromium render with raw-versus-rendered and mobile-versus-desktop
// comparison and an axe-core accessibility run (kind "render"). One URL per
// request keeps each call inside the function time limit; the report asks for
// at most MAX_SAMPLES pages.
import { NextRequest, NextResponse } from 'next/server';
import { assertPublicDestination, BlockedRequestError } from '@/lib/security/netguard';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { compactCwv, compactRender } from '@/lib/crawl/samples';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  let body: { url?: unknown; kind?: unknown };
  try { body = await readJsonBody(request, 8 * 1024); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
  const kind = body.kind === 'render' ? 'render' : body.kind === 'cwv' ? 'cwv' : null;
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  if (!kind || !url) return NextResponse.json({ error: 'kind and url are required' }, { status: 400 });
  const limited = await rateLimit(request, kind === 'render' ? 'render' : 'pagespeed', kind === 'render' ? 12 : 20);
  if (limited) return limited;
  try { await assertPublicDestination(url); } catch (e) { return NextResponse.json({ error: e instanceof BlockedRequestError ? e.message : 'Invalid URL' }, { status: 400 }); }
  try {
    if (kind === 'cwv') {
      const { getPageSpeedInsights } = await import('@/lib/fetch/pagespeed');
      return NextResponse.json(compactCwv(url, await getPageSpeedInsights(url, 'mobile')), { headers: { 'Cache-Control': 'no-store' } });
    }
    if (process.env.RENDERING_DISABLED === '1') return NextResponse.json({ error: 'Browser rendering is turned off on this server.' }, { status: 503 });
    const { renderPage } = await import('@/lib/render/renderPage');
    return NextResponse.json(compactRender(await renderPage(url, { axe: true, screenshot: false })), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[crawl/sample]', e);
    return NextResponse.json({ error: 'Measurement failed' }, { status: 500 });
  }
}
