// PageSpeed Insights parsing, error handling, and signed attachments on shared audits.
import { describe, it, expect, afterEach } from 'vitest';
import { parsePageSpeed, type PageSpeedRun } from '../lib/fetch/pagespeed';
import { signResult, verifyResult, verifyAttachments } from '../lib/security/signature';

describe('PageSpeed parsing', () => {
  const keyBefore = process.env.PAGESPEED_API_KEY;
  afterEach(() => {
    if (keyBefore === undefined) delete process.env.PAGESPEED_API_KEY;
    else process.env.PAGESPEED_API_KEY = keyBefore;
  });

  it('reads categories, the LCP element and server response time', () => {
    const r = parsePageSpeed({
      lighthouseResult: {
        finalDisplayedUrl: 'https://example.org/en/',
        categories: { performance: { score: 0.72 }, accessibility: { score: 0.95 }, 'best-practices': { score: 1 }, seo: { score: 0.92 } },
        audits: {
          'largest-contentful-paint': { numericValue: 3120.4 },
          'server-response-time': { numericValue: 640, score: 1 },
          'largest-contentful-paint-element': { details: { items: [{ items: [{ node: { snippet: '<img src="hero.jpg">' } }] }] } },
          'prioritize-lcp-image': { score: 0, title: 'Preload the LCP image', displayValue: 'Potential savings of 900 ms' },
        },
      },
    });
    expect(r).toMatchObject({ score: 72, categories: { performance: 72, accessibility: 95, bestPractices: 100, seo: 92 }, lcpElement: '<img src="hero.jpg">', finalUrl: 'https://example.org/en/' });
    expect(r.metrics).toMatchObject({ lcp: 3120, ttfb: 640 });
    expect(r.opportunities).toEqual([{ id: 'prioritize-lcp-image', title: 'Preload the LCP image', description: '', savings: 'Potential savings of 900 ms' }]);
  });

  it('explains a used-up quota, and asks for a key when none is set', () => {
    delete process.env.PAGESPEED_API_KEY;
    expect(parsePageSpeed({ error: { code: 429, message: 'Quota exceeded' } }, 429)).toMatchObject({ errorKind: 'quota', error: expect.stringContaining('PAGESPEED_API_KEY') });
    process.env.PAGESPEED_API_KEY = 'test';
    expect(parsePageSpeed({}, 429).error).toContain('configured API key');
  });

  it('separates pages Google could not load from API errors', () => {
    expect(parsePageSpeed({ lighthouseResult: { runtimeError: { code: 'NO_FCP', message: 'The page did not paint any content.' } } })).toMatchObject({ errorKind: 'page', error: expect.stringContaining('NO_FCP') });
    expect(parsePageSpeed({ error: { code: 500, message: 'Lighthouse returned error: FAILED_DOCUMENT_REQUEST' } }, 500).errorKind).toBe('page');
    expect(parsePageSpeed({ error: { code: 400, message: 'Invalid value' } }, 400)).toMatchObject({ errorKind: 'api', score: 0 });
  });
});

describe('signed attachments', () => {
  const audit = () => signResult({ url: 'https://example.org/page/', score: 80, issues: [] as unknown[] }) as Record<string, unknown>;
  const run = (url: string): PageSpeedRun => signResult({ url, strategy: 'mobile' as const, fetchedAt: '2026-12-22T00:00:00Z', result: { score: 70, metrics: { fcp: 1, lcp: 2, cls: 0, tbt: 0, si: 0 }, fieldData: null, opportunities: [], diagnostics: [] } });

  it('keeps the audit signature valid when PageSpeed is attached later', () => {
    const a = audit();
    a.pageSpeed = { mobile: run('https://example.org/page/') };
    expect(verifyResult(a)).toBe(true);
  });

  it('keeps signed runs for this URL and drops forged or foreign ones', () => {
    const a = audit();
    const forged = { ...run('https://example.org/page/'), result: { ...run('https://example.org/page/').result, score: 100 } };
    a.pageSpeed = { mobile: run('https://example.org/page/'), desktop: forged };
    a.rendered = { url: 'https://example.org/page/', signature: 'f'.repeat(64) };
    verifyAttachments(a);
    expect(Object.keys(a.pageSpeed as object)).toEqual(['mobile']);
    expect(a.rendered).toBeUndefined();

    const b = audit();
    b.pageSpeed = { mobile: run('https://other.example/page/') };
    verifyAttachments(b);
    expect(b.pageSpeed).toBeUndefined();
  });
});

describe('PageSpeed key lookup', () => {
  it('prefers PAGESPEED_API_KEY and accepts lowercase or near-miss names', async () => {
    const { pagespeedKey } = await import('../lib/fetch/pagespeed');
    expect(pagespeedKey({ PAGESPEED_API_KEY: 'k1', pagespeed_api_key: 'k2' })).toMatchObject({ key: 'k1', name: 'PAGESPEED_API_KEY' });
    expect(pagespeedKey({ pagespeed_api_key: ' "k2" ' })).toMatchObject({ key: 'k2', name: 'pagespeed_api_key' });
    expect(pagespeedKey({ 'PSI_API_KEY': 'k3' })).toMatchObject({ key: 'k3', name: 'PSI_API_KEY' });
    expect(pagespeedKey({ PAGESPEED_API_KEY: '  ' })).toEqual({ key: null, name: null, empty: ['PAGESPEED_API_KEY'] });
    expect(pagespeedKey({ GOOGLE_API_KEY: 'x', PAGESPEED_URL: 'y' })).toEqual({ key: null, name: null, empty: [] });
  });
});
