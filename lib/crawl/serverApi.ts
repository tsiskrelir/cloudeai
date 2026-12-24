// lib/crawl/serverApi.ts
//
// The three server steps of a site crawl (start, fetch pages and files, ask
// for missing pages), shared by the HTTP routes the browser crawler calls and
// by the background worker, which calls them in process.
import { randomUUID } from 'node:crypto';
import { withRequestBudget } from '../security/requestBudget';
import { assertPublicDestination } from '../security/netguard';
import { requestUrl } from '../fetch/request';
import { loadSitemaps } from '../fetch/sitemap';
import { parseRobotsTxt, ROBOTS_MAX_BYTES } from '../checks/robots';
import { parseFetchConfig } from './config';
import { crawlPage, checkResource, followHops, headersFor, pool, robotsTokenFor } from './fetchPage';
import { probePath, toProbe } from './soft404';
import type { CrawledPage } from './types';
import type { CrawlStartInfo } from './engine';

export class CrawlApiError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export const MAX_PAGES_PER_CALL = 8;
export const MAX_JS_PAGES_PER_CALL = 3;
export const MAX_RESOURCES_PER_CALL = 30;
const MAX_PROBES = 5;

type Body = Record<string, unknown>;

function config(body: Body) {
  const { config, error } = parseFetchConfig(body.config);
  if (error) throw new CrawlApiError(error);
  return config;
}

/** robots.txt as the configured crawler sees it, plus sitemap URLs when asked. */
export function crawlStart(body: Body): Promise<CrawlStartInfo> {
  return withRequestBudget(60, 55_000, async () => {
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (!url) throw new CrawlApiError('URL is required');
    let start: URL;
    try { start = await assertPublicDestination(url); } catch (e) { throw new CrawlApiError(e instanceof Error ? e.message : 'Invalid URL'); }
    const cfg = config(body);

    let robots: { state: 'found' | 'missing' | 'unverified' | 'server-error'; status?: number; content: string | null } = { state: 'unverified', content: null };
    try {
      const robotsUrl = new URL('/robots.txt', start.origin).href;
      // Redirects are followed hop by hop, so credentials never go to another host or to http.
      const { res } = await followHops(robotsUrl, cfg, 'GET', requestUrl, 8000, 2 * 1024 * 1024);
      if (!res) throw new Error('Too many redirects');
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

    let sitemap: CrawlStartInfo['sitemap'] = null;
    if (body.sitemaps === true) {
      const declared = parsed?.sitemaps ?? [];
      const own = typeof body.sitemapUrl === 'string' && body.sitemapUrl.trim() ? [body.sitemapUrl.trim()] : [];
      const info = await loadSitemaps(start.origin, own.length ? own : declared, { fallback: !own.length, maxFiles: 15, maxUrls: 10_000, timeBudgetMs: 35_000, headersFor: (u) => headersFor(u, cfg) });
      sitemap = { urls: info.urls.slice(0, 10_000), files: info.files, truncated: info.truncated, errors: info.errors.slice(0, 10), alternates: info.alternates, alternatesTruncated: info.alternatesTruncated };
    }
    return { start: start.href, robots: { ...robots, token: robotsTokenFor(cfg), sitemaps: parsed?.sitemaps ?? [] }, sitemap } as CrawlStartInfo;
  });
}

const stub = (url: string): CrawledPage => ({
  url, finalUrl: url, status: 0, redirects: [], contentType: '', bytes: 0, ms: 0, isHtml: false,
  noindex: false, nofollowPage: false, canonical: null, title: null, metaDescription: null, h1: [], h2Count: 0,
  lang: null, hreflangCount: 0, wordCount: 0, contentHash: null, minhash: null, blocks: [], links: [], resources: [],
} as unknown as CrawledPage);

/** A small batch of pages and linked files. */
export function crawlPages(body: Body) {
  // Each page may redirect up to 10 times; resources up to 10 too.
  return withRequestBudget(MAX_PAGES_PER_CALL * 11 + MAX_RESOURCES_PER_CALL * 12, 55_000, async () => {
    const cfg = config(body);
    if (cfg.render === 'js' && process.env.RENDERING_DISABLED === '1') throw new CrawlApiError('JavaScript rendering is turned off on this server. Crawl the HTML instead.', 503);
    const list = (v: unknown, max: number) => (Array.isArray(v) ? v : []).filter((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u)).slice(0, max);
    const urls = list(body.urls, cfg.render === 'js' ? MAX_JS_PAGES_PER_CALL : MAX_PAGES_PER_CALL);
    const resources = list(body.resources, MAX_RESOURCES_PER_CALL);
    if (!urls.length && !resources.length) throw new CrawlApiError('No URLs to fetch');

    // Fail fast on private or invalid addresses; every redirect hop is checked again when fetched.
    const blocked = new Map<string, string>();
    await Promise.all([...urls, ...resources].map(async (u) => {
      try { await assertPublicDestination(u); } catch (e) { blocked.set(u, e instanceof Error ? e.message : 'Blocked'); }
    }));
    const okUrls = urls.filter((u) => !blocked.has(u));
    let pages: CrawledPage[];
    if (cfg.render === 'js' && okUrls.length) {
      const { renderPages } = await import('./renderHtml');
      pages = await renderPages(okUrls, cfg);
    } else {
      pages = await pool(okUrls, 5, (u) => crawlPage(u, cfg));
    }
    const checks = await pool(resources.filter((u) => !blocked.has(u)), 6, (u) => checkResource(u, cfg));
    for (const [u, reason] of blocked) {
      if (urls.includes(u)) pages.push({ ...stub(u), error: reason } as CrawledPage);
      else checks.push({ url: u, status: 0, finalUrl: u, redirects: 0, contentType: '', bytes: null, error: reason });
    }
    return { pages, resources: checks };
  });
}

/** URLs that cannot exist, in up to five folders (soft 404 test). */
export function crawlProbe(body: Body) {
  return withRequestBudget(MAX_PROBES * 11, 55_000, async () => {
    let origin: string;
    try {
      const u = new URL(String(body.start ?? ''));
      if (!/^https?:$/.test(u.protocol)) throw new Error();
      origin = u.origin;
    } catch { throw new CrawlApiError('A valid start URL is required'); }
    const cfg = config(body);
    const bases = [...new Set((Array.isArray(body.bases) ? body.bases : [])
      .filter((b): b is string => typeof b === 'string' && /^\/[^?#\s]{0,200}$/.test(b) && !b.includes('..')))]
      .slice(0, MAX_PROBES);
    if (!bases.length) throw new CrawlApiError('No folders to test');
    try { await assertPublicDestination(origin); } catch (e) { throw new CrawlApiError(e instanceof Error ? e.message : 'Blocked'); }
    const token = randomUUID().slice(0, 8);
    const urls = bases.map((b) => new URL(probePath(b, token), origin).href);
    let pages: CrawledPage[];
    if (cfg.render === 'js' && process.env.RENDERING_DISABLED !== '1') {
      const { renderPages } = await import('./renderHtml');
      pages = await renderPages(urls, cfg);
    } else {
      pages = await pool(urls, 3, (u) => crawlPage(u, cfg));
    }
    return { probes: pages.map((p, i) => toProbe(p, bases[i])) };
  });
}

const STEPS: Record<string, (body: Body) => Promise<unknown>> = {
  '/api/crawl/start': crawlStart,
  '/api/crawl/pages': crawlPages,
  '/api/crawl/probe': crawlProbe,
};

/** The engine's transport for the background worker: the same steps, in process. */
export async function inProcessPost(path: string, body: unknown): Promise<Response> {
  const step = STEPS[path];
  if (!step) return Response.json({ error: 'Unknown step' }, { status: 404 });
  try {
    return Response.json(await step((body ?? {}) as Body));
  } catch (e) {
    const status = e instanceof CrawlApiError ? e.status : 500;
    return Response.json({ error: e instanceof Error ? e.message : 'Failed' }, { status });
  }
}
