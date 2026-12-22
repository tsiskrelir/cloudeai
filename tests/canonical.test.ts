// Canonical validation: on-page signals and the fetched canonical target.
import { describe, it, expect } from 'vitest';
import { canonicalFromLinkHeader, canonicalTargetIssues, paginationPage } from '../lib/checks/canonical';
import { checkCanonicalTarget } from '../lib/fetch/canonicalTarget';
import type { Fetcher } from '../lib/fetch/hreflangCluster';
import { parseRobotsTxt } from '../lib/checks/robots';
import { runAudit } from '../lib/audit/runAudit';

const PAGE = 'https://example.org/shoes/';
const page = (head: string, body = '<p>Text</p>') => `<!doctype html><html lang="en"><head><title>Shoes</title>${head}</head><body>${body}</body></html>`;
const canonical = (href: string) => `<link rel="canonical" href="${href}">`;
const ids = async (html: string, url = PAGE, headers?: Record<string, string>) => (await runAudit(html, url, headers ? { headers } : undefined)).issues.map((i) => i.id);

function site(pages: Record<string, { status?: number; body?: string; headers?: Record<string, string> }>): Fetcher {
  return async ({ url }) => {
    const p = pages[url];
    if (!p) return { status: 404, headers: {}, body: '', finalUrl: url };
    return { status: p.status ?? 200, headers: { 'content-type': 'text/html', ...p.headers }, body: p.body ?? '', finalUrl: url };
  };
}

describe('canonical on the page', () => {
  it('accepts a single absolute self-canonical', async () => {
    const r = await runAudit(page(canonical(PAGE)), PAGE);
    expect(r.technical.canonical).toMatchObject({ isSelf: true, count: 1, distinctCount: 1, relative: false, source: 'html' });
    expect(r.issues.filter((i) => i.id.includes('canonical'))).toEqual([]);
  });

  it('reads the HTTP Link header, and flags a conflict with the HTML tag', async () => {
    expect(canonicalFromLinkHeader('<https://example.org/a.pdf>; rel="canonical", <https://example.org/de/>; rel="alternate"; hreflang="de"')).toBe('https://example.org/a.pdf');
    const headerOnly = await runAudit(page(''), PAGE, { headers: { link: `<${PAGE}>; rel="canonical"` } });
    expect(headerOnly.technical.canonical).toMatchObject({ source: 'header', isSelf: true });
    expect(headerOnly.issues.map((i) => i.id)).not.toContain('no-canonical');
    expect(await ids(page(canonical(PAGE)), PAGE, { link: '<https://example.org/other/>; rel="canonical"' })).toContain('multi-canonical');
  });

  it('separates conflicting canonicals from harmless duplicates', async () => {
    expect(await ids(page(canonical(PAGE) + canonical('https://example.org/other/')))).toContain('multi-canonical');
    const dup = await ids(page(canonical(PAGE) + canonical(PAGE)));
    expect(dup).toContain('duplicate-canonical-tags');
    expect(dup).not.toContain('multi-canonical');
  });

  it('finds a canonical pushed out of <head> by an element not allowed there', async () => {
    // The <div> ends <head> early when the HTML is parsed; the canonical lands in <body>.
    const html = `<!doctype html><html><head><title>t</title><div>banner</div>${canonical(PAGE)}</head><body><p>x</p></body></html>`;
    expect(await ids(html)).toContain('canonical-in-body');
  });

  it('flags tracking parameters, fragments, relative URLs, http and host variants', async () => {
    expect(await ids(page(canonical(`${PAGE}?utm_source=x`)))).toContain('canonical-tracking-params');
    expect(await ids(page(canonical(`${PAGE}#top`)))).toContain('canonical-fragment');
    expect(await ids(page(canonical('/shoes/')))).toContain('canonical-relative');
    expect(await ids(page(canonical('http://example.org/shoes/')))).toContain('canonical-http');
    const www = await ids(page(canonical('https://www.example.org/shoes/')));
    expect(www).toContain('canonical-host-variant');
    expect(www).not.toContain('cross-domain-canonical');
    expect(await ids(page(canonical('https://other.com/shoes/')))).toContain('cross-domain-canonical');
  });

  it('flags page 2+ pointing at page 1, and noindex mixed with a canonical elsewhere', async () => {
    expect(paginationPage('https://example.org/blog/page/3/')).toBe(3);
    expect(paginationPage('https://example.org/blog?page=2')).toBe(2);
    expect(paginationPage('https://example.org/blog?page=1')).toBeNull();
    expect(await ids(page(canonical('https://example.org/blog/')), 'https://example.org/blog/page/2/')).toContain('canonical-pagination');
    expect(await ids(page(canonical('https://example.org/blog/page/2/')), 'https://example.org/blog/page/2/')).not.toContain('canonical-pagination');
    expect(await ids(page(canonical('https://example.org/other/') + '<meta name="robots" content="noindex">'))).toContain('canonical-noindex');
  });

  it('says when this URL is a variant of another, and when og:url disagrees', async () => {
    expect(await ids(page(canonical(PAGE)), `${PAGE}?utm_source=mail`)).toContain('canonicalised-elsewhere');
    expect(await ids(page(canonical(PAGE) + '<meta property="og:url" content="https://example.org/other/">'))).toContain('og-url-mismatch');
  });

  it('treats an empty href as invalid, and does not compare pasted HTML with a URL it does not have', async () => {
    expect(await ids(page(canonical('')))).toContain('invalid-canonical');
    const pasted = await runAudit(page(canonical('https://example.org/other/')), 'pasted-html');
    expect(pasted.technical.canonical.isSelf).toBeNull();
    expect(pasted.issues.map((i) => i.id)).not.toContain('canonicalised-elsewhere');
  });
});

describe('canonical target', () => {
  const TARGET = 'https://example.org/shoes/';
  const self = `<html><head>${canonical(TARGET)}</head></html>`;

  it('passes a live, indexable, self-canonical target', async () => {
    const t = await checkCanonicalTarget(TARGET, `${TARGET}?ref=1`, null, site({ [TARGET]: { body: self } }));
    expect(t).toMatchObject({ state: 'ok', status: 200, noindex: false, canonicalIsOther: false });
    expect(canonicalTargetIssues(t)).toEqual({ issues: [], passed: [expect.stringContaining('Canonical target loads')] });
  });

  it('finds redirects, 404s, noindex, chains, non-HTML and robots.txt blocks', async () => {
    const issueIds = async (pages: Parameters<typeof site>[0], robots: string | null = null) =>
      canonicalTargetIssues(await checkCanonicalTarget(TARGET, `${TARGET}?ref=1`, robots ? parseRobotsTxt(robots) : null, site(pages))).issues.map((i) => i.id);
    expect(await issueIds({ [TARGET]: { status: 301, headers: { location: '/shoes-new/' } } })).toEqual(['canonical-redirects']);
    expect(await issueIds({})).toEqual(['canonical-broken']);
    expect(await issueIds({ [TARGET]: { body: `<html><head><meta name="robots" content="noindex">${canonical(TARGET)}</head></html>` } })).toEqual(['canonical-target-noindex']);
    expect(await issueIds({ [TARGET]: { body: `<html><head>${canonical('https://example.org/final/')}</head></html>` } })).toEqual(['canonical-chain']);
    expect(await issueIds({ [TARGET]: { body: '%PDF', headers: { 'content-type': 'application/pdf' } } })).toEqual(['canonical-not-html']);
    expect(await issueIds({ [TARGET]: { body: self } }, 'User-agent: *\nDisallow: /shoes/')).toEqual(['canonical-blocked']);
  });

  it('does not call a bot wall or outage broken', async () => {
    for (const status of [403, 429, 503]) {
      const t = await checkCanonicalTarget(TARGET, PAGE, null, site({ [TARGET]: { status } }));
      expect(t.state).toBe('unverified');
      expect(canonicalTargetIssues(t).issues).toEqual([]);
    }
  });
});
