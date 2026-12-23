import { describe, it, expect } from 'vitest';
import { runAudit } from '../lib/audit/runAudit';
import { detectSiteProfiles, SITE_PROFILES } from '../lib/audit/siteProfile';

const page = (head: string, body = '<h1>Hello</h1><p>Some text.</p>') => `<!doctype html><html lang="en"><head><title>Test page</title>${head}</head><body>${body}</body></html>`;
const ld = (o: object) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;

describe('site profiles', () => {
  it('falls back to general and never uses travel wording by default', async () => {
    const r = await runAudit(page(''), 'https://example.com/');
    expect(r.siteProfile!.profiles.map((p) => p.id)).toEqual(['general']);
    expect(JSON.stringify(r.siteProfile)).not.toMatch(/tour|trip|travel/i);
  });
  it('detects WordPress, shops, publishers, multilingual and travel sites from evidence', () => {
    const ids = (html: string, objects: Record<string, unknown>[] = [], hreflangs: string[] = []) =>
      detectSiteProfiles({ html, objects, international: { hreflangs: hreflangs.map((h) => ({ hreflang: h, href: '' })) } as never }).map((p) => p.id);
    expect(ids('<link href="/wp-content/themes/x/style.css">')).toContain('wordpress');
    expect(ids('', [{ '@type': 'Product', name: 'Boots' }])).toContain('ecommerce');
    expect(ids('', [{ '@type': 'BlogPosting' }])).toContain('publisher');
    expect(ids('', [], ['en', 'de', 'x-default'])).toContain('multilingual');
    expect(ids('', [], ['en-us', 'en-gb'])).not.toContain('multilingual');
    expect(ids('', [{ '@type': 'TouristTrip' }])).toContain('travel');
    expect(ids('', [{ '@type': 'Attorney' }])).toEqual(['professional']);
    expect(ids('', [{ '@type': 'Bakery' }]).length).toBeGreaterThan(0);
    expect(ids('', [{ '@type': 'Restaurant' }])).toContain('local');
  });
  it('honours a chosen profile and phrases everything as suggestions', async () => {
    const r = await runAudit(page(''), 'https://example.com/', { siteProfile: 'local' });
    expect(r.siteProfile!.chosen).toBe('local');
    expect(r.siteProfile!.profiles[0].id).toBe('local');
    const base = await runAudit(page(''), 'https://example.com/');
    expect(r.score).toBe(base.score);
    for (const p of Object.values(SITE_PROFILES)) for (const c of p.considerations) expect(c).not.toMatch(/\b(always|never|must)\b/i);
  });
});

import { JSDOM } from 'jsdom';
import { analyzeCanonical } from '../lib/checks/canonical';
describe('canonical resolution', () => {
  const doc = (head: string, url = 'https://example.com/a/b/page') => new JSDOM(`<!doctype html><html><head>${head}</head><body></body></html>`, { url }).window.document;
  it('resolves a relative canonical against <base href>', () => {
    const c = analyzeCanonical(doc('<base href="https://example.com/shop/"><link rel="canonical" href="item/">'), 'https://example.com/a/b/page', null);
    expect(c.resolved).toBe('https://example.com/shop/item/');
  });
  it('resolves the Link header against the response URL, not <base>, and sees conflicts', () => {
    const c = analyzeCanonical(doc('<base href="https://example.com/shop/"><link rel="canonical" href="https://example.com/a/b/page">'), 'https://example.com/a/b/page', '<page>; rel="canonical"');
    expect(c.distinctCount).toBe(1);
    const d = analyzeCanonical(doc('<link rel="canonical" href="/x/">'), 'https://example.com/a/b/page', '</x>; rel="canonical"');
    expect(d.distinctCount).toBe(2); // trailing slash differences are kept
  });
});
