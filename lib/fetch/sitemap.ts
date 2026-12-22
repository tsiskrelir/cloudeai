// lib/fetch/sitemap.ts
//
// One sitemap loader for the whole app. Discovers sitemaps the way search
// engines do (robots.txt "Sitemap:" lines first, then common locations),
// follows sitemap index files, handles gzip, CDATA and XML entities, and is
// loaded once per audit.

import zlib from 'zlib';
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
    const loc = block.match(/<(?:\w+:)?loc[^>]*>([\s\S]*?)<\/(?:\w+:)?loc>/i)?.[1];
    if (loc) locs.push(decodeXml(loc));
  }
  return { kind: isIndex ? 'index' : 'urlset', locs };
}

async function fetchSitemapFile(url: string): Promise<string | null> {
  try {
    assertSafeUrl(url);
    const res = await requestUrl({ url, timeout: 15000, readBody: true, keepRawBody: true, maxBodySize: 50 * 1024 * 1024 });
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
  { maxFiles = 30, maxUrls = 50000, fallback = true } = {}
): Promise<SitemapInfo> {
  const errors: string[] = [];
  const files: string[] = [];
  const urls = new Set<string>();
  let truncated = false;
  let attempts = 0;
  const fetchFile = async (url: string) => {
    if (attempts >= maxFiles) { truncated = true; return null; }
    attempts++;
    try { return await fetchSitemapFile(url); }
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
  if (firstDocs.length === 0 && fallback) {
    roots = COMMON_LOCATIONS.map((p) => new URL(p, origin).href);
    const docs = await Promise.all(roots.map(async (u) => ({ url: u, xml: await fetchFile(u) })));
    // Take the first common location that works (they usually duplicate each other).
    const hit = docs.find((d) => d.xml && parse(d.xml).kind);
    firstDocs = hit && hit.xml ? [{ url: hit.url, xml: hit.xml }] : [];
  }

  if (firstDocs.length === 0) {
    return { found: false, url: null, files, urls: [], truncated: truncated || errors.length > 0, errors };
  }

  // Breadth-first over index files, a few requests at a time.
  const seen = new Set<string>();
  let queue: { url: string; xml?: string }[] = firstDocs;
  while (queue.length > 0) {
    if (files.length >= maxFiles || (attempts >= maxFiles && queue.every(item => !item.xml))) {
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
      if (parsed.kind === 'index') {
        for (const child of parsed.locs) {
          if (seen.has(child) || queue.some(q => q.url === child)) continue;
          if (queue.length >= maxFiles) { truncated = true; break; }
          if (normalizeForMatch(child)) queue.push({ url: child }); else errors.push(`Invalid child sitemap URL: ${child}`);
        }
      } else {
        for (const loc of parsed.locs) {
          if (urls.size >= maxUrls) {
            truncated = true;
            break;
          }
          if (normalizeForMatch(loc)) urls.add(loc); else { truncated = true; }
        }
      }
    }
    queue = queue.filter((q) => !seen.has(q.url));
  }

  return { found: files.length > 0, url: firstDocs[0].url, files, urls: [...urls], truncated: truncated || errors.length > 0, errors };
}

/** Exact HTTP URL identity; redirects must be verified, not assumed. */
export const normalizeForMatch = normalizeUrlForComparison;

export function sitemapContains(info: SitemapInfo, ...candidates: (string | null | undefined)[]): boolean {
  const wanted = new Set(candidates.filter((c): c is string => !!c).map(normalizeForMatch).filter(Boolean));
  return info.urls.some((u) => wanted.has(normalizeForMatch(u)));
}

/** Check a sample of sitemap page URLs for redirects and dead pages. */
export async function validateSitemapSample(
  info: SitemapInfo,
  sampleSize = 20
): Promise<{
  checked: number;
  redirects: { url: string; status: number; location: string }[];
  notFound: { url: string; status: number }[];
  errors: { url: string; error: string }[];
}> {
  const redirects: { url: string; status: number; location: string }[] = [];
  const notFound: { url: string; status: number }[] = [];
  const errors: { url: string; error: string }[] = [];

  // Spread the sample across the list instead of only taking the first entries.
  const step = Math.max(1, Math.floor(info.urls.length / sampleSize));
  const sample = info.urls.filter((_, i) => i % step === 0).slice(0, sampleSize);

  for (let i = 0; i < sample.length; i += 5) {
    await Promise.all(
      sample.slice(i, i + 5).map(async (url) => {
        try {
          let res = await requestUrl({ url, method: 'HEAD', timeout: 8000, followRedirects: false, readBody: false });
          if (res.status >= 400) {
            res = await requestUrl({ url, method: 'GET', timeout: 10000, followRedirects: false, readBody: false });
          }
          if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
            const location = res.headers.location || '';
            // A redirect that only adds/removes a trailing slash is still a redirect worth fixing.
            redirects.push({ url, status: res.status, location });
          } else if (res.status === 404 || res.status === 410) {
            notFound.push({ url, status: res.status });
          } else if (res.status < 200 || res.status >= 300) {
            errors.push({ url, error: `Unverified HTTP status: ${res.status}` });
          }
        } catch (e) {
          errors.push({ url, error: e instanceof Error ? e.message : 'Connection error' });
        }
      })
    );
  }

  return { checked: sample.length, redirects, notFound, errors };
}

