// app/api/pagespeed/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getPageSpeedInsights } from '@/lib/fetch/crawler';
import { assertSafeUrl } from '@/lib/security/netguard';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';

export async function POST(request: NextRequest) {
  try {
    const limited = await rateLimit(request, 'pagespeed', 10);
    if (limited) return limited;

    let body: { url?: unknown; strategy?: unknown };
    try {
      body = await readJsonBody(request, 16 * 1024);
    } catch (e) {
      if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }

    const url = typeof body?.url === 'string' ? body.url.trim() : '';
    if (!url) {
      return NextResponse.json({ error: 'URL is required' }, { status: 400 });
    }

    // Google fetches the page, not this server; still refuse private targets.
    try {
      assertSafeUrl(url);
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : 'Invalid URL' }, { status: 400 });
    }

    const strategy = body.strategy === 'desktop' ? 'desktop' : 'mobile';
    const result = await getPageSpeedInsights(url, strategy);
    // A failed upstream call is not a 200 with a score of 0.
    return NextResponse.json(result, { status: result.error ? 502 : 200 });
  } catch (error) {
    console.error('[PageSpeed]', error);
    return NextResponse.json({ error: 'PageSpeed analysis failed' }, { status: 500 });
  }
}
