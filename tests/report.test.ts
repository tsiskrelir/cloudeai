// Exported reports: the shared model and the standalone HTML file.
import { describe, it, expect } from 'vitest';
import { runAudit } from '../lib/audit/runAudit';
import { finalizeAudit } from '../lib/audit/verification';
import { buildReportModel } from '../lib/report/model';
import { reportToHtml } from '../lib/report/html';
import type { AuditResult } from '../lib/audit/types';

const page = (title: string, body: string, lang = 'en') => `<!doctype html><html lang="${lang}"><head><title>${title}</title><meta name="viewport" content="width=device-width"></head><body>${body}</body></html>`;

async function audit(html: string, url = 'https://example.org/blog/post/') {
  const r = await runAudit(html, url);
  return finalizeAudit({ ...r, fetchMethod: 'url' } as AuditResult);
}

describe('report model', () => {
  it('puts the worst issues first and keeps unscored recommendations apart', async () => {
    const r = await audit(page('', '<p>Short.</p>'));
    const m = buildReportModel(r);
    const order = ['critical', 'high', 'medium', 'low'];
    const sev = m.priorities.map((i) => order.indexOf(i.severity));
    expect(sev).toEqual([...sev].sort((a, b) => a - b));
    expect(m.priorities.length).toBeLessThanOrEqual(8);
    expect(m.recommendations.every((i) => r.issues.find((x) => x.id === i.id)?.status === 'warning')).toBe(true);
    expect(m.issuesByArea.flatMap((g) => g.issues).length).toBe(r.issues.filter((i) => i.status !== 'warning').length);
  });

  it('includes PageSpeed and rendering when attached, and says so when they failed', async () => {
    const r = await audit(page('A reasonable page title here', '<h1>Hi</h1><p>Text.</p>'));
    expect(buildReportModel(r)).toMatchObject({ pageSpeed: null, rendered: null });
    const withRuns = {
      ...r,
      pageSpeed: { mobile: { url: r.url, strategy: 'mobile', fetchedAt: '2026-12-01T10:00:00Z', result: { score: 42, metrics: { fcp: 1000, lcp: 5000, cls: 0.3, tbt: 100, si: 2000 }, fieldData: { scope: 'origin', overall: 'poor', lcp: { p75: 4100, category: 'poor' } }, opportunities: [{ id: 'x', title: 'Shrink images', description: '', savings: '1 s' }], diagnostics: [] } } },
      rendered: { url: r.url, fetchedAt: '2026-12-01T10:00:00Z', error: 'Navigation timeout' },
    } as unknown as AuditResult;
    const m = buildReportModel(withRuns);
    expect(m.pageSpeed).toMatchObject({ verdict: expect.stringContaining('not passed'), field: [{ label: expect.stringContaining('LCP'), value: '4.1 s', rating: 'poor' }], opportunities: ['Shrink images: 1 s'] });
    expect(m.rendered).toEqual({ error: 'Navigation timeout' });
    expect(m.coverage.failed.map((c) => c.id)).toContain('field-performance');
  });

  it('copes with a legacy report without checks, page type or category data', () => {
    const legacy = { url: 'https://example.org/', timestamp: '2025-01-01T00:00:00Z', score: 80, issues: [], summary: { criticalIssues: 0, highIssues: 0, mediumIssues: 0, lowIssues: 0, totalChecks: 5, passedChecks: 5 }, technical: {}, content: {}, links: {}, images: {}, schema: {}, security: {}, international: { hreflangs: [] } } as unknown as AuditResult;
    const m = buildReportModel(legacy);
    expect(m).toMatchObject({ version: 'legacy', pageType: null, aiStyle: null, pageSpeed: null });
    expect(() => reportToHtml(m)).not.toThrow();
  });
});

describe('HTML report', () => {
  it('is a standalone page: no scripts, no external resources, everything from the page escaped', async () => {
    const r = await audit(page('<script>alert(1)</script> "quoted" & more', '<h1>x</h1>'));
    const html = reportToHtml(buildReportModel(r));
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/(src|href)="https?:/);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &quot;quoted&quot; &amp; more');
    expect(html).toMatch(/<meta name="robots" content="noindex">/);
  });

  it('keeps Georgian and Cyrillic text as it is', async () => {
    const r = await audit(page('საქართველოს ტურები — Туры по Грузии', '<h1>ტურები</h1>', 'ka'), 'https://example.ge/');
    const html = reportToHtml(buildReportModel(r));
    expect(html).toContain('საქართველოს ტურები — Туры по Грузии');
    expect(html).toContain('<meta charset="utf-8">');
  });

  it('drops a screenshot that is not an inline image', async () => {
    const r = await audit(page('A reasonable page title here', '<h1>Hi</h1>'));
    const bad = { ...r, rendered: { url: r.url, fetchedAt: '', rendered: {}, raw: {}, differences: [], screenshot: 'javascript:alert(1)' } } as unknown as AuditResult;
    expect(reportToHtml(buildReportModel(bad))).not.toContain('javascript:');
  });
});
