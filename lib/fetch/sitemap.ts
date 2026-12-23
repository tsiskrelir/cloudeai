// lib/fetch/sitemap.ts
//
// One sitemap loader for the whole app. Discovers sitemaps the way search
// engines do (robots.txt "Sitemap:" lines first, then common locations),
// follows sitemap index files, handles gzip, CDATA and XML entities, and is
// loaded once per audit.

import zlib from 'zlib';
import type { SitemapAlternate } from '../crawl/types';
import { requestUrl } from './request';
import { assertSafeUrl } from '../security/netguard';
import { normalizeUrlForComparison } from '../audit/shared';

export interface SitemapInfo {
  found: boolean;
  /** First sitemap file that was found (index or urlset). */
  url: string | null;
  /** All sitemap files that were read. */
  files: string[];
  /** Page URLs listed in the sitemaps (deduplicated). */
  urls: string[];
  /** True if limits stopped us before reading everything. */
  truncated: boolean;
  errors: string[];
  /** Problems in the files themselves, counted over everything read. */
  findings?: SitemapFindings;
  alternates?: SitemapAlternate[];
  alternatesTruncated?: boolean;
  /** Found at a common location rather than through robots.txt. */
  discoveredBy?: 'robots' | 'common-location';
}

/** One kind of problem: how many entries have it, and a few examples. */
export interface SitemapFinding { count: number; examples: string[] }

export interface SitemapFindings {
  /** <loc> values that are not absolute http(s) URLs. */
  invalidUrls: SitemapFinding;
  /** URLs on another host than the sitemap file (Google ignores them unless the other site is verified for cross-submission). */
  otherHost: SitemapFinding;
  /** http:// URLs in a sitemap served over https. */
  insecure: SitemapFinding;
  /** The same URL listed more than once. */
  duplicates: SitemapFinding;
  /** <lastmod> that is not a W3C date, or lies in the future. */
  badLastmod: SitemapFinding;
  /** Files over 50,000 URLs or 50 MB uncompressed (Google rejects them). */
  oversized: SitemapFinding;
  /** Files with an unescaped "&" or other markup that makes the XML invalid. */
  malformed: SitemapFinding;
  /** Files without the sitemaps.org namespace. */
  wrongNamespace: SitemapFinding;
  /** Files with no entries. */
  empty: SitemapFinding;
}

const emptyFindings = (): SitemapFindings => ({
  invalidUrls: { count: 0, examples: [] }, otherHost: { count: 0, examples: [] }, insecure: { count: 0, examples: [] },
  duplicates: { count: 0, examples: [] }, badLastmod: { count: 0, examples: [] }, oversized: { count: 0, examples: [] },
  malformed: { count: 0, examples: [] }, wrongNamespace: { count: 0, examples: [] }, empty: { count: 0, examples: [] },
});
const note = (f: SitemapFinding, example: string) => { f.count += 1; if (f.examples.length < 3) f.examples.push(example.slice(0, 200)); };

// W3C Datetime as the sitemaps protocol allows it: YYYY, YYYY-MM, YYYY-MM-DD, or with time and zone.
const W3C_DATE = /^\d{4}(-\d{2}(-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?)?)?$/;
const MAX_URLS_PER_FILE = 50000;
const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** File-level checks on one sitemap document (no network). */
export function inspectSitemapXml(xml: string, fileUrl: string, findings: SitemapFindings, now = Date.now()): void {
  const isIndex = /<(?:\w+:)?sitemapindex[\s>]/i.test(xml);
  if (!/xmlns(?::\w+)?=["']https?:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9\/?["']/i.test(xml)) note(findings.wrongNamespace, fileUrl);
  // An "&" that does not start an entity makes the whole file invalid XML.
  // Page and child-sitemap <loc>s only: image:loc, video:loc and the like may point to other hosts (CDNs).
  const rawLocs = [...xml.matchAll(/<(?!(?:image|video|news|xhtml):)(?:\w+:)?loc[^>]*>([\s\S]*?)<\/(?:\w+:)?loc>/gi)].map((m) => m[1].replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, ''));
  const cdata = /<!\[CDATA\[/.test(xml);
  if (!cdata && rawLocs.some((l) => /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i.test(l))) note(findings.malformed, `${fileUrl} (unescaped &)`);
  const count = rawLocs.length;
  if (count === 0) note(findings.empty, fileUrl);
  if (count > MAX_URLS_PER_FILE || Buffer.byteLength(xml) > MAX_FILE_BYTES) note(findings.oversized, `${fileUrl} (${count} URLs, ${Math.round(Buffer.byteLength(xml) / 1048576)} MB)`);
  let fileHost = '';
  let fileHttps = false;
  try { const u = new URL(fileUrl); fileHost = u.host; fileHttps = u.protocol === 'https:'; } catch { /* keep empty */ }
  for (const m of xml.matchAll(/<(?:\w+:)?lastmod[^>]*>([\s\S]*?)<\/(?:\w+:)?lastmod>/gi)) {
    const v = decodeXml(m[1]);
    const t = Date.parse(v);
    // A day of slack for time zones and clocks.
    if (!W3C_DATE.test(v) || Number.isNaN(t)) note(findings.badLastmod, `"${v}" in ${fileUrl}`);
    else if (t > now + 86400000) note(findings.badLastmod, `"${v}" (in the future) in ${fileUrl}`);
  }
  if (isIndex) return;
  for (const raw of rawLocs) {
    const loc = decodeXml(raw);
    let u: URL;
    try { u = new URL(loc); } catch { note(findings.invalidUrls, loc); continue; }
    if (!/^https?:$/.test(u.protocol) || !/^https?:\/\//i.test(loc)) { note(findings.invalidUrls, loc); continue; }
    if (fileHost && u.host !== fileHost) note(findings.otherHost, loc);
    if (fileHttps && u.protocol === 'http:') note(findings.insecure, loc);
  }
}


const COMMON_LOCATIONS = ['/sitemap.xml', '/sitemap_index.xml', '/wp-sitemap.xml', '/sitemaps/sitemap.xml', '/sitemap.xml.gz'];

function decodeXml(value: string): string {
  return value
    .trim()
    .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

/** Parse one sitemap document. Returns child sitemaps (index) or page URLs (urlset). */
export function parseSitemapXml(xml: string): { kind: 'index' | 'urlset' | null; locs: string[] } {
  const isIndex = /<(?:\w+:)?sitemapindex[\s>]/i.test(xml);
  const isUrlset = /<(?:\w+:)?urlset[\s>]/i.test(xml);
  if (!isIndex && !isUrlset) return { kind: null, locs: [] };
  const blockTag = isIndex ? 'sitemap' : 'url';
  const blockRe = new RegExp(`<(?:\\w+:)?${blockTag}[\\s>][\\s\\S]*?<\\/(?:\\w+:)?${blockTag}>`, 'gi');
  const locs: string[] = [];
  for (const block of xml.match(blockRe) || []) {
    const loc = block.match(/<(?!(?:image|video|news|xhtml):)(?:\w+:)?loc[^>]*>([\s\S]*?)<\/(?:\w+:)?loc>/i)?.[1];
    if (loc) locs.push(decodeXml(loc));
  }
  return { kind: isIndex ? 'index' : 'urlset', locs };
}

/** Parse XHTML alternates without changing the ordinary sitemap URL parser. */
export function sitemapAlternates(xml: string, limit = 20_000): { alternates: SitemapAlternate[]; truncated: boolean } {
  const alternates: SitemapAlternate[] = [];
  const prefixes = [...xml.matchAll(/xmlns:([\w-]+)\s*=\s*["']http:\/\/www\.w3\.org\/1999\/xhtml["']/gi)].map(m => m[1]);
  for (const block of xml.matchAll(/<(?:\w+:)?url[\s>][\s\S]*?<\/(?:\w+:)?url>/gi)) {
    const page = parseSitemapXml('<urlset>' + block[0] + '</urlset>').locs[0];
    if (!page) continue;
    for (const tag of block[0].matchAll(/<([\w-]+):link\b([^>]*?)\/?>/gi)) {
      if (!prefixes.includes(tag[1])) continue;
      const pairs = [...tag[2].matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)];
      const get = (name: string) => pairs.find(p => p[1].toLowerCase() === name)?.slice(2).find(v => v !== undefined);
      if (get('rel')?.toLowerCase() !== 'alternate' || get('hreflang') === undefined) continue;
      if (alternates.length >= limit) return { alternates, truncated: true };
      alternates.push({ page, href: decodeXml(get('href') ?? ''), lang: decodeXml(get('hreflang') ?? ''), source: 'sitemap' });
    }
  }
  return { alternates, truncated: false };
}

/** Request headers for a URL; called again for every redirect hop (credentials stay on their host). */
export type HeadersForUrl = (url: string) => Record<string, string>;

async function fetchSitemapFile(url: string, timeout = 15000, headersFor?: HeadersForUrl): Promise<string | null> {
  try {
    assertSafeUrl(url);
    const opts = { timeout, readBody: true, keepRawBody: true, maxBodySize: 50 * 1024 * 1024 };
    let res;
    if (!headersFor) res = await requestUrl({ url, ...opts });
    else {
      // Follow redirects here so the headers are worked out again for each hop.
      let current = url;
      for (let hop = 0; ; hop++) {
        res = await requestUrl({ url: current, ...opts, followRedirects: false, headers: headersFor(current) });
        const loc = res.headers.location;
        if (res.status < 300 || res.status >= 400 || !loc) break;
        if (hop >= 10) throw new Error('Too many redirects');
        current = new URL(String(loc), current).href;
        assertSafeUrl(current);
      }
    }
    if (res.status === 404 || res.status === 410) return null;
    if (res.status < 200 || res.status >= 300 || !res.rawBody) throw new Error(`HTTP ${res.status}`);
    const raw = res.rawBody;
    // Gzip magic bytes (sitemap.xml.gz)
    if (raw.length > 2 && raw[0] === 0x1f && raw[1] === 0x8b) {
      return zlib.gunzipSync(raw, { maxOutputLength: 100 * 1024 * 1024 }).toString('utf-8');
    }
    return res.body ?? null;
  } catch (e) {
    throw new Error(e instanceof Error ? e.message : 'Sitemap request failed');
  }
}

/**
 * Load all page URLs from a site's sitemaps.
 * @param origin e.g. https://example.com
 * @param robotsSitemaps Sitemap URLs declared in robots.txt (checked first)
 */
export async function loadSitemaps(
  origin: string,
  robotsSitemaps: string[] = [],
  { maxFiles = 30, maxUrls = 50000, fallback = true, timeBudgetMs = 25000, headersFor }: { maxFiles?: number; maxUrls?: number; fallback?: boolean; timeBudgetMs?: number; headersFor?: HeadersForUrl } = {}
): Promise<SitemapInfo> {
  // Large sites have dozens of slow sitemap files; stop after the budget and report a partial read.
  const deadline = Date.now() + timeBudgetMs;
  const findings = emptyFindings();
  const seenUrls = new Set<string>();
  const errors: string[] = [];
  const files: string[] = [];
  const urls = new Set<string>();
  const alternates: SitemapAlternate[] = [];
  let alternatesTruncated = false;
  let truncated = false;
  let attempts = 0;
  const fetchFile = async (url: string) => {
    if (attempts >= maxFiles || Date.now() > deadline) { truncated = true; return null; }
    attempts++;
    try { return await fetchSitemapFile(url, Math.max(3000, Math.min(15000, deadline - Date.now())), headersFor); }
    catch (e) { errors.push(`${url}: ${e instanceof Error ? e.message : 'unverified'}`); return null; }
  };
  const parse = (xml: string) => {
    try { return parseSitemapXml(xml); }
    catch { errors.push('Malformed sitemap XML entity'); return { kind: null, locs: [] }; }
  };

  // Discovery: robots.txt first; common locations only if robots.txt lists none.
  let roots: string[] = robotsSitemaps.filter((u) => {
    try {
      assertSafeUrl(u);
      return true;
    } catch {
      return false;
    }
  }).slice(0, 10);
  if (roots.length < robotsSitemaps.length) truncated = true;
  let firstDocs: { url: string; xml: string }[] = [];
  if (roots.length > 0) {
    const docs = await Promise.all(roots.map(async (u) => ({ url: u, xml: await fetchFile(u) })));
    for (const d of docs) {
      if (d.xml && parse(d.xml).kind) firstDocs.push({ url: d.url, xml: d.xml });
      else errors.push(`Sitemap listed in robots.txt could not be loaded: ${d.url}`);
    }
  }
  let discoveredBy: SitemapInfo['discoveredBy'] = firstDocs.length ? 'robots' : undefined;
  if (firstDocs.length === 0 && fallback) {
    roots = COMMON_LOCATIONS.map((p) => new URL(p, origin).href);
    const docs = await Promise.all(roots.map(async (u) => ({ url: u, xml: await fetchFile(u) })));
    // Take the first common location that works (they usually duplicate each other).
    const hit = docs.find((d) => d.xml && parse(d.xml).kind);
    firstDocs = hit && hit.xml ? [{ url: hit.url, xml: hit.xml }] : [];
    if (firstDocs.length) discoveredBy = 'common-location';
  }

  if (firstDocs.length === 0) {
    return { found: false, url: null, files, urls: [], truncated: truncated || errors.length > 0, errors };
  }

  // Breadth-first over index files, a few requests at a time.
  const seen = new Set<string>();
  const rootUrl = firstDocs[0].url;
  // A copy: the loop below takes items off the queue.
  let queue: { url: string; xml?: string }[] = [...firstDocs];
  while (queue.length > 0) {
    if (files.length >= maxFiles || Date.now() > deadline || (attempts >= maxFiles && queue.every(item => !item.xml))) {
      truncated = true;
      break;
    }
    const batch = queue.splice(0, Math.min(4, maxFiles - files.length));
    const loaded = await Promise.all(
      batch.map(async (item) => ({ url: item.url, xml: item.xml ?? (await fetchFile(item.url)) }))
    );
    for (const { url, xml } of loaded) {
      if (seen.has(url)) continue;
      seen.add(url);
      if (!xml) {
        errors.push(`Could not load sitemap: ${url}`);
        continue;
      }
      const parsed = parse(xml);
      if (!parsed.kind) {
        errors.push(`Not a valid sitemap: ${url}`);
        continue;
      }
      files.push(url);
      inspectSitemapXml(xml, url, findings);
      if (parsed.kind === 'index') {
        for (const child of parsed.locs) {
          if (seen.has(child) || queue.some(q => q.url === child)) continue;
          if (queue.length >= maxFiles) { truncated = true; break; }
          if (normalizeForMatch(child)) queue.push({ url: child }); else errors.push(`Invalid child sitemap URL: ${child}`);
        }
      } else {
        try {
          const found = sitemapAlternates(xml, 20_000 - alternates.length);
          alternates.push(...found.alternates);
          alternatesTruncated ||= found.truncated;
        } catch { alternatesTruncated = true; }
        for (const loc of parsed.locs) {
          if (urls.size >= maxUrls) {
            truncated = true;
            break;
          }
          if (seenUrls.has(loc)) note(findings.duplicates, loc);
          seenUrls.add(loc);
          if (normalizeForMatch(loc)) urls.add(loc);
        }
      }
    }
    queue = queue.filter((q) => !seen.has(q.url));
  }

  return { found: files.length > 0, url: rootUrl, files, urls: [...urls], truncated: truncated || errors.length > 0, errors, findings, discoveredBy, alternates, alternatesTruncated };
}

/** Exact HTTP URL identity; redirects must be verified, not assumed. */
export const normalizeForMatch = normalizeUrlForComparison;

export function sitemapContains(info: SitemapInfo, ...candidates: (string | null | undefined)[]): boolean {
  const wanted = new Set(candidates.filter((c): c is string => !!c).map(normalizeForMatch).filter(Boolean));
  return info.urls.some((u) => wanted.has(normalizeForMatch(u)));
}

export interface SitemapSampleResult {
  checked: number;
  redirects: { url: string; status: number; location: string }[];
  notFound: { url: string; status: number }[];
  /** Pages that ask not to be indexed (meta robots or X-Robots-Tag). */
  noindex?: { url: string; source: string }[];
  /** Pages whose canonical names another URL. */
  canonicalElsewhere?: { url: string; canonical: string }[];
  errors: { url: string; error: string }[];
}

/** What a page says about its own indexing, read from its headers and <head>. */
export function indexabilityOf(html: string, headers: Record<string, unknown>, pageUrl: string): { noindex: string | null; canonical: string | null } {
  const head = html.slice(0, 300000).split(/<\/head>/i)[0];
  const xrt = String(headers['x-robots-tag'] ?? '');
  let noindex: string | null = null;
  if (/(^|[\s,:])(noindex|none)\b/i.test(xrt) && !/^\s*(?!googlebot)[a-z-]+bot\s*:/i.test(xrt)) noindex = `X-Robots-Tag: ${xrt}`;
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const name = tag.match(/\bname\s*=\s*["']?([^"'\s>]+)/i)?.[1]?.toLowerCase();
    const content = tag.match(/\bcontent\s*=\s*(["'])([\s\S]*?)\1/i)?.[2] ?? '';
    if ((name === 'robots' || name === 'googlebot') && /\b(noindex|none)\b/i.test(content)) noindex ??= `<meta name="${name}" content="${content}">`;
  }
  let canonical: string | null = null;
  for (const m of head.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/\brel\s*=\s*["']?[^"'>]*\bcanonical\b/i.test(tag)) continue;
    const href = tag.match(/\bhref\s*=\s*(["'])([\s\S]*?)\1/i)?.[2];
    if (href) { try { canonical = new URL(decodeXml(href), pageUrl).href; } catch { /* ignore */ } }
    break;
  }
  return { noindex, canonical };
}

/**
 * Check a sample of sitemap page URLs: redirects, dead pages, and pages that
 * cannot be indexed under that URL (noindex, canonical to another URL).
 * Google reports such URLs as "submitted but not indexed".
 */
export async function validateSitemapSample(info: SitemapInfo, sampleSize = 20): Promise<SitemapSampleResult> {
  const redirects: SitemapSampleResult['redirects'] = [];
  const notFound: SitemapSampleResult['notFound'] = [];
  const noindex: NonNullable<SitemapSampleResult['noindex']> = [];
  const canonicalElsewhere: NonNullable<SitemapSampleResult['canonicalElsewhere']> = [];
  const errors: SitemapSampleResult['errors'] = [];

  // Spread the sample across the list instead of only taking the first entries.
  const step = Math.max(1, Math.floor(info.urls.length / sampleSize));
  const sample = info.urls.filter((_, i) => i % step === 0).slice(0, sampleSize);

  // Ten at a time: one slow server would otherwise hold up the whole audit.
  for (let i = 0; i < sample.length; i += 10) {
    await Promise.all(
      sample.slice(i, i + 10).map(async (url) => {
        try {
          const res = await requestUrl({ url, method: 'GET', timeout: 10000, followRedirects: false, readBody: true, maxBodySize: 3 * 1024 * 1024 });
          if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
            redirects.push({ url, status: res.status, location: res.headers.location || '' });
          } else if (res.status === 404 || res.status === 410) {
            notFound.push({ url, status: res.status });
          } else if (res.status < 200 || res.status >= 300) {
            errors.push({ url, error: `Unverified HTTP status: ${res.status}` });
          } else {
            const ix = indexabilityOf(res.body ?? '', res.headers as Record<string, unknown>, url);
            if (ix.noindex) noindex.push({ url, source: ix.noindex });
            else if (ix.canonical && normalizeForMatch(ix.canonical) !== normalizeForMatch(url)) canonicalElsewhere.push({ url, canonical: ix.canonical });
          }
        } catch (e) {
          errors.push({ url, error: e instanceof Error ? e.message : 'Connection error' });
        }
      })
    );
  }

  return { checked: sample.length, redirects, notFound, noindex, canonicalElsewhere, errors };
}
