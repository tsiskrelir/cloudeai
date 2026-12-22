// app/api/sitemap/route.ts

import { withRequestBudget } from '@/lib/security/requestBudget';
import { NextRequest, NextResponse } from 'next/server';
import { loadSitemaps } from '@/lib/fetch/sitemap';
import { assertPublicDestination, assertSafeUrl } from '@/lib/security/netguard';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';

const MAX_URLS = 5000;
function isSafeHttpUrl(u: string): boolean {
  try {
    assertSafeUrl(u);
    return true;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  return withRequestBudget(45, 60000, () => handlePost(req));
}

async function handlePost(req: NextRequest) {
  const limited = await rateLimit(req, 'sitemap', 10);
  if (limited) return limited;

  let url: string;
  try {
    const body = await readJsonBody<{ url?: unknown }>(req, 16 * 1024);
    url = typeof body?.url === 'string' ? body.url.trim() : '';
  } catch (e) {
    if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  if (!url) return NextResponse.json({ error: 'url is required' }, { status: 400 });

  try {
    await assertPublicDestination(url);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Invalid URL' }, { status: 400 });
  }

  const info = await loadSitemaps(new URL(url).origin, [url], { fallback: false, maxFiles: 10, maxUrls: 5000 });
  if (!info.found) {
    return NextResponse.json({ error: `Could not read a sitemap from ${url}` }, { status: 400 });
  }
  const urls = info.urls;

  // Keep only valid, auditable http(s) URLs and deduplicate
  const validUrls = [...new Set(urls.filter(isSafeHttpUrl))];

  return NextResponse.json({
    urls: validUrls.slice(0, MAX_URLS),
    total: validUrls.length,
    truncated: validUrls.length > MAX_URLS,
  });
}

