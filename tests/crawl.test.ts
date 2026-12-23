import { describe, it, expect } from 'vitest';
import { extractPage } from '../lib/crawl/extract';
import { minhash, normaliseText, similarity } from '../lib/crawl/hash';
import { normaliseUrl, makeScope, compilePattern } from '../lib/crawl/url';
import { CrawlEngine, DEFAULT_SETTINGS, type CrawlSettings } from '../lib/crawl/engine';
import { analyseSite, linkScores } from '../lib/crawl/analyze';
import { headersFor, checkAuth, crawlPage, followHops } from '../lib/crawl/fetchPage';
import { parseFetchConfig } from '../lib/crawl/config';
import { buildFindings } from '../lib/crawl/findings';
import { RULE_PRESETS, runStaticRules, validateRule, type ExtractionRule } from '../lib/crawl/extraction';
import { JSDOM } from 'jsdom';
import type { CrawledPage } from '../lib/crawl/types';
import type { RequestResult } from '../lib/fetch/request';
import { toGraphML } from '../lib/crawl/graphml';
import { analyseDuplicates, pairsAt } from '../lib/crawl/duplicates';
import { probePath, toProbe } from '../lib/crawl/soft404';
import type { CrawlRecord } from '../lib/crawl/engine';

/** The duplicate analysis the report runs in a worker, on the pages that answered 200 with HTML. */
const dupOf = (records: CrawlRecord[]) => analyseDuplicates(records.filter((r) => r.isHtml && r.status >= 200 && r.status < 300 && !r.error && !r.redirects.length)
  .map((r) => ({ url: r.key, title: r.title, wordCount: r.wordCount, contentHash: r.contentHash, passages: r.passages, passagesTruncated: r.passagesTruncated })));

const ORIGIN = 'https://tours.example';
const words = (n: number, seed: string) => Array.from({ length: n }, (_, i) => `${seed}${i % 37} word${(i * 7) % 53}`).join(' ');
const tourText = words(120, 'kazbegi');

const shell = (title: string, body: string, extra = '') => `<!doctype html><html lang="en"><head><title>${title}</title>
<meta name="description" content="Desc ${title}">${extra}</head><body>
<nav><a href="/">Home</a> <a href="/tours/">Tours</a> <a href="/blog/">Blog</a></nav>
<main>${body}</main><footer><a href="/contact/">Contact</a></footer></body></html>`;

// A small travel site: categories, tours, blog, a redirect, a 404, an orphan and duplicates.
const SITE: Record<string, { status: number; html?: string; location?: string; headers?: Record<string, string> }> = {
  '/': { status: 200, html: shell('Georgia tours', `<h1>Georgia tours</h1><a href="/tours/">All tours</a> <a href="/old-tour/">Old tour</a> <a href="/missing/">click here</a> <a href="/tours/?utm_source=x">Tours tracked</a>`) },
  '/tours/': { status: 200, html: shell('Tours in Georgia', `<h1>Tours</h1><a href="/tours/kazbegi/">Kazbegi day tour</a> <a href="/tours/kazbegi-2/">Kazbegi tour</a> <a href="/tours/canon/">Canon</a> <a href="/tours/kazbegi/" rel="nofollow">Kazbegi again</a>`) },
  '/tours/kazbegi/': { status: 200, html: shell('Kazbegi day tour from Tbilisi', `<h1>Kazbegi day tour</h1><p>${tourText}</p><p>${words(20, 'shared')} booking terms apply</p>`) },
  '/tours/kazbegi-2/': { status: 200, html: shell('Kazbegi day tour from Tbilisi', `<h1>Kazbegi tour</h1><p>${tourText} extra</p><p>${words(20, 'shared')} booking terms apply</p>`) },
  '/tours/canon/': { status: 200, html: shell('Canon', `<h1>Canon</h1><p>${words(20, 'shared')} booking terms apply</p>`, '<link rel="canonical" href="/tours/kazbegi/">') },
  '/old-tour/': { status: 301, location: '/tours/kazbegi/' },
  '/missing/': { status: 404, html: '<html><body>Not found</body></html>' },
  '/blog/': { status: 200, html: shell('Blog', '<h1>Blog</h1><a href="/blog/post/">Read more</a>') },
  '/blog/post/': { status: 200, html: shell('Post', '<h1>Post</h1><p>Text</p>') },
  '/contact/': { status: 200, html: shell('Contact', '<h1>Contact</h1>') },
  '/orphan/': { status: 200, html: shell('Orphan tour', '<h1>Orphan</h1>') },
  '/private/': { status: 200, html: shell('Private', '<h1>Private</h1>') },
};

/** Fake requestUrl that serves SITE. */
const fakeFetch = async (o: { url: string; method?: string }): Promise<RequestResult> => {
  const u = new URL(o.url);
  const entry = SITE[u.pathname] ?? { status: 404, html: 'nope' };
  const headers: Record<string, string> = { 'content-type': 'text/html; charset=utf-8', ...(entry.headers ?? {}) };
  if (entry.location) headers.location = entry.location;
  return { status: entry.status, headers, body: o.method === 'HEAD' ? undefined : entry.html ?? '', finalUrl: o.url };
};

/** Stands in for the two API routes. */
function fakePost(sitemap: string[]) {
  return async (path: string, body: unknown): Promise<Response> => {
    const b = body as { urls?: string[]; resources?: string[] };
    if (path === '/api/crawl/start') {
      return new Response(JSON.stringify({
        start: `${ORIGIN}/`,
        robots: { state: 'found', content: 'User-agent: *\nDisallow: /private/', token: '*', sitemaps: [] },
        sitemap: { urls: sitemap, files: [], truncated: false, errors: [] },
      }), { status: 200 });
    }
    const pages: CrawledPage[] = [];
    for (const u of b.urls ?? []) pages.push(await crawlPage(u, { userAgent: 'chrome-mobile', render: 'html' }, fakeFetch as never));
    return new Response(JSON.stringify({ pages, resources: [] }), { status: 200 });
  };
}

const settings = (patch: Partial<CrawlSettings> = {}): CrawlSettings => ({ ...DEFAULT_SETTINGS, startUrl: `${ORIGIN}/`, speed: 'fast', ...patch });

describe('crawl: page extraction', () => {
  it('records links with anchors, rel, position and main-content hashes', () => {
    const p = extractPage({ url: `${ORIGIN}/x`, finalUrl: `${ORIGIN}/x`, status: 200, headers: {}, html: shell('T', '<a href="/a" rel="nofollow sponsored">A</a><a href="/b"><img src="/i.jpg" alt="Pic"></a><p>' + tourText + '</p>') });
    const a = p.links.find((l) => l.url.endsWith('/a'))!;
    expect(a.follow).toBe(false);
    expect(a.rel).toBe('nofollow sponsored');
    expect(a.position).toBe('content');
    expect(p.links.find((l) => l.url.endsWith('/tours/'))!.position).toBe('nav');
    expect(p.links.find((l) => l.url.endsWith('/b'))!.anchor).toBe('[image] Pic');
    expect(p.resources.some((r) => r.kind === 'image' && r.url.endsWith('/i.jpg'))).toBe(true);
    // Navigation and footer text are not part of the content hash.
    expect(p.wordCount).toBeGreaterThan(200);
    expect(p.minhash).toHaveLength(64);
    expect(p.blocks.length).toBe(1);
  });

  it('reads noindex and nofollow from X-Robots-Tag and the canonical from the Link header', () => {
    const p = extractPage({ url: `${ORIGIN}/x`, finalUrl: `${ORIGIN}/x`, status: 200, headers: { 'x-robots-tag': 'otherbot: noindex, googlebot: noindex, nofollow', link: '<https://tours.example/y>; rel="canonical"' }, html: '<html><body><a href="/z">z</a></body></html>' });
    expect(p.noindex).toBe(true);
    expect(p.nofollowPage).toBe(true);
    expect(p.links[0].follow).toBe(false);
    expect(p.canonical).toBe('https://tours.example/y');
  });
});

describe('crawl: hashing and URLs', () => {
  it('estimates similarity with MinHash', () => {
    const a = minhash(normaliseText(tourText))!;
    const b = minhash(normaliseText(tourText + ' extra'))!;
    const c = minhash(normaliseText(words(120, 'batumi')))!;
    expect(similarity(a, b)).toBeGreaterThan(0.85);
    expect(similarity(a, c)).toBeLessThan(0.2);
  });

  it('normalises URLs and handles parameters as configured', () => {
    const s = { params: 'strip-tracking' as const, stripParams: ['sort'] };
    expect(normaliseUrl('HTTPS://Tours.Example:443/a?utm_source=x&b=2&a=1&sort=p#top', s)).toBe('https://tours.example/a?a=1&b=2');
    expect(normaliseUrl('https://tours.example/a?x=1', { params: 'skip', stripParams: [] })).toBeNull();
    expect(normaliseUrl('mailto:a@b.c', s)).toBeNull();
  });

  it('applies scope, subdomains and include/exclude patterns', () => {
    const base = { startUrl: 'https://www.tours.example/', params: 'keep' as const, stripParams: [] };
    const scope = makeScope({ ...base, subdomains: 'same-host', include: [], exclude: ['*/wp-admin/*', 're:\\?replytocom='] });
    expect(scope.shouldCrawl('https://tours.example/a')).toBe(true);
    expect(scope.shouldCrawl('https://blog.tours.example/a')).toBe(false);
    expect(scope.shouldCrawl('https://tours.example/wp-admin/x')).toBe(false);
    expect(scope.shouldCrawl('https://tours.example/p?replytocom=4')).toBe(false);
    const sub = makeScope({ ...base, subdomains: 'subdomains', include: ['/tours/'], exclude: [] });
    expect(sub.shouldCrawl('https://de.tours.example/tours/a')).toBe(true);
    expect(sub.shouldCrawl('https://de.tours.example/blog/a')).toBe(false);
    expect(sub.isInternal('https://nottours.example/')).toBe(false);
    expect(compilePattern('re:[')).toBeNull();
    expect(compilePattern('/tours/')!.test('https://x.example/tours/a')).toBe(true);
  });
});

describe('crawl: credentials', () => {
  it('works out credentials again on every redirect hop', async () => {
    const config = parseFetchConfig({ userAgent: 'chrome-mobile', render: 'html', authorised: true, auth: { host: 'staging.example.com', kind: 'basic', user: 'u', password: 'p' } }).config;
    const seen: { url: string; auth?: string }[] = [];
    const hops: Record<string, string> = { 'https://staging.example.com/robots.txt': 'https://cdn.example.net/robots.txt', 'https://cdn.example.net/robots.txt': 'http://staging.example.com/robots.txt' };
    const fetcher = (async (o: { url: string; headers?: Record<string, string> }) => {
      seen.push({ url: o.url, auth: o.headers?.Authorization });
      const next = hops[o.url];
      return { status: next ? 301 : 200, headers: next ? { location: next } : {}, body: 'User-agent: *', finalUrl: o.url };
    }) as never;
    const { finalUrl } = await followHops('https://staging.example.com/robots.txt', config, 'GET', fetcher, 5000, 1024);
    expect(finalUrl).toBe('http://staging.example.com/robots.txt');
    expect(seen.map((x) => !!x.auth)).toEqual([true, false, false]);
  });

  it('sends credentials only to the configured host over HTTPS, and only when authorised', () => {
    const config = parseFetchConfig({ userAgent: 'googlebot-smartphone', authorised: true, auth: { kind: 'basic', host: 'staging.example', user: 'u', password: 'p' } }).config;
    expect(headersFor('https://staging.example/a', config).Authorization).toBe(`Basic ${Buffer.from('u:p').toString('base64')}`);
    expect(headersFor('https://other.example/a', config).Authorization).toBeUndefined();
    expect(headersFor('http://staging.example/a', config).Authorization).toBeUndefined();
    expect(headersFor('https://staging.example/a', { ...config, authorised: false }).Authorization).toBeUndefined();
    expect(headersFor('https://staging.example/a', config)['User-Agent']).toMatch(/Googlebot/);
    expect(parseFetchConfig({ authorised: false, auth: { kind: 'basic', host: 'staging.example', user: 'u' } }).config.auth).toBeUndefined();
    expect(checkAuth({ kind: 'header', host: 'staging.example', name: 'Host', value: 'x' })).toMatch(/cannot be used/);
    expect(checkAuth({ kind: 'cookie', host: 'staging.example', value: 'a=b\r\nX: y' })).toMatch(/line breaks/);
  });
});

describe('crawl: engine and site analysis', () => {
  it('crawls the site, records redirects and robots blocks, and analyses links and duplicates', async () => {
    const sitemap = [`${ORIGIN}/`, `${ORIGIN}/tours/`, `${ORIGIN}/orphan/`];
    const engine = new CrawlEngine(settings(), { post: fakePost(sitemap) });
    await engine.run();
    expect(engine.progress.phase).toBe('done');
    const rec = (p: string) => engine.records.get(`${ORIGIN}${p}`);
    expect(rec('/old-tour/')!.status).toBe(301);
    expect(rec('/old-tour/')!.finalUrl).toBe(`${ORIGIN}/tours/kazbegi/`);
    expect(rec('/missing/')!.status).toBe(404);
    // Tracking parameters are stripped, so /tours/?utm_source=x is /tours/.
    expect(rec('/tours/?utm_source=x')).toBeUndefined();
    // Spider mode follows links; sitemap URLs no link led to are fetched at the end to verify them, without following their links.
    expect(rec('/orphan/')!.status).toBe(200);
    expect(engine.verifyOnly.has(`${ORIGIN}/orphan/`)).toBe(true);
    expect(engine.state).toBe('complete');
    expect(engine.counts).toMatchObject({ failed: 0, skipped: 0, pending: 0 });

    const a = analyseSite([...engine.records.values()], { complete: engine.complete, startUrl: `${ORIGIN}/`, key: (u) => engine.key(u), isInternal: engine.scope.isInternal, sitemapKeys: engine.sitemapKeys });
    const row = (p: string) => a.rows.find((r) => r.url === `${ORIGIN}${p}`)!;
    expect(row('/').depth).toBe(0);
    expect(row('/tours/').depth).toBe(1);
    expect(row('/tours/kazbegi/').depth).toBe(2);
    expect(row('/blog/post/').depth).toBe(2);
    expect(row('/tours/kazbegi/').uniqueInlinks).toBe(1); // only /tours/; the redirect source is not a page
    expect(row('/tours/kazbegi/').inlinks).toBe(2);
    expect(row('/tours/kazbegi/').nofollowInlinks).toBe(1);
    expect(row('/tours/kazbegi/').anchors.map((x) => x.text)).toContain('Kazbegi day tour');
    expect(row('/tours/canon/').canonicalised).toBe(true);
    expect(row('/tours/canon/').indexable).toBe(false);
    expect(row('/').linkScore).toBeGreaterThan(row('/blog/post/').linkScore);
    expect(Math.max(...a.rows.map((r) => r.linkScore))).toBe(100);
    expect(a.internal.orphans).toContain(`${ORIGIN}/orphan/`);
    expect(a.internal.toRedirects.map((p) => p.to)).toContain(`${ORIGIN}/old-tour/`);
    expect(a.internal.toBroken.map((p) => p.to)).toContain(`${ORIGIN}/missing/`);
    expect(a.internal.toCanonicalised.map((p) => p.to)).toContain(`${ORIGIN}/tours/canon/`);
    expect(a.internal.nofollowInternal).toHaveLength(1);
    expect(a.internal.genericAnchors.map((p) => p.anchor)).toEqual(expect.arrayContaining(['click here', 'Read more']));

    expect(a.duplicates.titles[0].urls).toHaveLength(2);
    const dup = dupOf([...engine.records.values()]);
    expect(pairsAt(dup, 0.85)[0].kind).toBe('near');
    expect([pairsAt(dup, 0.85)[0].a, pairsAt(dup, 0.85)[0].b].sort()).toEqual([`${ORIGIN}/tours/kazbegi-2/`, `${ORIGIN}/tours/kazbegi/`]);
    expect(dup.shared.find((x) => x.text.includes('booking terms apply'))!.urls.length).toBeGreaterThanOrEqual(2);
    expect(a.duplicates.paramVariants.map((v) => v.path)).toContain(`${ORIGIN}/tours/`);
    expect(a.duplicates.cannibalisation.some((c) => c.urls.includes(`${ORIGIN}/tours/kazbegi/`))).toBe(true);
  });

  it('sitemap mode crawls the listed URLs, finds orphans and respects robots.txt', async () => {
    const sitemap = [`${ORIGIN}/`, `${ORIGIN}/orphan/`, `${ORIGIN}/private/`];
    const engine = new CrawlEngine(settings({ mode: 'sitemap' }), { post: fakePost(sitemap) });
    await engine.run();
    expect(engine.records.size).toBe(3);
    expect(engine.records.get(`${ORIGIN}/private/`)!.blockedByRobots).toBe(true);
    const a = analyseSite([...engine.records.values()], { complete: engine.complete, startUrl: `${ORIGIN}/`, key: (u) => engine.key(u), isInternal: engine.scope.isInternal, sitemapKeys: engine.sitemapKeys });
    expect(a.rows.find((r) => r.url === `${ORIGIN}/orphan/`)!.orphan).toBe(true);
    expect(a.rows.find((r) => r.url === `${ORIGIN}/private/`)!.reason).toBe('Blocked by robots.txt');
  });

  it('honours max URLs and depth', async () => {
    const engine = new CrawlEngine(settings({ maxDepth: 1 }), { post: fakePost([]) });
    await engine.run();
    expect([...engine.records.values()].every((r) => r.foundDepth <= 1)).toBe(true);
    const small = new CrawlEngine(settings({ maxUrls: 3 }), { post: fakePost([]) });
    await small.run();
    expect(small.records.size).toBeLessThanOrEqual(4); // a redirect target may add one
  });

  it('does not confirm orphans when the depth limit left pages out', async () => {
    const sitemap = [`${ORIGIN}/`, `${ORIGIN}/tours/kazbegi/`];
    const engine = new CrawlEngine(settings({ maxDepth: 0 }), { post: fakePost(sitemap) });
    await engine.run();
    expect(engine.complete).toBe(false);
    const a = analyseSite([...engine.records.values()], { complete: engine.complete, startUrl: `${ORIGIN}/`, key: (u) => engine.key(u), isInternal: engine.scope.isInternal, sitemapKeys: engine.sitemapKeys });
    expect(a.internal.orphans).not.toContain(`${ORIGIN}/tours/kazbegi/`);
    expect(a.internal.notReached).toContain(`${ORIGIN}/tours/kazbegi/`);
  });

  it('link score ranks well-linked pages higher', () => {
    const edges = new Map([['a', ['b', 'c']], ['b', ['c']], ['c', ['a']], ['d', ['c']]]);
    const s = linkScores(['a', 'b', 'c', 'd'], edges);
    expect(s.get('c')).toBe(100);
    expect(s.get('d')).toBe(1);
  });
});

describe('crawl: findings', () => {
  it('turns the analysis into prioritised findings', async () => {
    const sitemap = [`${ORIGIN}/`, `${ORIGIN}/tours/`, `${ORIGIN}/orphan/`];
    const engine = new CrawlEngine(settings(), { post: fakePost(sitemap) });
    await engine.run();
    const records = [...engine.records.values()];
    const a = analyseSite(records, { complete: engine.complete, startUrl: `${ORIGIN}/`, key: (u) => engine.key(u), isInternal: engine.scope.isInternal, sitemapKeys: engine.sitemapKeys });
    const f = buildFindings(records, a, [...engine.resources.values()], { mode: 'spider', dup: { result: dupOf(records), threshold: 0.85 } });
    // Every count matches its table, or the finding says what one row is.
    for (const x of f) if (x.count !== x.rows.length) expect(x.rowUnit, `${x.id}: count ${x.count}, rows ${x.rows.length}`).toBeTruthy();
    const ids = f.map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining(['broken-links', 'links-to-redirects', 'links-to-canonicalised', 'orphans', 'duplicate-titles', 'near-duplicates', 'cannibalisation', 'generic-anchors']));
    const order = ['critical', 'high', 'medium', 'low', 'advice'];
    expect(f.map((x) => order.indexOf(x.severity))).toEqual([...f.map((x) => order.indexOf(x.severity))].sort((x, y) => x - y));
    const broken = f.find((x) => x.id === 'broken-links')!;
    expect(broken.severity).toBe('high');
    expect(broken.title).toBe('1 internal link points to broken pages');
    expect(broken.rows[0]).toEqual(expect.arrayContaining([`${ORIGIN}/missing/`]));
    // Cannibalisation is a hypothesis, never a problem to fix.
    expect(f.find((x) => x.id === 'cannibalisation')!.severity).toBe('advice');
  });

  it('does not call sitemap URLs orphans when the crawl stopped at its limit', async () => {
    const sitemap = [`${ORIGIN}/`, `${ORIGIN}/orphan/`, `${ORIGIN}/contact/`];
    const engine = new CrawlEngine(settings({ maxUrls: 2 }), { post: fakePost(sitemap) });
    await engine.run();
    expect(engine.complete).toBe(false);
    const records = [...engine.records.values()];
    const a = analyseSite(records, { complete: engine.complete, startUrl: `${ORIGIN}/`, key: (u) => engine.key(u), isInternal: engine.scope.isInternal, sitemapKeys: engine.sitemapKeys });
    expect(a.internal.orphans).not.toContain(`${ORIGIN}/orphan/`);
    expect(a.internal.notReached).toContain(`${ORIGIN}/orphan/`);
    expect(buildFindings(records, a, [], { mode: 'spider' }).map((x) => x.id)).toContain('not-reached');
  });

  it('does not call crawled but unlinked sitemap URLs orphans after an incomplete crawl', async () => {
    const sitemap = [`${ORIGIN}/`, `${ORIGIN}/orphan/`];
    const engine = new CrawlEngine(settings({ maxDepth: 0 }), { post: fakePost(sitemap) });
    await engine.run();
    const records = [...engine.records.values()];
    // Fetched, but the crawl stopped before reaching pages that might link to it.
    records.push({ ...records[0], key: `${ORIGIN}/orphan/`, url: `${ORIGIN}/orphan/`, finalUrl: `${ORIGIN}/orphan/`, links: [], foundDepth: 0, foundFrom: null, inSitemap: true });
    const opts = { startUrl: `${ORIGIN}/`, key: (u: string) => engine.key(u), isInternal: engine.scope.isInternal, sitemapKeys: engine.sitemapKeys };
    const partial = analyseSite(records, { ...opts, complete: false });
    expect(partial.internal.orphans).not.toContain(`${ORIGIN}/orphan/`);
    expect(partial.internal.notReached).toContain(`${ORIGIN}/orphan/`);
    expect(partial.internal.orphanCandidates.map((c) => c.url)).not.toContain(`${ORIGIN}/orphan/`);
    expect(analyseSite(records, { ...opts, complete: true }).internal.orphans).toContain(`${ORIGIN}/orphan/`);
  });
});

describe('crawl: pages that answered but could not be read', () => {
  it('are not counted as indexable and are reported', async () => {
    const post = fakePost([]);
    const broken = async (path: string, body: unknown) => {
      const res = await post(path, body);
      if (path !== '/api/crawl/pages') return res;
      const data = await res.json() as { pages: CrawledPage[]; resources: unknown[] };
      // Simulates a render that got the response but lost the page while reading it.
      for (const p of data.pages) if (p.url.endsWith('/contact/')) Object.assign(p, { error: 'Execution context was destroyed', links: [], wordCount: 0 });
      return new Response(JSON.stringify(data), { status: 200 });
    };
    const engine = new CrawlEngine(settings(), { post: broken });
    await engine.run();
    const records = [...engine.records.values()];
    const a = analyseSite(records, { complete: engine.complete, startUrl: `${ORIGIN}/`, key: (u) => engine.key(u), isInternal: engine.scope.isInternal, sitemapKeys: engine.sitemapKeys });
    const row = a.rows.find((r) => r.url === `${ORIGIN}/contact/`)!;
    expect(row.indexable).toBe(false);
    expect(row.reason).toBe('Could not be read');
    expect(row.statusLabel).toMatch(/^200, not read/);
    expect(buildFindings(records, a, [], { mode: 'spider' }).find((f) => f.id === 'not-read')!.rows[0][0]).toBe(`${ORIGIN}/contact/`);
  });
});

describe('crawl: custom extraction', () => {
  const html = `<html><head><meta name="author" content="Nino Beridze"><meta property="article:published_time" content="2026-05-01"></head><body>
    <h2>Day 1</h2><h2>Day 2</h2>
    <div class="elementor-widget" data-widget_type="heading.default"></div><div data-widget_type="button.default"></div>
    <p>A private 7 days tour with 6 nights in Svaneti.</p><a class="btn" href="/book">Book now</a></body></html>`;
  const doc = new JSDOM(html).window.document;
  const rule = (r: Partial<ExtractionRule>): ExtractionRule => ({ id: r.name || 'r', name: 'r', type: 'css', expr: '', output: 'text', all: false, ...r });

  it('runs CSS, XPath and regex rules', () => {
    const preset = (name: string) => ({ ...RULE_PRESETS.find((p) => p.name === name)!, id: name });
    const out = runStaticRules([preset('Author name'), preset('Elementor widgets'), preset('Tour duration'), preset('H2 headings'), preset('Call to action')], html, doc);
    expect(out['Author name']).toEqual(['Nino Beridze']);
    expect(out['Elementor widgets']).toEqual(['heading.default', 'button.default']);
    expect(out['Tour duration']).toEqual(['7 days']);
    expect(out['H2 headings']).toEqual(['Day 1', 'Day 2']);
    expect(out['Call to action']).toEqual(['Book now']);
    expect(runStaticRules([rule({ name: 'n', type: 'regex', expr: '(\\d+) nights', all: true })], html, doc).n).toEqual(['6']);
  });

  it('validates rules before they run', () => {
    expect(validateRule(rule({ name: 'x', type: 'regex', expr: '(' }), doc)).toBeTruthy();
    expect(validateRule(rule({ name: 'x', type: 'css', expr: 'div[' }), doc)).toBeTruthy();
    expect(validateRule(rule({ name: 'x', type: 'css', expr: 'div', output: 'attr' }), doc)).toMatch(/attribute/);
    expect(validateRule(rule({ name: 'x', type: 'js', expr: 'return await Promise.resolve(1)' }), doc)).toBeNull();
    expect(validateRule(rule({ name: 'x', type: 'js', expr: 'return (' }), doc)).toBeTruthy();
  });
});

describe('crawl: soft 404s, conflicting directives and the link graph', () => {
  const body = words(150, 'tbilisi');
  const page = (title: string, inner: string, head = '') => shell(title, inner, head);
  const site: typeof SITE = {
    '/': { status: 200, html: page('Home', `<h1>Home</h1><p>${body}</p><a href="/tours/a/">Tusheti horse riding</a> <a href="/tours/b/">Tusheti horse riding</a> <a href="/gone/">Old offer</a> <a href="/conflict/">Conflict</a> <a href="/canon-redirect/">Canon redirect</a> <a href="/two-canon/">Two canonicals</a> <a href="/refresh/">Refresh</a> <a href="/nofollow-only/" rel="nofollow">NF</a> <a href="/blog/page/2/">Page 2</a> <a href="/generic/">read more</a>`) },
    '/tours/': { status: 200, html: page('Tours', `<h1>Tours</h1><p>${words(150, 'tours')}</p>`) },
    '/tours/a/': { status: 200, html: page('Tour A', `<h1>Tour A</h1><p>${words(150, 'a')}</p>`) },
    '/tours/b/': { status: 200, html: page('Tour B', `<h1>Tour B</h1><p>${words(150, 'b')}</p>`) },
    '/gone/': { status: 301, location: '/' },
    '/soft/': { status: 200, html: page('Page not found – Tours', '<h1>Oops</h1><p>Sorry.</p>') },
    '/conflict/': { status: 200, html: page('Conflict', `<h1>Conflict</h1><p>${words(150, 'c')}</p>`, '<meta name="robots" content="noindex"><link rel="canonical" href="/tours/">'), headers: { 'x-robots-tag': 'index, follow' } },
    '/canon-redirect/': { status: 200, html: page('Canon redirect', `<h1>CR</h1><p>${words(150, 'd')}</p>`, '<link rel="canonical" href="/gone/">') },
    '/two-canon/': { status: 200, html: page('Two', `<h1>Two</h1><p>${words(150, 'e')}</p>`, '<link rel="canonical" href="/two-canon/">'), headers: { link: '</tours/>; rel="canonical"' } },
    '/refresh/': { status: 200, html: page('Refresh', `<h1>Refresh</h1><p>${words(150, 'f')}</p>`, '<meta http-equiv="refresh" content="0; url=/tours/">') },
    '/nofollow-only/': { status: 200, html: page('NF', `<h1>NF</h1><p>${words(150, 'g')}</p>`) },
    '/blog/page/2/': { status: 200, html: page('Blog page 2', `<h1>Blog 2</h1><p>${words(150, 'h')}</p><a href="/deep-post/">Deep post</a> <a href="/soft/">Soft</a>`, '<link rel="canonical" href="/blog/">') },
    '/blog/': { status: 200, html: page('Blog', `<h1>Blog</h1><p>${words(150, 'i')}</p>`) },
    '/deep-post/': { status: 200, html: page('Deep post', `<h1>Deep</h1><p>${words(150, 'j')}</p>`) },
    '/generic/': { status: 200, html: page('Generic', `<h1>Generic</h1><p>${words(150, 'k')}</p>`) },
  };
  const fetcher = async (o: { url: string; method?: string }): Promise<RequestResult> => {
    const u = new URL(o.url);
    const e = site[u.pathname] ?? { status: 200, html: page('Page not found', '<h1>Page not found</h1>') };
    const headers: Record<string, string> = { 'content-type': 'text/html; charset=utf-8', ...(e.headers ?? {}) };
    if (e.location) headers.location = e.location;
    return { status: e.status, headers, body: o.method === 'HEAD' ? undefined : e.html ?? '', finalUrl: o.url };
  };
  const post = async (path: string, b: unknown): Promise<Response> => {
    const req = b as { urls?: string[] };
    if (path === '/api/crawl/start') {
      return new Response(JSON.stringify({ start: `${ORIGIN}/`, robots: { state: 'missing', content: null, token: '*', sitemaps: [] }, sitemap: { urls: [`${ORIGIN}/conflict/`], files: [], truncated: false, errors: [] } }), { status: 200 });
    }
    if (path === '/api/crawl/probe') {
      // This site answers 200 for missing pages.
      const bases = (b as { bases: string[] }).bases;
      const probes = await Promise.all(bases.map(async (base) => toProbe(await crawlPage(`${ORIGIN}${probePath(base, 'abc123')}`, { userAgent: 'chrome-mobile', render: 'html' }, fetcher as never), base)));
      return new Response(JSON.stringify({ probes }), { status: 200 });
    }
    const pages: CrawledPage[] = [];
    for (const u of req.urls ?? []) pages.push(await crawlPage(u, { userAgent: 'chrome-mobile', render: 'html' }, fetcher as never));
    return new Response(JSON.stringify({ pages, resources: [] }), { status: 200 });
  };

  it('finds soft 404s, redirects to home, conflicting directives, weak links and shared anchors', async () => {
    const engine = new CrawlEngine(settings({ followNofollow: true }), { post });
    await engine.run();
    const records = [...engine.records.values()];
    const a = analyseSite(records, { probes: engine.probes, probeState: engine.probeState, complete: engine.complete, startUrl: `${ORIGIN}/`, key: (u) => engine.key(u), isInternal: engine.scope.isInternal, sitemapKeys: engine.sitemapKeys });
    const ix = a.indexability;
    expect(ix.missingPages.verdict).toBe('soft-404');
    expect(ix.missingPages.probes.map((p) => p.base)).toEqual(expect.arrayContaining(['/', '/tours/', '/blog/']));
    expect(ix.missingPages.probes.length).toBeLessThanOrEqual(5);
    expect(ix.soft404.map((x) => x.url)).toContain(`${ORIGIN}/soft/`);
    expect(ix.toHome.map((x) => x.url)).toEqual([`${ORIGIN}/gone/`]);
    const conflicts = (p: string) => ix.conflicts.filter((c) => c.url === `${ORIGIN}${p}`).map((c) => c.detail).join(' | ');
    expect(conflicts('/conflict/')).toMatch(/X-Robots-Tag header disagree/);
    expect(conflicts('/conflict/')).toMatch(/noindex together with a canonical/);
    expect(conflicts('/conflict/')).toMatch(/In the sitemap but noindex/);
    expect(conflicts('/canon-redirect/')).toMatch(/Canonical points to a redirect/);
    expect(conflicts('/two-canon/')).toMatch(/2 different canonical URLs/);
    expect(conflicts('/refresh/')).toMatch(/Meta refresh redirect/);
    expect(conflicts('/blog/page/2/')).toMatch(/Paginated page/);
    const why = (p: string) => a.internal.orphanCandidates.find((c) => c.url === `${ORIGIN}${p}`)?.why;
    expect(why('/nofollow-only/')).toMatch(/nofollow/);
    expect(why('/deep-post/')).toMatch(/not indexable/); // only linked from the canonicalised page 2
    expect(a.anchors.shared.find((s) => s.text === 'Tusheti horse riding')!.targets).toHaveLength(2);
    expect(a.anchors.onlyGeneric).toContain(`${ORIGIN}/generic/`);
    expect(a.graph.sections.map((x) => x.section)).toEqual(expect.arrayContaining(['/tours/', 'Top-level pages']));
    expect(a.graph.matrix.some((m) => m.from === '/' && m.to === '/tours/')).toBe(true);

    const f = buildFindings(records, a, [], { mode: 'spider' });
    const ids = f.map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining(['soft-404-site', 'soft-404', 'redirect-to-home', 'robots-conflicts', 'canonical-conflicts', 'meta-refresh', 'orphan-candidates', 'only-generic-anchors', 'shared-anchors']));
    expect(f.find((x) => x.id === 'soft-404-site')!.severity).toBe('critical');

    const xml = toGraphML(records, a.rows, (u) => engine.key(u), engine.scope.isInternal);
    expect(xml).toMatch(/^<\?xml/);
    expect((xml.match(/<node /g) ?? []).length).toBe(a.rows.length);
    expect(xml).toContain('<data key="anchor">Tusheti horse riding</data>');
    expect(xml).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
    const { DOMParser } = await import('linkedom');
    expect(new DOMParser().parseFromString(xml, 'text/xml').querySelectorAll('edge').length).toBeGreaterThan(5);
  });
});
