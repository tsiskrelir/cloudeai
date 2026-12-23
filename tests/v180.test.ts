import { describe, expect, it, vi } from 'vitest';
import { extractPage } from '../lib/crawl/extract';
import { validateHreflang, headerAlternates } from '../lib/crawl/hreflang';
import { sitemapAlternates } from '../lib/fetch/sitemap';
import type { CrawlRecord } from '../lib/crawl/engine';
import { signResult, verifyResult, verifyAttachments } from '../lib/security/signature';
import { productionSecurityReady, requireProductionSecurity } from '../lib/security/production';
import { compareCrawls, type HistoricCrawl, type HistoricUrl } from '../lib/crawl/history';
import { effectiveScore, effectiveSummary, auditCoverage } from '../lib/audit/attachments';
import { runAudit } from '../lib/audit/runAudit';
import { buildReportModel } from '../lib/report/model';

const en = 'https://example.org/en/', de = 'https://example.org/de/';
function record(url: string, entries: string, extra: Partial<CrawlRecord> = {}): CrawlRecord {
  const page = extractPage({ url, finalUrl: url, status: 200, html: '<html><head>' + entries + '</head><body><h1>Example</h1></body></html>', headers: {} });
  return { ...page, key: url, url, finalUrl: url, status: 200, ms: 1, redirects: [], contentType: 'text/html', bytes: 100, isHtml: true, foundDepth: 0, foundFrom: null, inSitemap: false, inList: false, ...extra };
}
const alt = (lang: string, target: string) => '<link rel="alternate" hreflang="' + lang + '" href="' + target + '">';
describe('site hreflang', () => {
  it('validates reciprocal, matching self-references, including x-default', () => {
    const tags = alt('en', en) + alt('de', de) + alt('x-default', en);
    const r = validateHreflang([record(en, tags), record(de, tags)]);
    expect(r.declarations).toBe(6);
    expect(r.verified).toBe(6);
    expect(r.problems).toEqual([]);
  });
  it('distinguishes missing return, invalid language, redirect and uncrawled external', () => {
    const r = validateHreflang([record(en, alt('en', en) + alt('de', de) + alt('en-UK', en) + alt('fr', 'https://other.example/fr/')), record(de, alt('de', de))]);
    expect(r.problems.map(p => p.code)).toEqual(expect.arrayContaining(['missing-return', 'invalid-code', 'target-unverified']));
    expect(validateHreflang([record(en, alt('de', de)), record(de, '', { status: 301 })]).problems.map(p => p.code)).toContain('invalid-target');
    expect(validateHreflang([record(en, alt('de', de)), record(de, '', { renderIncomplete: true })]).problems.map(p => p.code)).toContain('return-unverified');
  });
  it('parses HTTP Link and XML sitemap alternate annotations', () => {
    expect(headerAlternates('<' + en + '>; rel="alternate"; hreflang="en", <' + de + '>; hreflang=de; rel=alternate', en)).toHaveLength(2);
    const xml = '<urlset xmlns:xhtml="http://www.w3.org/1999/xhtml"><url><loc>' + en + '</loc><xhtml:link rel="alternate" hreflang="de" href="' + de + '"/></url></urlset>';
    expect(sitemapAlternates(xml).alternates).toEqual([{ page: en, lang: 'de', href: de, source: 'sitemap' }]);
    expect(sitemapAlternates(xml, 0).truncated).toBe(true);
  });
});
describe('security', () => {
  it('signs the actual render snapshot and rejects mismatched strategy and URL', () => {
    const render = signResult({ url: en, fetchedAt: 'now', rendered: { wordCount: 1 } });
    expect(verifyResult({ ...render, rendered: { wordCount: 1000 } })).toBe(false);
    const audit = { url: en, rendered: render, pageSpeed: { mobile: signResult({ url: en, fetchedAt: 'now', strategy: 'desktop', result: { score: 100 } }), desktop: signResult({ url: en.slice(0,-1), fetchedAt: 'now', strategy: 'desktop', result: { score: 100 } }) } } as Record<string, unknown>;
    verifyAttachments(audit);
    expect(audit.rendered).toEqual(render);
    expect(audit.pageSpeed).toBeUndefined();
  });
  it('fails closed when strict mode lacks required infrastructure', () => {
    vi.stubEnv('REQUIRE_SHARED_SECURITY', '1'); vi.stubEnv('SHARE_SECRET', 'short');
    try { expect(productionSecurityReady()).toBe(false); expect(() => requireProductionSecurity()).toThrow(); }
    finally { vi.unstubAllEnvs(); }
  });
});
describe('comparison and effective scoring', () => {
  const url = { url: en, status: 200, observed: true, indexable: true, canonical: en, title: 'Old', description: '', h1: 'Old', hash: 'a', inlinks: 1, hreflang: null, soft404: null } satisfies HistoricUrl;
  const before: HistoricCrawl = { version: 1, appVersion: '1.8.0', id: '1', date: 'old', scope: 'same', host: 'example.org', state: 'complete', urls: [url], findings: { test: 2 } };
  it('reports changes and qualifies missing URLs on incomplete crawls', () => {
    const after: HistoricCrawl = { ...before, id: '2', urls: [{ ...url, title: 'New', status: 404, indexable: false }], findings: { test: 1 } };
    const diff = compareCrawls(before, after);
    expect(diff.comparable).toBe(true);
    expect(diff.changes.map(c => c.change)).toEqual(expect.arrayContaining(['title', 'status', 'indexable']));
    expect(diff.issueChanges[0].delta).toBe(-1);
    expect(compareCrawls(before, { ...after, state: 'truncated', urls: [] }).changes[0].change).toBe('Not observed in current crawl');
  });
  it('uses measured performance in the same score in the report and leaves the signed audit untouched', async () => {
    const audit = await runAudit('<html lang="en"><head><title>Example</title></head><body><h1>Example</h1></body></html>', en);
    const initial = audit.score;
    audit.pageSpeed = { mobile: { url: en, strategy: 'mobile', fetchedAt: '2026-12-01', result: { score: 40, metrics: { fcp: 0, lcp: 0, cls: 0, tbt: 0, si: 0 }, fieldData: null, opportunities: [], diagnostics: [] } } };
    expect(effectiveScore(audit)).toBe(Math.max(0, initial - 9));
    expect(audit.score).toBe(initial);
    expect(buildReportModel(audit).score).toBe(effectiveScore(audit));
    expect(buildReportModel(audit).severityCounts.high).toBe(effectiveSummary(audit).highIssues);
    expect(auditCoverage(audit).provisional).toBe(true);
  });
});
