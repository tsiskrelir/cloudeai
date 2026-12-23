// lib/crawl/fetchPage.ts
// Fetches crawl pages hop by hop, so every redirect is recorded, and checks
// linked resources (images, PDFs, …) with HEAD requests.
import { requestUrl, type RequestResult } from '../fetch/request';
import type { CrawledPage, CrawlAuth, FetchConfig, RedirectHop, ResourceCheck, UserAgentPreset, SearchEngine } from './types';
import { headerAlternates, MAX_ALTERNATES } from './hreflang';
import { extractPage } from './extract';

export const USER_AGENTS: Record<Exclude<UserAgentPreset, 'custom'>, string> = {
  'chrome-mobile': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36',
  'chrome-desktop': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
  'googlebot-smartphone': 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'googlebot-desktop': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'bingbot-desktop': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/158.0.0.0 Safari/537.36',
  'bingbot-smartphone': 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
};

/** The search engine whose directives apply to the chosen user agent (Google for browsers and others). */
export function engineFor(config: Pick<FetchConfig, 'userAgent' | 'customUserAgent'>): SearchEngine {
  if (config.userAgent.startsWith('bingbot')) return 'bing';
  if (config.userAgent === 'custom' && /\b(?:bingbot|msnbot)\b/i.test(config.customUserAgent || '')) return 'bing';
  return 'google';
}

export function userAgentFor(config: Pick<FetchConfig, 'userAgent' | 'customUserAgent'>): string {
  if (config.userAgent === 'custom') {
    const ua = (config.customUserAgent || '').replace(/[\r\n]/g, ' ').trim().slice(0, 300);
    return ua || USER_AGENTS['chrome-mobile'];
  }
  return USER_AGENTS[config.userAgent] ?? USER_AGENTS['chrome-mobile'];
}

/** Robots token for the chosen user agent: what robots.txt groups apply to. */
export function robotsTokenFor(config: Pick<FetchConfig, 'userAgent' | 'customUserAgent'>): string {
  if (config.userAgent.startsWith('googlebot')) return 'Googlebot';
  if (config.userAgent.startsWith('bingbot')) return 'bingbot';
  if (config.userAgent === 'custom') {
    const m = (config.customUserAgent || '').match(/([A-Za-z][A-Za-z0-9_-]*bot)\b/i);
    if (m) return m[1];
  }
  return '*';
}

const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
const FORBIDDEN_HEADERS = /^(host|content-length|transfer-encoding|connection|upgrade|te|trailer|proxy-.*|keep-alive)$/i;

/** Validates credentials sent with the request; returns a reason when they cannot be used. */
export function checkAuth(auth: CrawlAuth | undefined): string | null {
  if (!auth) return null;
  if (!auth.host || !/^[a-z0-9.-]+(:\d+)?$/i.test(auth.host)) return 'The host for the credentials is not valid.';
  if (auth.kind === 'basic' && (!auth.user || auth.user.includes(':'))) return 'Basic authentication needs a user name without ":".';
  if (auth.kind === 'header' && (!auth.name || !HEADER_NAME.test(auth.name) || FORBIDDEN_HEADERS.test(auth.name))) return 'That header name cannot be used.';
  if ((auth.kind === 'header' || auth.kind === 'cookie') && !auth.value) return 'The header or cookie needs a value.';
  if (/[\r\n]/.test(`${auth.user ?? ''}${auth.password ?? ''}${auth.value ?? ''}`)) return 'Credentials may not contain line breaks.';
  return null;
}

/** Headers for one request. Credentials only go to the exact host they were given for. */
export function headersFor(url: string, config: FetchConfig): Record<string, string> {
  const headers: Record<string, string> = { 'User-Agent': userAgentFor(config) };
  const auth = config.authorised ? config.auth : undefined;
  if (!auth) return headers;
  let u: URL;
  try { u = new URL(url); } catch { return headers; }
  // Never send credentials to another host or over plain HTTP.
  if (u.host.toLowerCase() !== auth.host.toLowerCase() || u.protocol !== 'https:') return headers;
  if (auth.kind === 'basic') headers['Authorization'] = `Basic ${Buffer.from(`${auth.user}:${auth.password ?? ''}`).toString('base64')}`;
  else if (auth.kind === 'header' && auth.name) headers[auth.name] = auth.value ?? '';
  else if (auth.kind === 'cookie') headers['Cookie'] = auth.value ?? '';
  return headers;
}

const MAX_HOPS = 10;
const PAGE_BYTES = 4 * 1024 * 1024;
const HTML_KEEP = 1.5 * 1024 * 1024;

type Fetcher = typeof requestUrl;

function header(h: RequestResult['headers'], name: string): string {
  const v = h[name];
  return Array.isArray(v) ? v.join(', ') : v ?? '';
}

/** Follows redirects one hop at a time and records them. */
/** Follows redirects one hop at a time, working out the headers (and credentials) again for every hop. */
export async function followHops(url: string, config: FetchConfig, method: 'GET' | 'HEAD', fetcher: Fetcher, timeout: number, maxBodySize: number) {
  const hops: RedirectHop[] = [];
  let current = url;
  for (let i = 0; i <= MAX_HOPS; i++) {
    const res = await fetcher({ url: current, method, followRedirects: false, readBody: method === 'GET', maxBodySize, timeout, headers: headersFor(current, config) });
    const loc = res.headers.location;
    if (res.status >= 300 && res.status < 400 && loc) {
      hops.push({ url: current, status: res.status });
      let next: string;
      try { next = new URL(String(loc), current).href; } catch { return { res, hops, finalUrl: current, error: 'Invalid redirect location' }; }
      if (hops.some((h) => h.url === next)) return { res, hops, finalUrl: next, error: 'Redirect loop' };
      current = next;
      continue;
    }
    return { res, hops, finalUrl: current };
  }
  return { res: null, hops, finalUrl: current, error: `More than ${MAX_HOPS} redirects` };
}

const emptyPage = (url: string): CrawledPage => ({
  url, finalUrl: url, status: 0, redirects: [], contentType: '', bytes: 0, ms: 0, isHtml: false,
  noindex: false, nofollowPage: false, canonical: null, title: null, metaDescription: null, h1: [], h2Count: 0,
  lang: null, hreflangCount: 0, wordCount: 0, contentHash: null, minhash: null, blocks: [], links: [], resources: [],
});

export async function crawlPage(url: string, config: FetchConfig, fetcher: Fetcher = requestUrl): Promise<CrawledPage> {
  const page = emptyPage(url);
  const started = Date.now();
  try {
    const { res, hops, finalUrl, error } = await followHops(url, config, 'GET', fetcher, 20_000, PAGE_BYTES);
    page.redirects = hops;
    page.finalUrl = finalUrl;
    if (error || !res) {
      page.error = error ?? 'No response';
      page.status = res?.status ?? 0;
      return page;
    }
    page.status = res.status;
    page.contentType = header(res.headers, 'content-type').split(';')[0].trim().toLowerCase();
    const body = res.body ?? '';
    page.bytes = Buffer.byteLength(body);
    page.isHtml = /html/.test(page.contentType) || (!page.contentType && /^\s*<(!doctype html|html)/i.test(body));
    if (page.isHtml && body) {
      Object.assign(page, extractPage({ url, finalUrl, status: res.status, html: body, headers: res.headers as Record<string, string | string[] | undefined>, engine: engineFor(config) }));
      if (config.includeHtml) page.html = body.length > HTML_KEEP ? body.slice(0, HTML_KEEP) : body;
    } else {
      const hreflangs = headerAlternates(res.headers.link, finalUrl);
      page.hreflangCount = hreflangs.length;
      page.hreflangs = hreflangs.slice(0, MAX_ALTERNATES);
      page.hreflangsTruncated = hreflangs.length > MAX_ALTERNATES;
      const robots = header(res.headers, 'x-robots-tag').toLowerCase();
      page.noindex = /\b(noindex|none)\b/.test(robots);
    }
  } catch (e) {
    page.error = e instanceof Error ? e.message : 'Request failed';
  } finally {
    page.ms = Date.now() - started;
  }
  return page;
}

export async function checkResource(url: string, config: FetchConfig, fetcher: Fetcher = requestUrl): Promise<ResourceCheck> {
  const out: ResourceCheck = { url, status: 0, finalUrl: url, redirects: 0, contentType: '', bytes: null };
  try {
    let r = await followHops(url, config, 'HEAD', fetcher, 10_000, 0);
    // Some servers refuse HEAD; ask for the first byte instead.
    if (r.res && (r.res.status === 405 || r.res.status === 501)) {
      r = await followHops(url, config, 'GET', ((o) => fetcher({ ...o, headers: { ...o.headers, Range: 'bytes=0-0' }, maxBodySize: 64 * 1024 })) as Fetcher, 10_000, 64 * 1024);
    }
    out.redirects = r.hops.length;
    out.finalUrl = r.finalUrl;
    if (r.error || !r.res) { out.error = r.error ?? 'No response'; return out; }
    out.status = r.res.status === 206 ? 200 : r.res.status;
    out.contentType = header(r.res.headers, 'content-type').split(';')[0].trim().toLowerCase();
    const range = header(r.res.headers, 'content-range').match(/\/(\d+)$/);
    const len = Number(header(r.res.headers, 'content-length'));
    out.bytes = range ? Number(range[1]) : r.res.status === 206 ? null : Number.isFinite(len) && len > 0 ? len : null;
  } catch (e) {
    out.error = e instanceof Error ? e.message : 'Request failed';
  }
  return out;
}

/** Runs tasks with a fixed number in flight, keeping the order of the results. */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}
