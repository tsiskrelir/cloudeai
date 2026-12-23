// app/api/crawl/start/route.ts
//
// First call of a site crawl, which runs in the browser: reads robots.txt with
// the chosen user agent (and credentials, for an authorised staging site) and,
// when asked, the URLs listed in the sitemaps.
import { NextRequest, NextResponse } from 'next/server';
import { withRequestBudget } from '@/lib/security/requestBudget';
import { assertPublicDestination } from '@/lib/security/netguard';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { requestUrl } from '@/lib/fetch/request';
import { loadSitemaps } from '@/lib/fetch/sitemap';
import { parseRobotsTxt, ROBOTS_MAX_BYTES } from '@/lib/checks/robots';
import { parseFetchConfig } from '@/lib/crawl/config';
import { followHops, headersFor, robotsTokenFor, crawlPage } from '@/lib/crawl/fetchPage';
import type { CrawlStartInfo } from '@/lib/crawl/engine';
import { randomUUID } from 'crypto';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  return withRequestBudget(60, 55_000, () => handlePost(request));
}

async function handlePost(request: NextRequest) {
  const limited = await rateLimit(request, 'crawl', 6);
  if (limited) return limited;

  let body: { url?: unknown; config?: unknown; sitemaps?: unknown; sitemapUrl?: unknown };
  try {
    body = await readJsonBody(request, 32 * 1024);
  } catch (e) {
    if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  if (!url) return NextResponse.json({ error: 'URL is required' }, { status: 400 });
  let start: URL;
  try {
    start = await assertPublicDestination(url);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Invalid URL' }, { status: 400 });
  }
  const { config, error } = parseFetchConfig(body.config);
  if (error) return NextResponse.json({ error }, { status: 400 });

  // robots.txt as the configured crawler sees it.
  let robots: { state: 'found' | 'missing' | 'unverified' | 'server-error'; status?: number; content: string | null } = { state: 'unverified', content: null };
  try {
    const robotsUrl = new URL('/robots.txt', start.origin).href;
    // Redirects are followed hop by hop, so credentials never go to another host or to http.
    const { res: hopRes } = await followHops(robotsUrl, config, 'GET', requestUrl, 8000, 2 * 1024 * 1024);
    if (!hopRes) throw new Error('Too many redirects');
    const res = hopRes;
    const text = res.body ?? '';
    if (res.status >= 200 && res.status < 300 && !/^\s*(<!doctype html|<html)/i.test(text)) {
      robots = { state: 'found', status: res.status, content: Buffer.from(text).subarray(0, ROBOTS_MAX_BYTES).toString('utf8') };
    } else if (res.status !== 429 && (res.status >= 400 && res.status < 500 || res.status < 300)) {
      // 4xx (or an HTML page): crawl as if there were no robots.txt, as Google does.
      robots = { state: 'missing', status: res.status, content: null };
    } else {
      robots = { state: res.status >= 500 ? 'server-error' : 'unverified', status: res.status, content: null };
    }
  } catch {
    robots = { state: 'unverified', content: null };
  }
  const parsed = robots.content ? parseRobotsTxt(robots.content) : null;

  let sitemap: { urls: string[]; files: string[]; truncated: boolean; errors: string[] } | null = null;
  if (body.sitemaps === true) {
    const declared = parsed?.sitemaps ?? [];
    const own = typeof body.sitemapUrl === 'string' && body.sitemapUrl.trim() ? [body.sitemapUrl.trim()] : [];
    const info = await loadSitemaps(start.origin, own.length ? own : declared, { fallback: !own.length, maxFiles: 15, maxUrls: 10_000, timeBudgetMs: 35_000, headersFor: (u) => headersFor(u, config) });
    sitemap = { urls: info.urls.slice(0, 10_000), files: info.files, truncated: info.truncated, errors: info.errors.slice(0, 10) };
  }

  // How the site answers a URL that cannot exist: 404/410 is right; 200 or a redirect to the
  // home page makes every missing page a soft 404.
  let probe: CrawlStartInfo['probe'] = null;
  try {
    const probeUrl = new URL(`/${randomUUID().slice(0, 8)}-seo-audit-missing-page-check/`, start.origin).href;
    const p = await crawlPage(probeUrl, config);
    probe = { url: probeUrl, status: p.status, finalUrl: p.finalUrl, redirects: p.redirects.length, title: p.title, wordCount: p.wordCount, contentHash: p.contentHash, minhash: p.minhash, error: p.error };
  } catch { /* unverified */ }

  return NextResponse.json({
    start: start.href,
    probe,
    robots: { ...robots, token: robotsTokenFor(config), sitemaps: parsed?.sitemaps ?? [] },
    sitemap,
  });
}
