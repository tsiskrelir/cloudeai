import { describe, it, expect } from 'vitest';
import { compareMobileDesktop } from '../lib/render/snapshot';
import { renderedIssues, effectiveIssues } from '../lib/audit/renderIssues';
import { computeCategoryScores } from '../lib/audit/categories';
import type { AuditIssue, RenderedAudit, RenderSnapshot } from '../lib/audit/types';

const snap = (o: Partial<RenderSnapshot> = {}): RenderSnapshot => ({
  title: 'T', metaDescription: 'D', canonical: 'https://a.example/', robots: '', lang: 'en', h1: ['H'],
  wordCount: 800, internalLinks: 40, hreflangs: 0, schemaTypes: ['Article'], images: 10, mobileAlternate: null, ...o,
});
const urls = { mobile: 'https://a.example/', desktop: 'https://a.example/' };
const mobileOk = { viewportWidth: 412, documentWidth: 412, horizontalOverflow: false, viewportMeta: 'width=device-width', smallTapTargets: 0, smallText: 0, smallTextShare: 0, tapTargetExamples: [] };
const rendered = (o: Partial<RenderedAudit> = {}): RenderedAudit => ({ url: 'https://a.example/', fetchedAt: '', status: 200, rendered: snap(), mobile: mobileOk, ...o });

describe('mobile vs desktop', () => {
  it('finds nothing on a responsive page', () => {
    expect(compareMobileDesktop(snap(), snap(), urls)).toEqual({ serving: 'responsive', differences: [] });
  });

  it('reports content, links and structured data that only desktop has', () => {
    const r = compareMobileDesktop(snap({ wordCount: 300, internalLinks: 5, schemaTypes: [] }), snap(), urls, { mobile: snap({ wordCount: 300 }), desktop: snap(), varyUserAgent: false });
    expect(r.serving).toBe('dynamic');
    expect(r.differences.map((d) => d.id)).toEqual(['content', 'links', 'schema', 'vary']);
  });

  it('does not ask for Vary when the server sends it', () => {
    const r = compareMobileDesktop(snap({ wordCount: 300 }), snap(), urls, { mobile: snap({ wordCount: 300 }), desktop: snap(), varyUserAgent: true });
    expect(r.differences.map((d) => d.id)).not.toContain('vary');
  });

  it('checks the links between separate mobile and desktop URLs', () => {
    const sep = { mobile: 'https://m.a.example/', desktop: 'https://www.a.example/' };
    const bad = compareMobileDesktop(snap({ canonical: 'https://m.a.example/' }), snap(), sep);
    expect(bad.serving).toBe('separate-urls');
    expect(bad.differences.map((d) => d.id)).toEqual(['separate-canonical', 'separate-alternate']);
    const good = compareMobileDesktop(snap({ canonical: 'https://www.a.example/' }), snap({ canonical: 'https://www.a.example/', mobileAlternate: 'https://m.a.example/' }), sep);
    expect(good.differences).toEqual([]);
  });

  it('pairs separate mobile and desktop pages by full URL, not only by host', () => {
    const sep = { mobile: 'https://m.a.example/article', desktop: 'https://www.a.example/article' };
    const r = compareMobileDesktop(snap({ canonical: 'https://www.a.example/' }), snap({ canonical: 'https://www.a.example/article', mobileAlternate: 'https://m.a.example/other' }), sep);
    expect(r.differences.map((d) => d.id)).toEqual(['separate-canonical', 'separate-alternate']);
  });

  it('catches a noindex on a separate mobile page', () => {
    const sep = { mobile: 'https://m.a.example/', desktop: 'https://www.a.example/' };
    const r = compareMobileDesktop(snap({ robots: 'noindex', canonical: 'https://www.a.example/' }), snap({ canonical: 'https://www.a.example/', mobileAlternate: 'https://m.a.example/' }), sep);
    expect(r.differences.map((d) => d.id)).toEqual(['robots']);
  });

  it('treats a noindex on the mobile version only as high impact', () => {
    const r = compareMobileDesktop(snap({ robots: 'noindex' }), snap(), urls);
    expect(r.differences[0]).toMatchObject({ id: 'robots', impact: 'high' });
  });
});

describe('issues measured in the browser', () => {
  it('scores a full-screen pop-up but only notes a cookie banner', () => {
    const popup = renderedIssues(rendered({ mobile: { ...mobileOk, interstitial: { kind: 'popup', coverage: 100, scrollLocked: true, text: 'Subscribe', elements: ['div'] } } }));
    expect(popup).toMatchObject([{ id: 'mobile-interstitial', severity: 'medium' }]);
    expect(popup[0].status).toBeUndefined();
    const cookie = renderedIssues(rendered({ mobile: { ...mobileOk, interstitial: { kind: 'cookie', coverage: 70, scrollLocked: false, text: 'cookies', elements: ['div'] } } }));
    expect(cookie).toMatchObject([{ id: 'mobile-consent-banner', status: 'warning' }]);
    const slimCookie = renderedIssues(rendered({ mobile: { ...mobileOk, interstitial: { kind: 'cookie', coverage: 30, scrollLocked: false, text: 'cookies', elements: ['div'] } } }));
    expect(slimCookie).toEqual([]);
  });

  it('reports overflow at 360px only when 412px fits', () => {
    const r = renderedIssues(rendered({ mobile: { ...mobileOk, narrow: { viewportWidth: 360, documentWidth: 420, horizontalOverflow: true } } }));
    expect(r.map((i) => i.id)).toEqual(['rendered-overflow-360']);
  });

  it('ignores a render that got an error page', () => {
    expect(renderedIssues(rendered({ status: 403, mobile: { ...mobileOk, horizontalOverflow: true, documentWidth: 900 } }))).toEqual([]);
  });

  it('replaces the HTML guesses and moves the scores', () => {
    const htmlGuess: AuditIssue = { id: 'horizontal-scroll', severity: 'low', status: 'warning', category: 'Mobile', issue: 'x', location: '', fix: '' };
    const base = { issues: [htmlGuess], international: { hreflangs: [] } } as unknown as Parameters<typeof computeCategoryScores>[0];
    const withRender = { ...base, rendered: rendered({ mobile: { ...mobileOk, horizontalOverflow: true, documentWidth: 600 }, parity: { serving: 'dynamic' as const, differences: [{ id: 'content', label: 'Text content', mobile: '1', desktop: '2', impact: 'high' as const, note: '' }] } }) };
    expect(effectiveIssues(withRender).map((i) => i.id)).toEqual(['rendered-overflow', 'mobile-parity-content']);
    const before = computeCategoryScores(base), after = computeCategoryScores(withRender);
    const score = (c: ReturnType<typeof computeCategoryScores>, id: string) => c.find((x) => x.id === id)!.score;
    expect(score(after, 'mobile')).toBeLessThan(score(before, 'mobile'));
    expect(score(after, 'indexing')).toBeLessThan(score(before, 'indexing'));
  });
});
