// app/api/crawl/pages/route.ts
//
// Fetches a small batch of pages for the site crawler that runs in the
// browser, and checks a batch of linked resources. The browser keeps the
// queue, so a crawl of hundreds of pages never hits the function time limit.
import { NextRequest, NextResponse } from 'next/server';
import { withRequestBudget } from '@/lib/security/requestBudget';
import { assertPublicDestination } from '@/lib/security/netguard';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { parseFetchConfig } from '@/lib/crawl/config';
import { crawlPage, checkResource, pool } from '@/lib/crawl/fetchPage';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_PAGES_PER_CALL = 8;
const MAX_JS_PAGES_PER_CALL = 3;
const MAX_RESOURCES_PER_CALL = 30;

export async function POST(request: NextRequest) {
  // Each page may redirect up to 10 times; resources up to 10 too.
  return withRequestBudget(MAX_PAGES_PER_CALL * 11 + MAX_RESOURCES_PER_CALL * 12, 55_000, () => handlePost(request));
}

async function handlePost(request: NextRequest) {
  const limited = await rateLimit(request, 'crawlpages', 40);
  if (limited) return limited;

  let body: { urls?: unknown; resources?: unknown; config?: unknown };
  try {
    body = await readJsonBody(request, 64 * 1024);
  } catch (e) {
    if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }
  const { config, error } = parseFetchConfig(body.config);
  if (error) return NextResponse.json({ error }, { status: 400 });
  if (config.render === 'js' && process.env.RENDERING_DISABLED === '1') {
    return NextResponse.json({ error: 'JavaScript rendering is turned off on this server. Crawl the HTML instead.' }, { status: 503 });
  }

  const list = (v: unknown, max: number) => (Array.isArray(v) ? v : []).filter((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u)).slice(0, max);
  const urls = list(body.urls, config.render === 'js' ? MAX_JS_PAGES_PER_CALL : MAX_PAGES_PER_CALL);
  const resources = list(body.resources, MAX_RESOURCES_PER_CALL);
  if (!urls.length && !resources.length) return NextResponse.json({ error: 'No URLs to fetch' }, { status: 400 });

  // Fail fast on private or invalid addresses; every redirect hop is checked again when fetched.
  const blocked = new Map<string, string>();
  await Promise.all([...urls, ...resources].map(async (u) => {
    try { await assertPublicDestination(u); } catch (e) { blocked.set(u, e instanceof Error ? e.message : 'Blocked'); }
  }));
  const okUrls = urls.filter((u) => !blocked.has(u));

  let pages;
  if (config.render === 'js' && okUrls.length) {
    const { renderPages } = await import('@/lib/crawl/renderHtml');
    pages = await renderPages(okUrls, config);
  } else {
    pages = await pool(okUrls, 5, (u) => crawlPage(u, config));
  }
  const checks = await pool(resources.filter((u) => !blocked.has(u)), 6, (u) => checkResource(u, config));

  for (const [u, reason] of blocked) {
    if (urls.includes(u)) pages.push({ ...(await crawlPageStub(u)), error: reason });
    else checks.push({ url: u, status: 0, finalUrl: u, redirects: 0, contentType: '', bytes: null, error: reason });
  }
  return NextResponse.json({ pages, resources: checks });
}

async function crawlPageStub(url: string) {
  return {
    url, finalUrl: url, status: 0, redirects: [], contentType: '', bytes: 0, ms: 0, isHtml: false,
    noindex: false, nofollowPage: false, canonical: null, title: null, metaDescription: null, h1: [], h2Count: 0,
    lang: null, hreflangCount: 0, wordCount: 0, contentHash: null, minhash: null, blocks: [], links: [], resources: [],
  };
}
