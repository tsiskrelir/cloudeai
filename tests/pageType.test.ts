// Page-type detection, its expectations, and category scores.
import { describe, it, expect } from 'vitest';
import { runAudit } from '../lib/audit/runAudit';
import { computeCategoryScores, categoryOf, profileScore } from '../lib/audit/categories';
import type { AuditIssue, AuditResult } from '../lib/audit/types';

const page = (head: string, body: string, lang = 'en') => `<!doctype html><html lang="${lang}"><head><title>Example page title for tests</title>${head}</head><body>${body}</body></html>`;
const ld = (o: object) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...o })}</script>`;
const words = (n: number) => `<p>${'Plain words about the topic at hand. '.repeat(Math.ceil(n / 6))}</p>`;

describe('page type', () => {
  it('recognises an article and checks author and date', async () => {
    const r = await runAudit(page(ld({ '@type': 'BlogPosting', headline: 'x' }), `<article><h1>Post</h1>${words(400)}</article>`), 'https://example.org/blog/my-post/');
    expect(r.pageType).toMatchObject({ type: 'article', confidence: 'high' });
    expect(r.pageType!.expectations.filter((e) => e.met === false).map((e) => e.id)).toEqual(['author', 'date', 'image']);
    const rec = r.issues.find((i) => i.id === 'page-type-author')!;
    expect(rec).toMatchObject({ status: 'warning', category: 'Page type', group: 'ai' });
  });

  it('recognises a product and reads price, currency and availability from offers', async () => {
    const product = { '@type': 'Product', name: 'Boot', image: 'https://example.org/b.jpg', offers: { '@type': 'Offer', price: '120', priceCurrency: 'EUR', availability: 'https://schema.org/InStock' } };
    const r = await runAudit(page(ld(product), `<h1>Boot</h1>${words(200)}<button>Add to cart</button>`), 'https://example.org/product/boot');
    expect(r.pageType).toMatchObject({ type: 'product', confidence: 'high' });
    expect(Object.fromEntries(r.pageType!.expectations.map((e) => [e.id, e.met]))).toMatchObject({ 'product-markup': true, price: true, availability: true, image: true, reviews: null, breadcrumb: false });
  });

  it('recognises home, contact and legal pages, and relaxes checks that do not apply', async () => {
    expect((await runAudit(page('', words(50)), 'https://example.org/')).pageType?.type).toBe('home');
    expect((await runAudit(page('', words(50)), 'https://example.org/de/')).pageType?.type).toBe('home');
    const contact = await runAudit(page('', '<h1>Contact</h1><p>Call us any time.</p><a href="tel:+4930123">Phone</a><form><input type="email"><textarea></textarea></form>'), 'https://example.org/kontakt/');
    expect(contact.pageType?.type).toBe('contact');
    expect(contact.issues.map((i) => i.id)).not.toContain('thin-content');
    const legal = await runAudit(page('', '<h1>Impressum</h1><p>Short.</p>', 'de'), 'https://example.org/impressum/');
    expect(legal.pageType?.type).toBe('legal');
    expect(legal.issues.map((i) => i.id)).not.toContain('no-schema');
  });

  it('falls back to a general page when nothing points anywhere', async () => {
    const r = await runAudit(page('', words(300)), 'https://example.org/some/thing/');
    expect(r.pageType).toMatchObject({ type: 'other', confidence: 'low', expectations: [] });
  });

  it('does not trust the URL alone for pasted HTML', async () => {
    const r = await runAudit(page('', words(300)), 'pasted-html');
    expect(r.pageType?.type).toBe('other');
  });
});

describe('category scores', () => {
  const issue = (id: string, severity: AuditIssue['severity'], category: string, warning = false): AuditIssue => ({ id, severity, category, issue: id, location: '', fix: '', ...(warning ? { status: 'warning' as const } : {}) });

  it('sorts issues into areas by id, then by category', () => {
    expect(categoryOf(issue('title-long', 'low', 'Technical'))).toBe('onpage');
    expect(categoryOf(issue('canonical-broken', 'critical', 'Technical'))).toBe('indexing');
    expect(categoryOf(issue('canonical-not-in-hreflang', 'high', 'International'))).toBe('international');
    expect(categoryOf(issue('render-blocking', 'medium', 'Performance'))).toBe('performance');
    expect(categoryOf(issue('ai-search-blocked', 'high', 'GEO'))).toBe('ai');
  });

  it('scores each area with the overall rules, and ignores warnings', () => {
    const scores = computeCategoryScores({ issues: [issue('canonical-broken', 'critical', 'Technical'), issue('title-long', 'low', 'Technical', true)], international: { hreflangs: [] } as unknown as AuditResult['international'] });
    const by = Object.fromEntries(scores.map((s) => [s.id, s]));
    expect(by.indexing).toMatchObject({ score: 49, issues: 1 });
    expect(by.onpage).toMatchObject({ score: 100, issues: 0, warnings: 1 });
    expect(by.international.applicable).toBe(false);
  });

  it('folds PageSpeed into performance: real users first, else the lab score', () => {
    const base = { issues: [] as AuditIssue[], international: { hreflangs: [] } as unknown as AuditResult['international'] };
    const run = (overall: 'good' | 'poor' | null, score: number) => ({ url: 'https://example.org/', strategy: 'mobile' as const, fetchedAt: '', result: { score, metrics: { fcp: 0, lcp: 0, cls: 0, tbt: 0, si: 0 }, fieldData: overall ? { scope: 'page' as const, overall } : null, opportunities: [], diagnostics: [] } });
    const perf = (r: object) => computeCategoryScores({ ...base, ...r }).find((s) => s.id === 'performance')!;
    expect(perf({}).score).toBe(100);
    expect(perf({ pageSpeed: { mobile: run('poor', 90) } })).toMatchObject({ score: 68, basis: expect.stringContaining('real-user') });
    expect(perf({ pageSpeed: { mobile: run(null, 40) } })).toMatchObject({ score: 70, basis: expect.stringContaining('lab score 40') });
  });

  it('weights areas by page type in the profile score', async () => {
    const r = await runAudit(page(ld({ '@type': 'BlogPosting', headline: 'x' }), `<article><h1>Post</h1>${words(400)}</article>`), 'https://example.org/blog/my-post/');
    expect(r.categoryScores?.find((c) => c.id === 'content')?.weight).toBe(3);
    expect(r.profileScore).toBe(profileScore(r.categoryScores!));
  });
});
