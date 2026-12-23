import { describe, it, expect } from 'vitest';
import { CrawlEngine, DEFAULT_SETTINGS, type CrawlSettings } from '../lib/crawl/engine';
import { crawlPage } from '../lib/crawl/fetchPage';
import type { CrawledPage } from '../lib/crawl/types';
import type { RequestResult } from '../lib/fetch/request';

const A = 'https://a.example';
const B = 'https://blog.a.example';
const page = (title: string, links: string[]) => `<!doctype html><html><head><title>${title}</title></head><body><main><h1>${title}</h1><p>${'text '.repeat(60)}</p>${links.map((l) => `<a href="${l}">${l}</a>`).join(' ')}</main></body></html>`;
const SITE: Record<string, { status: number; html?: string; body?: string }> = {
  [`${A}/`]: { status: 200, html: page('Home', ['/one/', '/two/', `${B}/`, `${B}/private/x/`]) },
  [`${A}/one/`]: { status: 200, html: page('One', ['/one/deep/']) },
  [`${A}/one/deep/`]: { status: 200, html: page('Deep', ['/one/deep/deeper/']) },
  [`${A}/one/deep/deeper/`]: { status: 200, html: page('Deeper', []) },
  [`${A}/two/`]: { status: 200, html: page('Two', []) },
  [`${B}/`]: { status: 200, html: page('Blog', []) },
  [`${B}/private/x/`]: { status: 200, html: page('Private', []) },
};
const ROBOTS: Record<string, string> = { 'a.example': 'User-agent: *\nAllow: /', 'blog.a.example': 'User-agent: *\nDisallow: /private/' };

function makePost(opts: { failing?: Set<string>; failOnce?: Set<string> } = {}) {
  const fetched: string[] = [];
  const starts: string[] = [];
  const fetcher = async (o: { url: string; method?: string }): Promise<RequestResult> => {
    const e = SITE[o.url] ?? { status: 404, html: 'Not found' };
    return { status: e.status, headers: { 'content-type': 'text/html' }, body: o.method === 'HEAD' ? undefined : e.html ?? '', finalUrl: o.url };
  };
  const post = async (path: string, b: unknown): Promise<Response> => {
    if (path === '/api/crawl/start') {
      const u = new URL((b as { url: string }).url);
      starts.push(u.host);
      return new Response(JSON.stringify({ start: u.href, robots: { state: 'found', content: ROBOTS[u.host] ?? null, token: '*', sitemaps: [] }, sitemap: null }), { status: 200 });
    }
    if (path === '/api/crawl/probe') return new Response(JSON.stringify({ probes: [] }), { status: 200 });
    const urls = (b as { urls?: string[] }).urls ?? [];
    for (const u of urls) {
      if (opts.failing?.has(u)) return new Response(JSON.stringify({ error: 'Upstream failed' }), { status: 500 });
      if (opts.failOnce?.has(u)) { opts.failOnce.delete(u); return new Response(JSON.stringify({ error: 'Flaky' }), { status: 500 }); }
    }
    const pages: CrawledPage[] = [];
    for (const u of urls) { fetched.push(u); pages.push(await crawlPage(u, { userAgent: 'chrome-mobile', render: 'html' }, fetcher as never)); }
    return new Response(JSON.stringify({ pages, resources: [] }), { status: 200 });
  };
  return { post, fetched, starts };
}
const settings = (patch: Partial<CrawlSettings> = {}): CrawlSettings => ({ ...DEFAULT_SETTINGS, startUrl: `${A}/`, speed: 'fast', subdomains: 'subdomains', ...patch });

describe('crawl completeness', () => {
  it('reads robots.txt per host and applies the subdomain’s own rules', async () => {
    const p = makePost();
    const e = new CrawlEngine(settings(), { post: p.post });
    await e.run();
    expect(p.starts).toEqual(['a.example', 'blog.a.example']);
    expect(e.records.get(`${B}/private/x/`)!.blockedByRobots).toBe(true);
    expect(p.fetched).not.toContain(`${B}/private/x/`);
    expect(e.records.get(`${B}/`)!.status).toBe(200);
    expect(e.robotsHosts.map((h) => h.host)).toEqual(['a.example', 'blog.a.example']);
    expect(e.state).toBe('complete');
    expect(e.counts).toMatchObject({ blocked: 1, failed: 0, skipped: 0, pending: 0 });
  });
  it('reports a crawl cut by the URL limit as truncated, with every skipped URL and its reason', async () => {
    const e = new CrawlEngine(settings({ maxUrls: 3 }), { post: makePost().post });
    await e.run();
    expect(e.state).toBe('truncated');
    expect(e.complete).toBe(false);
    expect(e.skippedTotal).toBeGreaterThan(0);
    expect([...e.skipped.values()][0].reason).toMatch(/URL limit \(3\)/);
    expect(e.counts.discovered).toBe(e.records.size + e.skippedTotal);
  });
  it('lists URLs left out by the depth limit', async () => {
    const e = new CrawlEngine(settings({ maxDepth: 2 }), { post: makePost().post });
    await e.run();
    expect(e.state).toBe('truncated');
    expect(e.skipped.get(`${A}/one/deep/deeper/`)).toMatchObject({ reason: 'Depth limit (2) reached', from: `${A}/one/deep/` });
  });
  it('retries a failed batch once by itself, and failed URLs on request', async () => {
    const flaky = makePost({ failOnce: new Set([`${A}/two/`]) });
    const e1 = new CrawlEngine(settings(), { post: flaky.post });
    await e1.run();
    expect(e1.records.get(`${A}/two/`)!.status).toBe(200);
    expect(e1.state).toBe('complete');

    const failing = new Set([`${A}/two/`]);
    const p = makePost({ failing });
    const e2 = new CrawlEngine(settings(), { post: p.post });
    await e2.run();
    expect(e2.state).toBe('partially-failed');
    expect(e2.failedKeys()).toContain(`${A}/two/`);
    failing.clear();
    await e2.retryFailed();
    expect(e2.records.get(`${A}/two/`)!.status).toBe(200);
    expect(e2.state).toBe('complete');
  }, 30_000);
  it('saves and restores a crawl without credentials', async () => {
    const s = settings({ fetch: { ...DEFAULT_SETTINGS.fetch, authorised: true, auth: { host: 'a.example', kind: 'basic', user: 'u', password: 'secret-pass' } } });
    const e = new CrawlEngine(s, { post: makePost().post });
    await e.run();
    const snap = JSON.parse(JSON.stringify(e.snapshot()));
    expect(JSON.stringify(snap)).not.toContain('secret-pass');
    expect(snap.hadCredentials).toBe(true);
    const r = CrawlEngine.restore(snap);
    expect(r.records.size).toBe(e.records.size);
    expect(r.state).toBe(e.state);
    expect(r.robotsByHost.get('blog.a.example')).toBeTruthy();
    expect(r.settings.fetch.auth).toBeUndefined();
  });
});

import { JSDOM } from 'jsdom';
import { contentPassages } from '../lib/crawl/extract';
import { PASSAGE_WORDS } from '../lib/crawl/hash';
describe('review fixes', () => {
  it('keeps the first words of a passage longer than the budget', () => {
    const words = Array.from({ length: PASSAGE_WORDS + 500 }, (_, i) => `w${i}`).join(' ');
    const doc = new JSDOM(`<main><p>${words}</p></main>`).window.document;
    const r = contentPassages(doc.querySelector('main')!);
    expect(r.truncated).toBe(true);
    expect(r.passages).toHaveLength(1);
    expect(r.passages[0].t.split(' ')).toHaveLength(PASSAGE_WORDS);
  });
  it('saves file checks in flight back into the queue', async () => {
    let release: () => void = () => {};
    let snapDuring: ReturnType<CrawlEngine['snapshot']> | null = null;
    const base = makePost().post;
    const SITE_IMG = page('Home', ['/one/']).replace('</main>', '<img src="/a.png"><img src="/b.png"></main>');
    let e!: CrawlEngine;
    const post = async (path: string, b: unknown): Promise<Response> => {
      if (path === '/api/crawl/pages' && (b as { resources?: string[] }).resources) {
        snapDuring = e.snapshot();
        await new Promise<void>((r) => { release = r; setTimeout(r, 50); });
        return new Response(JSON.stringify({ resources: (b as { resources: string[] }).resources.map((url) => ({ url, status: 200 })) }), { status: 200 });
      }
      if (path === '/api/crawl/pages') {
        const res = await base(path, b);
        const data = await res.json() as { pages: CrawledPage[] };
        for (const p of data.pages) if (p.url === `${A}/`) Object.assign(p, (await crawlPage(`${A}/`, { userAgent: 'chrome-mobile', render: 'html' }, (async () => ({ status: 200, headers: { 'content-type': 'text/html' }, body: SITE_IMG, finalUrl: `${A}/` })) as never)));
        return new Response(JSON.stringify(data), { status: 200 });
      }
      return base(path, b);
    };
    e = new CrawlEngine(settings({ subdomains: 'same-host', resources: { ...DEFAULT_SETTINGS.resources, image: true } }), { post });
    await e.run();
    release();
    expect(snapDuring).not.toBeNull();
    expect(snapDuring!.resourceQueue).toEqual(expect.arrayContaining([`${A}/a.png`, `${A}/b.png`]));
  });
  it('applies credentials entered again to a restored crawl', async () => {
    const e = new CrawlEngine(settings(), { post: makePost().post });
    await e.run();
    const r = CrawlEngine.restore(JSON.parse(JSON.stringify(e.snapshot())));
    expect(r.settings.fetch.auth).toBeUndefined();
    r.setCredentials({ authorised: true, auth: { host: 'a.example', kind: 'basic', user: 'u', password: 'p' } });
    expect(r.settings.fetch.auth?.host).toBe('a.example');
    expect(r.settings.fetch.authorised).toBe(true);
    r.setCredentials({ authorised: false, auth: { host: 'a.example', kind: 'basic' } });
    expect(r.settings.fetch.auth).toBeUndefined();
  });
});
