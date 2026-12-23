import { describe, expect, it } from 'vitest';
import { runAudit, calculateScore } from '../lib/audit/runAudit';
import { normalizeUrlForComparison } from '../lib/audit/shared';
import { reserveOutboundRequest, withRequestBudget } from '../lib/security/requestBudget';
import { APP_VERSION } from '../lib/audit/version';

describe('Phase 1: report accuracy', () => {
  it('keeps distinct protocol, slash, case, port and query identities', () => {
    const urls = ['http://example.com/A', 'https://example.com/A', 'https://example.com/a', 'https://example.com/A/', 'https://example.com/A?x=1', 'https://example.com:8443/A'];
    expect(new Set(urls.map(normalizeUrlForComparison)).size).toBe(urls.length);
    expect(normalizeUrlForComparison('https://EXAMPLE.com:443/A#fragment')).toBe('https://example.com/A');
  });
  it('never treats pasted HTML as verified HTTP evidence', async () => {
    const r = await runAudit('<html lang="en"><head><title>Sample</title><link href="https://other.test/" rel="canonical"></head><body><a href="/x">Test</a></body></html>', 'https://example.com/');
    expect(r.url).toBe('https://example.com/');
    expect(r.version).toBe(APP_VERSION);
    expect(r.issues.find(i => i.id === 'cross-domain-canonical')?.status).toBe('warning');
    expect(r.checks?.find(c => c.id === 'internal-http')?.status).toBe('not-tested');
    expect(r.passed.some(p => p.includes('No broken links'))).toBe(false);
    expect(r.summary.totalChecks).toBe(r.checks?.length);
  });
  it('flags an empty canonical and no longer passes contradictory hreflang', async () => {
    const r = await runAudit('<html lang="en"><head><link rel="canonical" href=""><link rel="alternate" hreflang="de" href="https://example.com/"><link rel="alternate" hreflang="en" href="https://example.com/en/"></head></html>', 'https://example.com/');
    expect(r.issues.some(i => i.id === 'invalid-canonical')).toBe(true);
    expect(r.international.langMatchesHreflang).toBe(false);
    expect(r.passed.some(p => p.startsWith('Hreflang declarations'))).toBe(false);
  });
  it('honors HTML base and counts unique link and image targets', async () => {
    const r = await runAudit('<head><base href="https://example.com/folder/"></head><body><a href="one#x">A</a><a href="one#y">B</a><img src="picture.jpg"></body>', 'https://example.com/');
    expect(r.links.internalTargetCount).toBe(1);
    expect(r.links.internalUrls?.[0].href).toBe('https://example.com/folder/one');
    expect(r.images.imageUrls?.[0].src).toBe('https://example.com/folder/picture.jpg');
  });
  it('deducts half points for warnings, capped, and never caps the score for them', () => {
    const w = (severity: 'critical' | 'high' | 'medium' | 'low') => ({ id: 'test', severity, status: 'warning' as const, category: 'test', issue: 'test', location: '', fix: '' });
    expect(calculateScore([w('high')])).toBe(96);
    expect(calculateScore([w('low'), w('low')])).toBe(99);
    expect(calculateScore([w('critical')])).toBe(93); // 7.5 off, no cap at 49
    expect(calculateScore(Array.from({ length: 20 }, () => w('high')))).toBe(80); // warnings take at most 20 points
    expect(calculateScore([w('high'), { ...w('high'), status: undefined }])).toBe(79); // a real high issue still caps
  });
  it('shares a hard request cap across async operations', async () => {
    await withRequestBudget(2, 1000, async () => {
      await Promise.all([Promise.resolve().then(reserveOutboundRequest), Promise.resolve().then(reserveOutboundRequest)]);
      expect(() => reserveOutboundRequest()).toThrow(/budget exhausted/);
    });
    expect(reserveOutboundRequest()).toBe(Infinity);
  });
});
