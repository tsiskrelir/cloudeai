// app/api/render/route.ts
//
// Renders a page in headless Chromium (phone viewport) and compares it with
// the HTML the server sent. Runs after the audit; the result is signed on its
// own and attached to the audit in the browser.
import { NextRequest, NextResponse } from 'next/server';
import { assertPublicDestination, BlockedRequestError } from '@/lib/security/netguard';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { signResult } from '@/lib/security/signature';

export const runtime = 'nodejs';
// Starting Chromium takes 2-5 s on a cold function; the page itself up to 20 s.
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  try {
    if (process.env.RENDERING_DISABLED === '1') {
      return NextResponse.json({ error: 'Browser rendering is turned off on this server.' }, { status: 503 });
    }
    // A browser costs far more than a fetch.
    const limited = await rateLimit(request, 'render', 6);
    if (limited) return limited;

    let body: { url?: unknown };
    try {
      body = await readJsonBody(request, 16 * 1024);
    } catch (e) {
      if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }
    const url = typeof body?.url === 'string' ? body.url.trim() : '';
    if (!url) return NextResponse.json({ error: 'URL is required' }, { status: 400 });
    try {
      await assertPublicDestination(url);
    } catch (e) {
      return NextResponse.json({ error: e instanceof BlockedRequestError ? e.message : 'Invalid URL' }, { status: 400 });
    }

    // Loaded on demand so the audit routes never pay for the browser packages.
    const { renderPage } = await import('@/lib/render/renderPage');
    const result = await renderPage(url);
    if (result.error) return NextResponse.json({ ...result, error: result.error }, { status: 502 });
    return NextResponse.json(signResult(result));
  } catch (error) {
    console.error('[Render]', error);
    return NextResponse.json({ error: 'Rendering failed' }, { status: 500 });
  }
}
