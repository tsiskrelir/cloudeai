import { describe, it, expect } from 'vitest';
import { classifyProbe, siteProbeClass, assessSoft404, errorTitle, probeBases, probePath, toProbe, type MissingProbe } from '../lib/crawl/soft404';
import { CrawlEngine, DEFAULT_SETTINGS, type CrawlSettings } from '../lib/crawl/engine';
import { analyseSite } from '../lib/crawl/analyze';
import { crawlPage } from '../lib/crawl/fetchPage';
import { buildFindings } from '../lib/crawl/findings';
import { parseRobotsTxt, isAllowed } from '../lib/checks/robots';
import type { CrawledPage } from '../lib/crawl/types';
import type { RequestResult } from '../lib/fetch/request';

const ORIGIN = 'https://site.example';
const key = (u: string) => { try { const x = new URL(u); return x.origin + x.pathname; } catch { return null; } };
const probe = (patch: Partial<MissingProbe>): MissingProbe => ({ url: `${ORIGIN}/x-seo-audit-missing-page-check/`, base: '/', status: 404, finalUrl: `${ORIGIN}/x-seo-audit-missing-page-check/`, redirects: 0, title: null, wordCount: 0, contentHash: null, minhash: null, ...patch });
const words = (n: number, seed: string) => Array.from({ length: n }, (_, i) => `${seed}${i % 41} term${(i * 7) % 59}`).join(' ');

describe('missing-page probe classes', () => {
  it('treats only 404/410 (and plain 4xx) as correct', () => {
    expect(classifyProbe(probe({ status: 404 }), `${ORIGIN}/`, key).cls).toBe('correct');
    expect(classifyProbe(probe({ status: 410 }), `${ORIGIN}/`, key).cls).toBe('correct');
    expect(classifyProbe(probe({ status: 400 }), `${ORIGIN}/`, key).cls).toBe('correct');
  });
  it('never passes HTTP 500, 503, 403, 401 or 429', () => {
    for (const status of [500, 502, 503, 403, 401, 429]) {
      const v = classifyProbe(probe({ status }), `${ORIGIN}/`, key);
      expect(v.cls, String(status)).toBe('inconclusive');
    }
    expect(classifyProbe(probe({ status: 500 }), `${ORIGIN}/`, key).detail).toMatch(/server error/);
    expect(classifyProbe(probe({ status: 403 }), `${ORIGIN}/`, key).detail).toMatch(/access is restricted/);
    expect(classifyProbe(probe({ status: 0, error: 'Timed out' }), `${ORIGIN}/`, key).cls).toBe('inconclusive');
  });
  it('separates 200, redirects to the home page and other redirects', () => {
    expect(classifyProbe(probe({ status: 200 }), `${ORIGIN}/`, key).cls).toBe('soft-404');
    expect(classifyProbe(probe({ status: 200, redirects: 1, finalUrl: `${ORIGIN}/` }), `${ORIGIN}/`, key).cls).toBe('redirect-home');
    expect(classifyProbe(probe({ status: 200, redirects: 1, finalUrl: `${ORIGIN}/search/` }), `${ORIGIN}/`, key).cls).toBe('redirect');
  });
  it('gives the site the most serious class, and inconclusive only when nothing was conclusive', () => {
    expect(siteProbeClass([{ cls: 'correct', detail: '' }, { cls: 'soft-404', detail: '' }])).toBe('soft-404');
    expect(siteProbeClass([{ cls: 'inconclusive', detail: '' }, { cls: 'correct', detail: '' }])).toBe('correct');
    expect(siteProbeClass([{ cls: 'inconclusive', detail: '' }])).toBe('inconclusive');
    expect(siteProbeClass([])).toBe('untested');
  });
});

describe('soft 404 page signals', () => {
  it('recognises error titles in all supported languages', () => {
    for (const t of ['404', 'Error 404 - Page not found', 'Page Not Found | Shop', 'Oops! That page can’t be found.', 'Seite nicht gefunden', 'Fehler 404', 'Página no encontrada', 'Página não encontrada', 'Страница не найдена', 'Сторінку не знайдено', 'გვერდი ვერ მოიძებნა']) {
      expect(errorTitle(t), t).not.toBeNull();
    }
    for (const t of ['Kazbegi day tour', 'Not found what you need? Contact us today', 'How we found our office']) expect(errorTitle(t), t).toBeNull();
  });
  it('does not flag educational pages about 404 errors', () => {
    for (const title of ['What is a 404 error and how to fix it', '404 Error: what it means for SEO', 'Fehler 404 beheben: Anleitung', 'Ошибка 404: что это и как исправить', 'შეცდომა 404 - რას ნიშნავს']) {
      const r = assessSoft404({ url: `${ORIGIN}/blog/404/`, title, h1: title, wordCount: 900, contentHash: 'a', minhash: null, text: 'A 404 error means the page could not be found. ' + words(80, 'x') }, [], { medianWords: 600 });
      expect(r, title).toBeNull();
    }
  });
  it('does not flag a page for low word count alone', () => {
    expect(assessSoft404({ url: `${ORIGIN}/contact/`, title: 'Contact', h1: 'Contact', wordCount: 8, contentHash: 'b', minhash: null, text: 'Call us' }, [], { medianWords: 500 })).toBeNull();
  });
  it('flags an error page that answers 200 as probable, with evidence and a fix', () => {
    const r = assessSoft404({ url: `${ORIGIN}/old/`, title: 'Page not found', h1: 'Page not found', wordCount: 12, contentHash: 'c', minhash: null, text: 'Sorry, the page you are looking for does not exist.' }, [], { medianWords: 400 })!;
    expect(r.level).toBe('probable');
    expect(r.signals.map((s) => s.kind)).toEqual(expect.arrayContaining(['error-title', 'body-wording', 'thin']));
    expect(r.confidence).toBeGreaterThan(0.7);
    expect(r.fix).toMatch(/404 or 410/);
  });
  it('flags pages with the same content as the error template, but only a 200 template', () => {
    const tpl = probe({ status: 200, contentHash: 'same' });
    const r = assessSoft404({ url: `${ORIGIN}/x/`, title: 'Shop', h1: null, wordCount: 40, contentHash: 'same', minhash: null }, [tpl], { medianWords: 400 })!;
    expect(r.level).toBe('probable');
    expect(r.templateSimilarity).toBe(1);
  });
});

describe('probe folders', () => {
  const urls = ['/de/touren/a/', '/de/touren/b/', '/de/kontakt/', '/en/tours/a/', '/en/tours/b/', '/en/tours/c/', '/blog/x/', '/blog/y/', '/private/a/', '/private/b/', '/private/c/', '/private/d/'].map((p) => ORIGIN + p);
  it('probes the root, language folders and large sections within the budget', () => {
    const b = probeBases(urls, ORIGIN);
    expect(b[0]).toBe('/');
    expect(b).toEqual(expect.arrayContaining(['/en/', '/de/']));
    expect(b.length).toBeLessThanOrEqual(5);
  });
  it('leaves out folders robots.txt disallows', () => {
    const robots = parseRobotsTxt('User-agent: *\nDisallow: /private/');
    const b = probeBases(urls, ORIGIN, { budget: 10, allowed: (p) => isAllowed(robots, p, '*') });
    expect(b).not.toContain('/private/');
    expect(probePath('/de/', 'abc')).toBe('/de/abc-seo-audit-missing-page-check/');
  });
});

// A crawl of a site whose missing URLs redirect to the home page, and one that answers 500.
function siteWith(missing: 'home' | 500 | 403) {
  const shell = (title: string, body: string) => `<!doctype html><html lang="en"><head><title>${title}</title></head><body><nav><a href="/">Home</a> <a href="/guides/">Guides</a></nav><main>${body}</main></body></html>`;
  const site: Record<string, { status: number; html?: string; location?: string }> = {
    '/': { status: 200, html: shell('Home', `<h1>Welcome</h1><p>${words(200, 'home')}</p><a href="/guides/404-errors/">404 guide</a> <a href="/old-page/">Old</a>`) },
    '/guides/': { status: 200, html: shell('Guides', `<h1>Guides</h1><p>${words(200, 'guides')}</p><a href="/guides/404-errors/">What is a 404 error</a>`) },
    '/guides/404-errors/': { status: 200, html: shell('What is a 404 error? How to fix page not found errors', `<h1>404 errors explained</h1><p>A 404 error means the page could not be found. ${words(400, 'edu')}</p>`) },
    '/old-page/': { status: 301, location: '/' },
  };
  const fetcher = async (o: { url: string; method?: string }): Promise<RequestResult> => {
    const u = new URL(o.url);
    let e = site[u.pathname];
    if (!e) e = missing === 'home' ? { status: 302, location: '/' } : { status: missing, html: '<html><body>Error</body></html>' };
    const headers: Record<string, string> = { 'content-type': 'text/html; charset=utf-8' };
    if (e.location) headers.location = e.location;
    return { status: e.status, headers, body: o.method === 'HEAD' ? undefined : e.html ?? '', finalUrl: o.url };
  };
  const post = async (path: string, b: unknown): Promise<Response> => {
    if (path === '/api/crawl/start') return new Response(JSON.stringify({ start: `${ORIGIN}/`, robots: { state: 'missing', content: null, token: '*', sitemaps: [] }, sitemap: null }), { status: 200 });
    if (path === '/api/crawl/probe') {
      const bases = (b as { bases: string[] }).bases;
      return new Response(JSON.stringify({ probes: await Promise.all(bases.map(async (base) => toProbe(await crawlPage(`${ORIGIN}${probePath(base, 'zz')}`, { userAgent: 'chrome-mobile', render: 'html' }, fetcher as never), base))) }), { status: 200 });
    }
    const pages: CrawledPage[] = [];
    for (const u of (b as { urls?: string[] }).urls ?? []) pages.push(await crawlPage(u, { userAgent: 'chrome-mobile', render: 'html' }, fetcher as never));
    return new Response(JSON.stringify({ pages, resources: [] }), { status: 200 });
  };
  return post;
}
const settings = (): CrawlSettings => ({ ...DEFAULT_SETTINGS, startUrl: `${ORIGIN}/`, speed: 'fast' });

async function crawl(missing: 'home' | 500 | 403) {
  const engine = new CrawlEngine(settings(), { post: siteWith(missing) });
  await engine.run();
  const records = [...engine.records.values()];
  const a = analyseSite(records, { probes: engine.probes, probeState: engine.probeState, complete: engine.complete, startUrl: `${ORIGIN}/`, key: (u) => engine.key(u), isInternal: engine.scope.isInternal, sitemapKeys: engine.sitemapKeys });
  return { a, findings: buildFindings(records, a, [], { mode: 'spider' }) };
}

describe('soft 404s in a crawl', () => {
  it('flags the redirected URL, never the home page, when missing URLs redirect home', async () => {
    const { a, findings } = await crawl('home');
    expect(a.indexability.missingPages.verdict).toBe('redirect-home');
    expect(a.indexability.soft404.map((x) => x.url)).not.toContain(`${ORIGIN}/`);
    expect(a.indexability.soft404.map((x) => x.url)).not.toContain(`${ORIGIN}/guides/404-errors/`);
    expect(a.indexability.toHome.map((x) => x.url)).toEqual([`${ORIGIN}/old-page/`]);
    expect(findings.find((f) => f.id === 'soft-404-site')!.title).toMatch(/redirect to the home page/);
  });
  it('reports a probe that answers 500 or 403 as inconclusive, not as a pass', async () => {
    for (const status of [500, 403] as const) {
      const { a, findings } = await crawl(status);
      expect(a.indexability.missingPages.verdict, String(status)).toBe('inconclusive');
      expect(a.indexability.missingPages.probes.every((p) => p.cls === 'inconclusive')).toBe(true);
      expect(findings.map((f) => f.id)).toContain('soft-404-site-inconclusive');
      expect(a.indexability.soft404).toHaveLength(0);
    }
  });
});
