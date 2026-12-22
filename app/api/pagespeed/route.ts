// app/api/pagespeed/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { getPageSpeedInsights } from '@/lib/fetch/pagespeed';
import { assertSafeUrl } from '@/lib/security/netguard';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { signResult } from '@/lib/security/signature';
import type { PageSpeedRun } from '@/lib/fetch/pagespeed';

// Lighthouse takes 10-60 s.
export const maxDuration = 90;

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
    if (result.error) return NextResponse.json({ url, strategy, result, error: result.error }, { status: result.errorKind === 'quota' ? 503 : 502 });
    // Signed like the audit, so a shared report can carry it.
    const run: PageSpeedRun = { url, strategy, fetchedAt: new Date().toISOString(), result };
    return NextResponse.json(signResult(run));
  } catch (error) {
    console.error('[PageSpeed]', error);
    return NextResponse.json({ error: 'PageSpeed analysis failed' }, { status: 500 });
  }
}
