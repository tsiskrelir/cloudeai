import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { runAudit } from '../lib/audit/runAudit';

const fixture = (name: string) => readFileSync(path.join(__dirname, 'fixtures', name), 'utf-8');
const ids = (issues: { id: string }[]) => issues.map((i) => i.id);

/**
 * Well-built pages. They may only raise the issues listed as acceptable:
 * findings that are actually true for that page. Anything else is a false
 * positive and fails the test.
 */
const GOOD_PAGES: { file: string; url: string; acceptable: string[] }[] = [
  {
    file: 'good-de.html',
    url: 'https://kanzlei-beispiel.de/%C3%BCber-uns/',
    acceptable: [],
  },
  {
    file: 'good-fr.html',
    url: 'https://maison-dupont.fr/',
    // True recommendations for a home page (unscored): the Bakery markup has no
    // logo or image, and there is no WebSite markup for Google's site name.
    acceptable: ['page-type-organization-markup', 'page-type-website-markup'],
  },
  {
    file: 'external-css.html',
    url: 'https://trailnotes.example.com/dolomites-autumn',
    // True findings: this page really has no structured data and no social tags.
    acceptable: ['no-schema', 'incomplete-og', 'no-twitter-card'],
  },
];

describe('well-built pages produce no false positives', () => {
  for (const page of GOOD_PAGES) {
    it(page.file, async () => {
      const result = await runAudit(fixture(page.file), page.url);
      // 'no-hreflang' is an advisory warning on every page without hreflang (single-language sites can ignore it).
      const unexpected = result.issues.filter((i) => !page.acceptable.includes(i.id) && i.id !== 'no-hreflang');
      expect(unexpected.map((i) => `${i.severity}: ${i.id} — ${i.issue}`)).toEqual([]);
      expect(result.accessibility.colorContrastIssues).toBe(0);
      expect(result.mobile.horizontalScrollRisk).toBe(false);
    });
  }
});

describe('real problems are still found', () => {
  it('bad.html', async () => {
    const result = await runAudit(fixture('bad.html'), 'https://shop.example.com/');
    const found = ids(result.issues);
    for (const expected of [
      'no-title', 'no-meta-desc', 'viewport-not-mobile', 'no-lang', 'no-h1',
      'img-no-alt', 'img-no-dim', 'noindex', 'btn-no-label',
      'input-no-label', 'invalid-schema', 'mixed-content', 'no-zoom', 'broken-links',
    ]) {
      expect(found, `expected issue "${expected}"`).toContain(expected);
    }
    expect(result.accessibility.colorContrastIssues).toBeGreaterThan(0);
    expect(result.score).toBeLessThan(40);
  });

  it('flags a page declared German but written in English', async () => {
    const result = await runAudit(fixture('lang-mismatch.html'), 'https://docs.example.com/export');
    expect(ids(result.issues)).toContain('lang-content-mismatch');
  });
});
