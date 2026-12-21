// app/api/sitemap/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { requestUrl } from '@/lib/fetch/request';
import { assertPublicDestination, assertSafeUrl } from '@/lib/security/netguard';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';

const MAX_URLS = 100;
const MAX_CHILD_SITEMAPS = 3;
const MAX_SITEMAP_BYTES = 10 * 1024 * 1024;

function decodeXmlEntities(value: string): string {
  return value
    .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc[^>]*>([\s\S]*?)<\/loc>/g)].map(m => decodeXmlEntities(m[1].trim()));
}

async function fetchXml(url: string): Promise<string | null> {
  try {
    const res = await requestUrl({ url, timeout: 10_000, readBody: true, maxBodySize: MAX_SITEMAP_BYTES });
    if (res.status < 200 || res.status >= 300) return null;
    return res.body ?? null;
  } catch {
    return null;
  }
}

function isSafeHttpUrl(u: string): boolean {
  try {
    assertSafeUrl(u);
    return true;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  const limited = rateLimit(req, 'sitemap', 10);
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

  const xml = await fetchXml(url);
  if (!xml) {
    return NextResponse.json({ error: `Could not fetch sitemap from ${url}` }, { status: 400 });
  }

  let urls: string[];

  if (xml.includes('<sitemapindex')) {
    const childSitemapUrls = extractLocs(xml).filter(isSafeHttpUrl);
    const chunks = await Promise.all(
      childSitemapUrls.slice(0, MAX_CHILD_SITEMAPS).map(async (childUrl) => {
        const childXml = await fetchXml(childUrl);
        return childXml ? extractLocs(childXml) : [];
      })
    );
    urls = chunks.flat();
  } else {
    urls = extractLocs(xml);
  }

  // Keep only valid, auditable http(s) URLs and deduplicate
  const validUrls = [...new Set(urls.filter(isSafeHttpUrl))];

  return NextResponse.json({
    urls: validUrls.slice(0, MAX_URLS),
    total: validUrls.length,
    truncated: validUrls.length > MAX_URLS,
  });
}
