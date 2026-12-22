// app/api/crawl/route.ts

import { withRequestBudget } from '@/lib/security/requestBudget';
import { NextRequest, NextResponse } from 'next/server';
import { crawlSite, parseSitemap, validateRobotsTxt } from '@/lib/fetch/crawler';
import { fetchRobotsTxt } from '@/lib/fetch/fetchHtml';
import { assertPublicDestination } from '@/lib/security/netguard';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

export async function POST(request: NextRequest) {
  return withRequestBudget(100, 90000, () => handlePost(request));
}

async function handlePost(request: NextRequest) {
  try {
    // A crawl makes up to ~100 outbound requests: keep this tight.
    const limited = await rateLimit(request, 'crawl', 3);
    if (limited) return limited;

    let body: { url?: unknown; maxPages?: unknown; maxDepth?: unknown };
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

    let parsedUrl: URL;
    try {
      parsedUrl = await assertPublicDestination(url);
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : 'Invalid URL' }, { status: 400 });
    }

    const maxPages = clampInt(body.maxPages, 30, 1, 50);
    const maxDepth = clampInt(body.maxDepth, 3, 0, 4);
    const baseUrl = `${parsedUrl.protocol}//${parsedUrl.host}`;

    const robotsResponse = await fetchRobotsTxt(baseUrl);
    if (robotsResponse.state === 'unverified') return NextResponse.json({ error: 'robots.txt could not be verified; crawl stopped to avoid crawling restricted paths.' }, { status: 502 });
    if (robotsResponse.state === 'server-error') return NextResponse.json({ error: `robots.txt answers HTTP ${robotsResponse.status}; search engines stop crawling while it fails, so this crawl stops too.` }, { status: 502 });
    const robotsTxt = robotsResponse.content;
    const robotsValidation = robotsTxt != null ? validateRobotsTxt(robotsTxt) : null;
    const sitemapData = await parseSitemap(baseUrl, 1000, robotsValidation?.sitemaps ?? []);
    const crawlResult = await crawlSite(parsedUrl.href, {
      maxPages,
      maxDepth,
      robotsTxt,
      sitemapUrls: sitemapData.urls.map((u) => u.loc),
      sitemapComplete: sitemapData.complete,
    });

    return NextResponse.json({
      crawl: crawlResult,
      sitemap: sitemapData,
      robots: robotsValidation ? {
        content: robotsTxt,
        validation: {
          isValid: robotsValidation.isValid,
          errors: robotsValidation.errors,
          warnings: robotsValidation.warnings,
          sitemaps: robotsValidation.sitemaps,
          blocksGooglebot: robotsValidation.blocksGooglebot,
          blocksAll: robotsValidation.blocksAll,
          rules: robotsValidation.rules.map(r => ({
            userAgent: r.userAgent,
            rules: r.rules,
            crawlDelay: r.crawlDelay
          }))
        }
      } : null
    });
  } catch (error) {
    console.error('[Crawl]', error);
    return NextResponse.json({ error: 'Crawl failed' }, { status: 500 });
  }
}

