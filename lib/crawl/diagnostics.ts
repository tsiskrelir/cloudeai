// lib/crawl/diagnostics.ts
//
// Site-wide diagnostics computed from crawl records alone: structured data,
// image alt text, redirects, canonical clusters, segments, and an XML sitemap
// built from what the crawl verified. Everything here is deterministic and
// shared by the browser crawl and the background worker.
import type { CrawlRecord } from './engine';
import type { UrlRow } from './analyze';

/* ------------------------------------------------------------------ segments */

/** A URL's segment: its first folder ("/blog/"), or "/" for top-level pages. */
export function segmentOf(url: string): string {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    return parts.length > 1 || (parts.length === 1 && new URL(url).pathname.endsWith('/')) ? `/${parts[0]}/` : '/';
  } catch { return '/'; }
}

export interface SegmentRow {
  segment: string; urls: number; html: number; indexable: number; errors: number; redirects: number; noindex: number;
  /** Unique URLs of this segment with at least one finding. */
  withIssues: number;
  medianWords: number | null; medianMs: number | null; withSchema: number; missingAlt: number;
}

const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };

export function segmentReport(records: CrawlRecord[], rows: UrlRow[], issueUrls: Set<string>): SegmentRow[] {
  const rowOf = new Map(rows.map((r) => [r.url, r]));
  const by = new Map<string, CrawlRecord[]>();
  for (const r of records) { if (!r.ms && !r.blockedByRobots) continue; const s = segmentOf(r.key); (by.get(s) ?? by.set(s, []).get(s)!).push(r); }
  // A folder that holds only its own index page ("/about-us/") is a top-level page, not a section.
  for (const [s, list] of [...by]) {
    if (s === '/' || list.some((r) => { try { return new URL(r.key).pathname !== s; } catch { return true; } })) continue;
    by.delete(s);
    (by.get('/') ?? by.set('/', []).get('/')!).push(...list);
  }
  return [...by.entries()].map(([segment, list]) => {
    const html = list.filter((r) => r.isHtml && r.status >= 200 && r.status < 300 && !r.redirects.length);
    return {
      segment, urls: list.length, html: html.length,
      indexable: list.filter((r) => rowOf.get(r.key)?.indexable).length,
      errors: list.filter((r) => r.status >= 400 || (!!r.error && !r.blockedByRobots)).length,
      redirects: list.filter((r) => r.redirects.length > 0).length,
      noindex: html.filter((r) => r.noindex).length,
      withIssues: list.filter((r) => issueUrls.has(r.key)).length,
      medianWords: median(html.map((r) => r.wordCount)),
      medianMs: median(list.filter((r) => r.ms > 0).map((r) => r.ms)),
      withSchema: html.filter((r) => (r.structured?.types.length ?? 0) > 0).length,
      missingAlt: html.filter((r) => (r.images?.missingAlt.length ?? 0) > 0).length,
    };
  }).sort((a, b) => b.urls - a.urls || a.segment.localeCompare(b.segment));
}

/* ------------------------------------------------------------ structured data */

export interface StructuredReport {
  /** Pages whose structured data was extracted (records from 2.0 on). */
  analysed: number;
  withJsonLd: number; withMicrodata: number; withRdfa: number;
  types: { type: string; pages: number }[];
  invalid: { url: string; parseErrors: number; invalid: number; errors: string[] }[];
  warnings: { url: string; count: number }[];
  deprecated: { url: string; items: string[] }[];
  /** Pages in a segment where most pages carry a type this page lacks. */
  inconsistent: { url: string; segment: string; missing: string; share: number }[];
}

/** Types that describe the page itself and are expected to repeat across a template (not site-wide boilerplate). */
const SITE_WIDE = new Set(['WebSite', 'Organization', 'LocalBusiness', 'WebPage', 'SiteNavigationElement', 'WPHeader', 'WPFooter', 'ImageObject', 'Person', 'SearchAction', 'ReadAction', 'EntryPoint', 'ListItem', 'Thing']);

export function structuredReport(records: CrawlRecord[], indexable: Set<string>): StructuredReport {
  const pages = records.filter((r) => r.structured && r.isHtml && r.status >= 200 && r.status < 300 && !r.redirects.length);
  const typeCount = new Map<string, number>();
  for (const p of pages) for (const t of p.structured!.types) typeCount.set(t, (typeCount.get(t) ?? 0) + 1);
  const out: StructuredReport = {
    analysed: pages.length,
    withJsonLd: pages.filter((p) => p.structured!.blocks > 0).length,
    withMicrodata: pages.filter((p) => p.structured!.microdata).length,
    withRdfa: pages.filter((p) => p.structured!.rdfa).length,
    types: [...typeCount].map(([type, n]) => ({ type, pages: n })).sort((a, b) => b.pages - a.pages || a.type.localeCompare(b.type)),
    invalid: pages.filter((p) => p.structured!.parseErrors > 0 || p.structured!.invalid > 0).map((p) => ({ url: p.key, parseErrors: p.structured!.parseErrors, invalid: p.structured!.invalid, errors: p.structured!.errors })),
    warnings: pages.filter((p) => p.structured!.warnings > 0 && !p.structured!.invalid).map((p) => ({ url: p.key, count: p.structured!.warnings })),
    deprecated: pages.filter((p) => p.structured!.deprecated.length > 0).map((p) => ({ url: p.key, items: p.structured!.deprecated })),
    inconsistent: [],
  };
  // Consistency: within a segment of at least 5 indexable pages, a page-level type that 70–99 % of them carry.
  const bySeg = new Map<string, CrawlRecord[]>();
  for (const p of pages) if (indexable.has(p.key)) (bySeg.get(segmentOf(p.key)) ?? bySeg.set(segmentOf(p.key), []).get(segmentOf(p.key))!).push(p);
  for (const [segment, list] of bySeg) {
    if (list.length < 5 || segment === '/') continue;
    const counts = new Map<string, number>();
    for (const p of list) for (const t of new Set(p.structured!.types)) if (!SITE_WIDE.has(t)) counts.set(t, (counts.get(t) ?? 0) + 1);
    for (const [type, n] of counts) {
      const share = n / list.length;
      if (share < 0.7 || share >= 1) continue;
      for (const p of list) if (!p.structured!.types.includes(type)) out.inconsistent.push({ url: p.key, segment, missing: type, share: Math.round(share * 100) });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ images */

export function missingAltReport(records: CrawlRecord[]): { url: string; images: string[]; total: number }[] {
  return records.filter((r) => r.images && r.images.missingAlt.length > 0 && r.isHtml && r.status >= 200 && r.status < 300 && !r.redirects.length)
    .map((r) => ({ url: r.key, images: r.images!.missingAlt, total: r.images!.total }));
}

/* ----------------------------------------------------------------- redirects */

export interface RedirectReport {
  loops: { url: string; error: string; hops: string }[];
  temporary: { url: string; status: number; to: string }[];
  downgrade: { url: string; hops: string; finalUrl: string }[];
  crossHost: { url: string; finalUrl: string }[];
}

const isLoop = (e?: string) => !!e && /redirect loop|too many redirects/i.test(e);

export function redirectReport(records: CrawlRecord[]): RedirectReport {
  const out: RedirectReport = { loops: [], temporary: [], downgrade: [], crossHost: [] };
  for (const r of records) {
    const hops = r.redirects;
    if (isLoop(r.error)) out.loops.push({ url: r.key, error: r.error!, hops: hops.map((h) => `${h.status} ${h.url}`).join(' → ') });
    if (!hops.length) continue;
    // A temporary redirect (302, 303, 307) as the first hop of an internal URL: the old URL stays indexed.
    if ([302, 303, 307].includes(hops[0].status)) out.temporary.push({ url: r.key, status: hops[0].status, to: hops[1]?.url ?? r.finalUrl });
    const chain = [r.key, ...hops.slice(1).map((h) => h.url), r.finalUrl];
    if (chain.some((u, i) => i > 0 && u.startsWith('http://') && chain[i - 1].startsWith('https://'))) out.downgrade.push({ url: r.key, hops: hops.map((h) => String(h.status)).join(' → '), finalUrl: r.finalUrl });
    try { if (new URL(r.finalUrl).hostname.replace(/^www\./, '') !== new URL(r.key).hostname.replace(/^www\./, '')) out.crossHost.push({ url: r.key, finalUrl: r.finalUrl }); } catch { /* ignore */ }
  }
  return out;
}

/* -------------------------------------------------------- canonical clusters */

export interface CanonicalCluster {
  /** The URL the members name as canonical. */
  target: string;
  /** Pages that declare it, the target itself excluded. */
  members: string[];
  /** What the crawl saw at the target. */
  targetState: 'indexable' | 'not-crawled' | 'redirect' | 'error' | 'noindex' | 'canonicalised' | 'blocked';
  /** The target declares itself (or nothing) as canonical. */
  selfCanonical: boolean | null;
}

export function canonicalClusters(records: CrawlRecord[], key: (u: string) => string): CanonicalCluster[] {
  const byKey = new Map(records.map((r) => [r.key, r]));
  const groups = new Map<string, string[]>();
  for (const r of records) {
    if (!r.canonical || !r.isHtml || r.redirects.length || r.status < 200 || r.status >= 300) continue;
    const t = key(r.canonical);
    if (t === r.key) continue;
    (groups.get(t) ?? groups.set(t, []).get(t)!).push(r.key);
  }
  return [...groups].map(([target, members]) => {
    const t = byKey.get(target);
    let targetState: CanonicalCluster['targetState'] = 'indexable';
    let selfCanonical: boolean | null = null;
    if (!t || (!t.ms && !t.blockedByRobots)) targetState = 'not-crawled';
    else if (t.blockedByRobots) targetState = 'blocked';
    else if (t.redirects.length) targetState = 'redirect';
    else if (t.status >= 400 || t.error) targetState = 'error';
    else if (t.noindex) targetState = 'noindex';
    else {
      selfCanonical = !t.canonical || key(t.canonical) === t.key;
      if (!selfCanonical) targetState = 'canonicalised';
    }
    return { target, members: members.sort(), targetState, selfCanonical };
  }).sort((a, b) => b.members.length - a.members.length || a.target.localeCompare(b.target));
}

/* ------------------------------------------------------------- XML sitemap */

/**
 * An XML sitemap of the pages the crawl verified as indexable (200, HTML,
 * self-canonical or no canonical, not noindex, not blocked). No <lastmod>:
 * the crawl does not know when content changed, and a made-up date is worse
 * than none. Split at 50,000 URLs; with several files, an index lists them.
 * Nothing is submitted anywhere.
 */
export function buildSitemaps(urls: string[], indexBase: string | null = null, max = 50_000): { files: { name: string; xml: string }[]; urls: number } {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  const list = [...new Set(urls)].sort();
  const files: { name: string; xml: string }[] = [];
  for (let i = 0; i < list.length || (i === 0 && files.length === 0); i += max) {
    const part = list.slice(i, i + max);
    files.push({ name: list.length > max ? `sitemap-${files.length + 1}.xml` : 'sitemap.xml', xml: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${part.map((u) => `  <url><loc>${esc(u)}</loc></url>`).join('\n')}\n</urlset>\n` });
    if (!list.length) break;
  }
  if (files.length > 1) {
    const base = (indexBase ?? '').replace(/\/?$/, '/');
    files.unshift({ name: 'sitemap-index.xml', xml: `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${files.map((f) => `  <sitemap><loc>${esc(base + f.name)}</loc></sitemap>`).join('\n')}\n</sitemapindex>\n` });
  }
  return { files, urls: list.length };
}

/** Indexable pages for the generated sitemap, from the analysis rows. */
export function sitemapCandidates(rows: UrlRow[], records: CrawlRecord[]): string[] {
  const rec = new Map(records.map((r) => [r.key, r]));
  return rows.filter((r) => r.indexable && rec.get(r.url)?.isHtml && !rec.get(r.url)?.redirects.length).map((r) => r.url);
}
