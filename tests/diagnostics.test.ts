import { describe, it, expect } from 'vitest';
import { extractPage } from '../lib/crawl/extract';
import { segmentOf, segmentReport, structuredReport, redirectReport, canonicalClusters, buildSitemaps, sitemapCandidates, missingAltReport } from '../lib/crawl/diagnostics';
import { sampleUrls, measurementFindings, measuredFlags, sampledUrls, compactCwv, type Measurements } from '../lib/crawl/samples';
import { regexRisk, countText } from '../lib/crawl/safeRegex';
import { runStaticRules, validateRule, type ExtractionRule } from '../lib/crawl/extraction';
import { judgeTarget } from '../lib/crawl/hreflangTargets';
import { computeSiteScore, scoringContext } from '../lib/crawl/scoring';
import { ruleFor } from '../lib/crawl/issueRegistry';
import type { CrawlRecord } from '../lib/crawl/engine';
import type { UrlRow } from '../lib/crawl/analyze';
import { JSDOM } from 'jsdom';

const H = 'https://site.example';

function rec(path: string, extra: Partial<CrawlRecord> = {}): CrawlRecord {
  const key = H + path;
  return {
    key, url: key, finalUrl: key, status: 200, contentType: 'text/html', bytes: 1000, ms: 100, isHtml: true, redirects: [], noindex: false, nofollowPage: false,
    canonical: null, title: 't', metaDescription: 'd', h1: ['h'], h2Count: 0, lang: 'en', hreflangCount: 0, wordCount: 300, contentHash: null, minhash: [], blocks: [], passages: [],
    links: [], resources: [], foundDepth: 1, foundFrom: null, inSitemap: false, inList: false, ...extra,
  } as unknown as CrawlRecord;
}
const row = (path: string, extra: Partial<UrlRow> = {}): UrlRow => ({ url: H + path, status: 200, indexable: true, linkScore: 10, uniqueInlinks: 1, depth: 1, ...extra } as UrlRow);

describe('page extraction', () => {
  it('records structured data and images without alt', () => {
    const html = `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"X"}</script>
      <script type="application/ld+json">{ not json </script></head><body itemscope itemtype="https://schema.org/WebPage">
      <img src="/a.jpg"><img src="/b.jpg" alt=""><img src="/c.jpg" alt="A cat"><img src="/d.jpg" role="presentation"></body></html>`;
    const p = extractPage({ url: `${H}/p`, finalUrl: `${H}/p`, status: 200, html, headers: {} });
    expect(p.structured?.types).toContain('Product');
    expect(p.structured?.blocks).toBe(2);
    expect(p.structured?.parseErrors).toBe(1);
    expect(p.structured?.microdata).toBe(true);
    expect(p.images).toEqual({ total: 4, missingAlt: [`${H}/a.jpg`] });
  });
});

describe('segments', () => {
  it('groups by first folder', () => {
    expect(segmentOf(`${H}/`)).toBe('/');
    expect(segmentOf(`${H}/about`)).toBe('/');
    expect(segmentOf(`${H}/blog/`)).toBe('/blog/');
    expect(segmentOf(`${H}/blog/post-1`)).toBe('/blog/');
    const s = segmentReport([rec('/'), rec('/blog/a', { wordCount: 100 }), rec('/blog/b', { wordCount: 300 }), rec('/blog/c', { status: 404 })], [row('/'), row('/blog/a'), row('/blog/b'), row('/blog/c', { indexable: false })], new Set([`${H}/blog/a`]));
    const blog = s.find((x) => x.segment === '/blog/')!;
    expect(blog).toMatchObject({ urls: 3, indexable: 2, errors: 1, withIssues: 1, medianWords: 200 });
    // A folder with only its index page counts as a top-level page.
    const t = segmentReport([rec('/'), rec('/about-us/'), rec('/blog/'), rec('/blog/a')], [], new Set());
    expect(t.map((x) => [x.segment, x.urls])).toEqual([['/', 2], ['/blog/', 2]]);
  });
});

describe('structured data report', () => {
  const sd = (types: string[], extra: object = {}) => ({ structured: { types, blocks: types.length ? 1 : 0, parseErrors: 0, invalid: 0, warnings: 0, errors: [], deprecated: [], microdata: false, rdfa: false, ...extra } });
  it('finds pages missing a type most of their section has, and invalid markup', () => {
    const recs = [...Array.from({ length: 9 }, (_, i) => rec(`/products/p${i}`, sd(['Product', 'BreadcrumbList']) as Partial<CrawlRecord>)), rec('/products/p9', sd(['BreadcrumbList'], { invalid: 1, errors: ['Product: name missing'] }) as Partial<CrawlRecord>)];
    const r = structuredReport(recs, new Set(recs.map((x) => x.key)));
    expect(r.inconsistent).toEqual([{ url: `${H}/products/p9`, segment: '/products/', missing: 'Product', share: 90 }]);
    expect(r.invalid.map((x) => x.url)).toEqual([`${H}/products/p9`]);
    expect(r.types[0]).toEqual({ type: 'BreadcrumbList', pages: 10 });
  });
  it('does not flag small sections or site-wide types', () => {
    const recs = Array.from({ length: 4 }, (_, i) => rec(`/x/p${i}`, sd(i ? ['Article'] : []) as Partial<CrawlRecord>));
    expect(structuredReport(recs, new Set(recs.map((x) => x.key))).inconsistent).toEqual([]);
  });
});

describe('redirects and canonical clusters', () => {
  it('finds loops, temporary redirects, HTTPS downgrades and other hosts', () => {
    const r = redirectReport([
      rec('/loop', { status: 301, error: 'Redirect loop', redirects: [{ url: `${H}/loop`, status: 301 }, { url: `${H}/loop2`, status: 301 }] } as Partial<CrawlRecord>),
      rec('/tmp', { redirects: [{ url: `${H}/tmp`, status: 302 }], finalUrl: `${H}/new` } as Partial<CrawlRecord>),
      rec('/down', { redirects: [{ url: `${H}/down`, status: 301 }], finalUrl: 'http://site.example/down' } as Partial<CrawlRecord>),
      rec('/away', { redirects: [{ url: `${H}/away`, status: 301 }], finalUrl: 'https://other.example/' } as Partial<CrawlRecord>),
      rec('/www', { redirects: [{ url: `${H}/www`, status: 301 }], finalUrl: 'https://www.site.example/www' } as Partial<CrawlRecord>),
    ]);
    expect(r.loops.map((x) => x.url)).toEqual([`${H}/loop`]);
    expect(r.temporary).toEqual([{ url: `${H}/tmp`, status: 302, to: `${H}/new` }]);
    expect(r.downgrade.map((x) => x.url)).toEqual([`${H}/down`]);
    expect(r.crossHost.map((x) => x.url)).toEqual([`${H}/away`]);
  });
  it('groups canonicalised pages by target and judges the target', () => {
    const c = canonicalClusters([
      rec('/a?x=1', { canonical: `${H}/a` }), rec('/a?x=2', { canonical: `${H}/a` }), rec('/a', { canonical: `${H}/a` }),
      rec('/b?x=1', { canonical: `${H}/b` }), rec('/b', { noindex: true }),
      rec('/c?x=1', { canonical: `${H}/c` }),
    ], (u) => u);
    expect(c.map((x) => [x.target, x.targetState, x.members.length])).toEqual([[`${H}/a`, 'indexable', 2], [`${H}/b`, 'noindex', 1], [`${H}/c`, 'not-crawled', 1]]);
  });
});

describe('XML sitemap generation', () => {
  it('lists verified indexable pages without lastmod and escapes URLs', () => {
    const recs = [rec('/'), rec('/a?x=1&y=2'), rec('/redirect', { redirects: [{ url: `${H}/redirect`, status: 301 }] } as Partial<CrawlRecord>), rec('/file.pdf', { isHtml: false })];
    const rows = [row('/'), row('/a?x=1&y=2'), row('/redirect', { indexable: true }), row('/file.pdf'), row('/noindex', { indexable: false })];
    const urls = sitemapCandidates(rows, recs);
    expect(urls).toEqual([`${H}/`, `${H}/a?x=1&y=2`]);
    const { files } = buildSitemaps(urls);
    expect(files).toHaveLength(1);
    expect(files[0].xml).toContain('<loc>https://site.example/a?x=1&amp;y=2</loc>');
    expect(files[0].xml).not.toContain('lastmod');
  });
  it('splits large lists and adds an index', () => {
    const { files } = buildSitemaps(Array.from({ length: 5 }, (_, i) => `${H}/p${i}`), H, 2);
    expect(files.map((f) => f.name)).toEqual(['sitemap-index.xml', 'sitemap-1.xml', 'sitemap-2.xml', 'sitemap-3.xml']);
    expect(files[0].xml).toContain(`<loc>${H}/sitemap-2.xml</loc>`);
  });
  it('lists images without alt per page', () => {
    expect(missingAltReport([rec('/', { images: { total: 2, missingAlt: [`${H}/a.jpg`] } } as Partial<CrawlRecord>), rec('/b', { images: { total: 1, missingAlt: [] } } as Partial<CrawlRecord>)])).toEqual([{ url: `${H}/`, images: [`${H}/a.jpg`], total: 2 }]);
  });
});

describe('sampled checks', () => {
  it('samples the start page and the most-linked page per section', () => {
    const rows = [row('/', { linkScore: 100 }), row('/blog/a', { linkScore: 50 }), row('/blog/b', { linkScore: 60 }), row('/shop/x', { linkScore: 5 }), row('/n', { indexable: false })];
    const recs = rows.map((r) => rec(new URL(r.url).pathname));
    expect(sampleUrls(rows, recs, `${H}/`, 3)).toEqual([`${H}/`, `${H}/blog/b`, `${H}/shop/x`]);
  });
  const m: Measurements = {
    cwv: [
      { url: `${H}/`, fetchedAt: '', state: 'ok', field: { scope: 'origin', overall: 'poor', lcp: 4500, inp: 300, cls: 0.3 }, lab: { score: 30, lcp: 5000, cls: 0.3, tbt: 900 } },
      { url: `${H}/b`, fetchedAt: '', state: 'quota', error: 'quota', field: null, lab: null },
    ],
    render: [{ url: `${H}/`, fetchedAt: '', rawVsRendered: [], parity: null, mobile: { overflow: false, narrowOverflow: false, viewportMeta: 'width=device-width', smallTapTargets: 0, smallTextShare: 0, interstitial: null }, axe: { version: '4', violations: [{ id: 'image-alt', impact: 'critical', help: '', helpUrl: 'https://dequeuniversity.com/rules/axe/4.10/image-alt', nodes: 2, targets: [] }], incomplete: 0, passes: 10 }, jsErrors: 0 }],
  };
  it('turns measurements into findings and flags', () => {
    const f = measurementFindings(m);
    expect(f.map((x) => x.id).sort()).toEqual(['a11y-serious', 'cwv-poor']);
    expect(measuredFlags(m)).toEqual({ coreWebVitals: true, mobile: true, accessibility: true, rendering: true });
    expect(sampledUrls(m)).toEqual([`${H}/`]);
    expect(measuredFlags({ cwv: [m.cwv[1]], render: [] }).coreWebVitals).toBe(false);
    for (const x of f) expect(ruleFor(x.id, x.group).population).toBe('sampled');
  });
  it('a missing PageSpeed key leaves Core Web Vitals untested, never failed', () => {
    const c = compactCwv(`${H}/`, { error: 'quota', errorKind: 'quota' } as never);
    expect(c.state).toBe('quota');
    const records = [rec('/')];
    const rows = [row('/', { depth: 0, linkScore: 100, reason: null, redirectTo: null } as Partial<UrlRow>)];
    const ctx = (measured: object) => scoringContext({ mode: 'spider', records, indexable: 1, robotsHosts: [], startUrl: `${H}/`, sitemapUrls: 0, probeVerdict: 'decided', duplicatesAnalysed: true, resources: 0, hreflangDeclarations: 0, measured });
    const untested = computeSiteScore({ rows, records, findings: measurementFindings({ cwv: [c], render: [] }), context: ctx(measuredFlags({ cwv: [c], render: [] })), crawl: { state: 'complete', discovered: 1, startUrl: `${H}/` }, sampled: [] });
    const perfA = untested.categoryScores.find((x) => x.category === 'performance')!;
    expect(perfA.checks.find((k) => k.id === 'core-web-vitals')!.status).toBe('untested');
    const measured = computeSiteScore({ rows, records, findings: measurementFindings(m), context: ctx(measuredFlags(m)), crawl: { state: 'complete', discovered: 1, startUrl: `${H}/` }, sampled: sampledUrls(m) });
    const perfB = measured.categoryScores.find((x) => x.category === 'performance')!;
    expect(perfB.checks.find((k) => k.id === 'core-web-vitals')!.status).toBe('failed');
    expect(measured.scoreDeductions.some((d) => d.issueId === 'cwv-poor')).toBe(true);
  });
});

describe('ReDoS-safe custom search', () => {
  it('refuses catastrophic patterns', () => {
    for (const p of ['(a+)+$', '(\\w*)*x', '(a|a)*', '(a|ab)+c', '(.+){2,}', '(\\d|\\w)+!', '(x)\\1', '(?<=a)b', 'a'.repeat(400)]) expect(regexRisk(p), p).not.toBeNull();
  });
  it('accepts ordinary patterns', () => {
    for (const p of ['Duration:\\s*(\\d+ days?)', 'G-[A-Z0-9]{6,12}', '(?:foo|bar)+', '<h1[^>]*>([^<]+)</h1>', '(\\d{1,3}(?:,\\d{3})*)', 'price:\\s*([0-9.]+)']) expect(regexRisk(p), p).toBeNull();
  });
  it('validates and runs rules safely', () => {
    const bad: ExtractionRule = { id: 'r', name: 'x', type: 'regex', expr: '(a+)+$', output: 'text', all: false };
    expect(validateRule(bad)).toMatch(/freeze/);
    const doc = new JSDOM('<p>Hello</p>').window.document;
    expect(runStaticRules([bad], 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!', doc).r[0]).toMatch(/^Error: /);
    const search: ExtractionRule = { id: 's', name: 'gtag', type: 'search', expr: "gtag('config'", output: 'text', all: false };
    expect(runStaticRules([search], "gtag('config','G-1'); GTAG('CONFIG','G-2')", doc).s).toEqual(['2']);
    expect(runStaticRules([search], 'nothing', doc).s).toEqual(['0']);
    expect(countText('a.b.a.b', 'a.b')).toBe(2);
  });
});

describe('cross-domain hreflang targets', () => {
  const p = { page: `${H}/en/`, lang: 'de', target: 'https://site.de/' };
  const t = (x: object) => ({ status: 200, finalUrl: 'https://site.de/', redirects: [], noindex: false, canonical: null, hreflangs: [{ lang: 'en', href: `${H}/en/`, source: 'html' }], ...x }) as never;
  it('accepts a reciprocal indexable target', () => expect(judgeTarget(p, t({})).verdict).toBe('ok'));
  it('flags missing return links, redirects, noindex and canonicals elsewhere', () => {
    expect(judgeTarget(p, t({ hreflangs: [] })).verdict).toBe('missing-return');
    expect(judgeTarget(p, t({ redirects: [{ url: 'https://site.de/', status: 301 }], finalUrl: 'https://site.de/de/' })).verdict).toBe('redirect');
    expect(judgeTarget(p, t({ noindex: true })).verdict).toBe('noindex');
    expect(judgeTarget(p, t({ canonical: 'https://site.de/home' })).verdict).toBe('canonicalised');
    expect(judgeTarget(p, t({ status: 0, error: 'timeout' })).verdict).toBe('unreachable');
  });
});
