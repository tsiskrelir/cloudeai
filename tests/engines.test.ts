import { describe, it, expect } from 'vitest';
import { extractPage } from '../lib/crawl/extract';
import { engineVerdict } from '../lib/crawl/engineStatus';
import { parseRobotsTxt } from '../lib/checks/robots';
import { engineFor, robotsTokenFor, userAgentFor } from '../lib/crawl/fetchPage';
import { parseFetchConfig } from '../lib/crawl/config';

const URL_ = 'https://site.example/page/';
const html = (meta = '') => `<!doctype html><html><head><title>Page</title>${meta}</head><body><main><h1>Page</h1><p>${'word '.repeat(200)}</p></main></body></html>`;
const extract = (meta: string, headers: Record<string, string> = {}, engine?: 'google' | 'bing') => extractPage({ url: URL_, finalUrl: URL_, status: 200, html: html(meta), headers, engine });
const rec = (meta: string, headers: Record<string, string> = {}) => {
  const p = extract(meta, headers);
  return { ...p, url: URL_, key: URL_, status: 200, isHtml: true, redirects: [], ms: 100 };
};
const none = { redirectTo: null, canonical: null, canonicalised: false, soft404: null };
const ctx = (robots = '') => ({ robotsByHost: new Map([['site.example', robots ? parseRobotsTxt(robots) : null]]), rendered: false });

describe('robots directives per search engine', () => {
  it('reads a bingbot-only noindex meta tag for Bing, not for Google', () => {
    const p = extract('<meta name="bingbot" content="noindex">');
    expect(p.directives!.engines!.bing.noindex).toBe(true);
    expect(p.directives!.engines!.google.noindex).toBe(false);
    expect(p.noindex).toBe(false); // the crawl reads as Google by default
    const r = rec('<meta name="bingbot" content="noindex">');
    expect(engineVerdict(r, 'bing', ctx(), none).status).toBe('non-indexable');
    expect(engineVerdict(r, 'bing', ctx(), none).reason).toMatch(/meta bingbot: noindex/);
    expect(engineVerdict(r, 'google', ctx(), none).status).toBe('indexable');
  });
  it('reads msnbot meta and prefixed X-Robots-Tag values', () => {
    expect(extract('<meta name="msnbot" content="noindex, nofollow">').directives!.engines!.bing).toMatchObject({ noindex: true, nofollow: true });
    const h = extract('', { 'x-robots-tag': 'bingbot: noindex, googlebot: nofollow' });
    expect(h.directives!.engines!.bing).toMatchObject({ noindex: true, nofollow: false });
    expect(h.directives!.engines!.google).toMatchObject({ noindex: false, nofollow: true });
    expect(h.directives!.headerRobotsAll).toEqual(['bingbot: noindex', 'googlebot: nofollow']);
  });
  it('applies generic robots and unprefixed X-Robots-Tag to both engines, and keeps unavailable_after as a value', () => {
    const p = extract('<meta name="robots" content="noindex">');
    expect(p.directives!.engines!.google.noindex && p.directives!.engines!.bing.noindex).toBe(true);
    const h = extract('', { 'x-robots-tag': 'unavailable_after: 2030-01-01, noindex' });
    expect(h.directives!.engines!.bing.noindex).toBe(true);
    expect(h.directives!.engines!.google.sources.join(' ')).toMatch(/unavailable_after/);
  });
  it('uses Bing directives for noindex when crawling as Bingbot', () => {
    expect(extract('<meta name="bingbot" content="noindex">', {}, 'bing').noindex).toBe(true);
    expect(extract('<meta name="googlebot" content="noindex">', {}, 'bing').noindex).toBe(false);
  });
});

describe('technical status per engine', () => {
  it('blocks one engine by its robots.txt group only', () => {
    const r = rec('');
    const c = ctx('User-agent: bingbot\nDisallow: /page/\n\nUser-agent: *\nAllow: /');
    expect(engineVerdict(r, 'bing', c, none)).toMatchObject({ status: 'crawl-blocked' });
    expect(engineVerdict(r, 'google', c, none).status).toBe('indexable');
    expect(engineVerdict(r, 'google', c, none).reason).toMatch(/not proof that it is indexed/);
  });
  it('separates canonicalised, soft 404, inconclusive and not tested', () => {
    const r = rec('');
    expect(engineVerdict(r, 'google', ctx(), { ...none, canonicalised: true, canonical: 'https://site.example/other/' }).status).toBe('canonicalised');
    expect(engineVerdict(r, 'google', ctx(), { ...none, soft404: 'Probable soft 404' }).status).toBe('soft-404');
    expect(engineVerdict({ ...r, status: 503 }, 'google', ctx(), none).status).toBe('inconclusive');
    expect(engineVerdict({ ...r, status: 500 }, 'bing', ctx(), none).status).toBe('inconclusive');
    expect(engineVerdict({ ...r, status: 404 }, 'bing', ctx(), none).status).toBe('non-indexable');
    expect(engineVerdict({ ...r, ms: 0 }, 'google', ctx(), none).status).toBe('not-tested');
    expect(engineVerdict({ ...r, renderIncomplete: true, renderNotes: ['timeout'] }, 'google', { ...ctx(), rendered: true }, none).status).toBe('inconclusive');
  });
});

describe('Bingbot user agent', () => {
  it('is a preset with the bingbot robots token', () => {
    const { config } = parseFetchConfig({ userAgent: 'bingbot-desktop' });
    expect(config.userAgent).toBe('bingbot-desktop');
    expect(userAgentFor(config)).toMatch(/bingbot\/2\.0/);
    expect(robotsTokenFor(config)).toBe('bingbot');
    expect(engineFor(config)).toBe('bing');
    expect(engineFor({ userAgent: 'googlebot-smartphone' })).toBe('google');
  });
});

describe('single-page audit: Bing', () => {
  it('reports a bingbot-only noindex and a bingbot-only robots.txt block', async () => {
    const { runAudit } = await import('../lib/audit/runAudit');
    const r = await runAudit(html('<meta name="bingbot" content="noindex">'), URL_, { robotsTxt: 'User-agent: bingbot\nDisallow: /page/\n\nUser-agent: *\nAllow: /', robotsTxtState: 'found', headers: {} });
    const ids = r.issues.map((i) => i.id);
    expect(ids).toContain('bing-noindex');
    expect(ids).toContain('robots-blocks-bingbot');
    expect(ids).not.toContain('noindex');
  });
});
