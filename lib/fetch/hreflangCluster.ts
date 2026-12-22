// lib/fetch/hreflangCluster.ts
//
// Hreflang only works when the pages confirm each other: Google ignores an
// annotation unless the alternate page links back ("return tag"). This fetches
// each alternate URL of the page's hreflang set once and checks that it loads
// without a redirect, is indexable and its own canonical, and links back to
// this page with consistent language codes.
import { requestUrl, type RequestOptions, type RequestResult } from './request';
import { headSignalsFromHtml, hreflangsFromLinkHeader, xRobotsTagNoindex } from '../checks/hreflang';
import { normalizeUrlForComparison } from '../audit/shared';
import type { HreflangTag, HreflangAlternateCheck, HreflangClusterData } from '../audit/types';

export type Fetcher = (options: RequestOptions) => Promise<RequestResult>;

export interface ClusterOptions {
  /** Most alternates to fetch (the rest are counted, not checked). */
  max?: number;
  concurrency?: number;
  fetcher?: Fetcher;
}

const resolve = (href: string, base: string): string | null => {
  try {
    const u = new URL(href, base);
    return /^https?:$/.test(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
};

const queryOf = (u: string | null) => { try { return u ? new URL(u).search : ''; } catch { return ''; } };
/** Grouping key: host and path as normalizeUrlForComparison sees them, plus the query (sites like ?lang=de). */
const urlKey = (u: string) => normalizeUrlForComparison(u) + queryOf(u);
/** Same page: same host and path, and the same query when both have one (so ?utm=... on one side does not matter). */
const sameUrl = (a: string | null, b: string | null) => {
  if (!a || !b || normalizeUrlForComparison(a) !== normalizeUrlForComparison(b)) return false;
  const qa = queryOf(a), qb = queryOf(b);
  return !qa || !qb || qa === qb;
};

const header = (h: RequestResult['headers'], name: string) => {
  const v = h[name];
  return Array.isArray(v) ? v.join(', ') : v ?? null;
};

/**
 * @param pageUrls URLs that identify this page (final URL and canonical); a
 *   return link to any of them counts.
 */
export async function checkHreflangCluster(hreflangs: HreflangTag[], pageUrls: (string | null)[], options: ClusterOptions = {}): Promise<HreflangClusterData> {
  const { max = 12, concurrency = 4, fetcher = requestUrl } = options;
  const base = pageUrls.find(Boolean) as string;
  const selfUrls = pageUrls.filter((u): u is string => !!u);
  const isSelf = (u: string | null) => selfUrls.some((p) => sameUrl(u, p));

  // Distinct alternate URLs (other than this page), with every code that points to each.
  const byUrl = new Map<string, { href: string; codes: string[] }>();
  for (const h of hreflangs) {
    const abs = resolve(h.href, base);
    if (!abs || !h.hreflang) continue;
    if (isSelf(abs)) continue;
    const key = urlKey(abs);
    const entry = byUrl.get(key) ?? { href: abs, codes: [] };
    if (!entry.codes.includes(h.hreflang)) entry.codes.push(h.hreflang);
    byUrl.set(key, entry);
  }
  const targets = [...byUrl.values()].slice(0, max);

  const checkOne = async ({ href, codes }: { href: string; codes: string[] }): Promise<HreflangAlternateCheck> => {
    const out: HreflangAlternateCheck = { href, codes, status: 0, state: 'unverified' };
    let res: RequestResult;
    try {
      res = await fetcher({ url: href, method: 'GET', timeout: 8000, followRedirects: false, maxBodySize: 3 * 1024 * 1024 });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Connection error';
      out.error = msg;
      if (/ENOTFOUND|ECONNREFUSED/.test(msg)) out.state = 'broken';
      return out;
    }
    const s = res.status;
    out.status = s;
    if (s >= 300 && s < 400) {
      out.state = 'redirect';
      out.location = resolve(String(res.headers.location || ''), href) ?? String(res.headers.location || '');
      return out;
    }
    if (s === 404 || s === 410 || (s >= 500 && s !== 503)) { out.state = 'broken'; return out; }
    if (s < 200 || s >= 300) { out.error = `HTTP ${s}`; return out; } // 401/403/429/503: bot walls, rate limits

    out.state = 'ok';
    const contentType = header(res.headers, 'content-type') || '';
    const isHtml = !contentType || /html/i.test(contentType);
    const head = isHtml ? headSignalsFromHtml(res.body || '') : { hreflangs: [], canonical: null, robotsMeta: '', lang: null };
    const set = [...head.hreflangs, ...hreflangsFromLinkHeader(header(res.headers, 'link'))];

    out.noindex = /\b(noindex|none)\b/.test(head.robotsMeta) || xRobotsTagNoindex(header(res.headers, 'x-robots-tag'));
    const canonical = head.canonical ? resolve(head.canonical, href) : null;
    out.canonical = canonical;
    out.canonicalIsOther = !!canonical && !sameUrl(canonical, href);
    out.setSize = set.length;
    const target = (h: { href: string }) => resolve(h.href, href);
    out.returnCodes = [...new Set(set.filter((h) => isSelf(target(h))).map((h) => h.hreflang))];
    out.returnLink = out.returnCodes.length > 0;
    out.selfCodes = [...new Set(set.filter((h) => sameUrl(target(h), href)).map((h) => h.hreflang))];
    return out;
  };

  const alternates: HreflangAlternateCheck[] = [];
  for (let i = 0; i < targets.length; i += concurrency) {
    alternates.push(...(await Promise.all(targets.slice(i, i + concurrency).map(checkOne))));
  }
  return { total: byUrl.size, checked: alternates.length, alternates };
}

/** The codes a hreflang set gives the page identified by pageUrls. */
export function codesForPage(hreflangs: HreflangTag[], pageUrls: (string | null)[]): string[] {
  const urls = pageUrls.filter((u): u is string => !!u);
  const base = urls[0] ?? '';
  return [...new Set(hreflangs.filter((h) => urls.some((p) => sameUrl(resolve(h.href, base), p))).map((h) => h.hreflang))];
}

const lower = (codes: string[] | undefined) => (codes ?? []).map((c) => c.toLowerCase()).filter((c) => c !== 'x-default');

export interface ClusterFindings {
  broken: HreflangAlternateCheck[];
  redirects: HreflangAlternateCheck[];
  noReturn: HreflangAlternateCheck[];
  noindex: HreflangAlternateCheck[];
  canonicalOther: HreflangAlternateCheck[];
  /** Human-readable code disagreements between this page and its alternates. */
  codeMismatches: string[];
  unverified: HreflangAlternateCheck[];
}

/**
 * Sort checked alternates into problems.
 * @param ownCodes the codes this page's set gives this page itself
 */
export function clusterFindings(cluster: HreflangClusterData, ownCodes: string[]): ClusterFindings {
  const ok = cluster.alternates.filter((a) => a.state === 'ok');
  const own = lower(ownCodes);
  const codeMismatches: string[] = [];
  for (const a of ok) {
    // The alternate calls this page by a different language than this page does.
    const theirs = lower(a.returnCodes);
    if (a.returnLink && own.length && theirs.length && !theirs.some((c) => own.includes(c))) {
      codeMismatches.push(`${a.href} calls this page "${theirs.join('", "')}", but this page says "${own.join('", "')}"`);
    }
    // This page calls the alternate by a different language than it calls itself.
    const mine = lower(a.codes), itself = lower(a.selfCodes);
    if (mine.length && itself.length && !itself.some((c) => mine.includes(c))) {
      codeMismatches.push(`this page calls ${a.href} "${mine.join('", "')}", but it calls itself "${itself.join('", "')}"`);
    }
  }
  return {
    broken: cluster.alternates.filter((a) => a.state === 'broken'),
    redirects: cluster.alternates.filter((a) => a.state === 'redirect'),
    noReturn: ok.filter((a) => !a.returnLink),
    noindex: ok.filter((a) => a.noindex),
    canonicalOther: ok.filter((a) => a.canonicalIsOther),
    codeMismatches,
    unverified: cluster.alternates.filter((a) => a.state === 'unverified'),
  };
}
