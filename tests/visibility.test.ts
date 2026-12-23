import { describe, it, expect } from 'vitest';
import { visibilityQueries, outcomeFromResults, urlOutcome, sameUrl, domainOutcome, type VisibilityRecord } from '../lib/visibility/search';
import { providerSearch, providerStatus, ProviderError, totalFrom } from '../lib/visibility/provider';
import { webmasterStatus } from '../lib/integrations/webmaster';

const URL_ = 'https://www.site.example/tours/kazbegi/';

describe('visibility searches', () => {
  it('builds site:, exact URL, title and domain searches for Google and Bing', () => {
    const q = visibilityQueries(URL_, 'Kazbegi "day" tour');
    expect(q.filter((x) => x.engine === 'google').map((x) => x.kind)).toEqual(['url-site', 'exact-url', 'title', 'domain-site']);
    expect(q.find((x) => x.engine === 'bing' && x.kind === 'url-site')!.href).toBe('https://www.bing.com/search?q=' + encodeURIComponent('site:www.site.example/tours/kazbegi/'));
    expect(q.find((x) => x.kind === 'title')!.query).toBe('"Kazbegi day tour" site:www.site.example');
    expect(q.find((x) => x.kind === 'exact-url')!.query).toBe(`"${URL_}"`);
  });
  it('classifies result lists into the five outcomes it can derive', () => {
    expect(outcomeFromResults(URL_, ['https://site.example/tours/kazbegi'])).toMatchObject({ outcome: 'found-exact' });
    expect(outcomeFromResults(URL_, ['https://site.example/tours/kazbegi-day-trip/'])).toMatchObject({ outcome: 'found-other', returnedUrl: 'https://site.example/tours/kazbegi-day-trip/' });
    expect(outcomeFromResults(URL_, ['https://other.example/tours/kazbegi/'])).toMatchObject({ outcome: 'not-observed' });
    expect(sameUrl('http://www.a.example/x/', 'https://a.example/x')).toBe(true);
  });
  it('summarises the most positive latest outcome per engine', () => {
    const r = (patch: Partial<VisibilityRecord>): VisibilityRecord => ({ url: URL_, engine: 'google', kind: 'url-site', query: 'q', outcome: 'not-observed', at: '2026-12-01T00:00:00Z', source: 'manual', ...patch });
    const recs = [r({}), r({ kind: 'exact-url', outcome: 'found-exact', at: '2026-12-02T00:00:00Z' }), r({ engine: 'bing', outcome: 'failed' }), r({ engine: 'bing', outcome: 'not-observed', at: '2026-12-03T00:00:00Z' })];
    expect(urlOutcome(recs, URL_, 'google')!.outcome).toBe('found-exact');
    expect(urlOutcome(recs, URL_, 'bing')!.outcome).toBe('not-observed');
    expect(urlOutcome(recs, 'https://x.example/', 'bing')).toBeNull();
  });
});

describe('optional search-results provider', () => {
  it('is off without configuration and says so', async () => {
    expect(providerStatus({}).configured).toBe(false);
    await expect(providerSearch('google', 'site:x', URL_, fetch, {})).rejects.toMatchObject({ status: 501 });
  });
  it('classifies, caches and keeps the key out of the answer', async () => {
    const env = { SERP_PROVIDER: 'serpapi', SERPAPI_API_KEY: 'test-key-123', SERP_DAILY_BUDGET: '5' };
    let calls = 0;
    const fake = (async (u: string) => { calls++; expect(String(u)).toContain('engine=bing'); return new Response(JSON.stringify({ organic_results: [{ link: 'https://site.example/tours/kazbegi/' }] }), { status: 200 }); }) as unknown as typeof fetch;
    const a = await providerSearch('bing', 'site:site.example/tours/kazbegi/', URL_, fake, env);
    expect(a.outcome).toBe('found-exact');
    expect(JSON.stringify(a)).not.toContain('test-key-123');
    const b = await providerSearch('bing', 'site:site.example/tours/kazbegi/', URL_, fake, env);
    expect(b.cached).toBe(true);
    expect(calls).toBe(1);
  });
  it('stops at the daily budget', async () => {
    const env = { SERP_PROVIDER: 'serpapi', SERPAPI_API_KEY: 'k', SERP_DAILY_BUDGET: '1' };
    const fake = (async () => new Response(JSON.stringify({ organic_results: [] }), { status: 200 })) as unknown as typeof fetch;
    // The budget counter is shared with the test above (5 allowed, 1 used), so use queries no one cached.
    let err: unknown = null;
    for (let i = 0; i < 8 && !err; i++) { try { await providerSearch('google', `budget-${i}`, URL_, fake, env); } catch (e) { err = e; } }
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).status).toBe(429);
  });
  it('returns the engine estimate for site: results, and treats "no results" as an empty answer', async () => {
    const env = { SERP_PROVIDER: 'serpapi', SERPAPI_API_KEY: 'k', SERP_DAILY_BUDGET: '1000' };
    const google = (async () => new Response(JSON.stringify({ search_information: { total_results: 1230 }, organic_results: [{ link: 'https://site.example/' }] }), { status: 200 })) as unknown as typeof fetch;
    expect((await providerSearch('google', 'site:count-a.example', 'https://count-a.example/', google, env)).total).toBe(1230);
    const bingText = (async () => new Response(JSON.stringify({ search_information: { total_results: 'About 45 results' }, organic_results: [] }), { status: 200 })) as unknown as typeof fetch;
    expect((await providerSearch('bing', 'site:count-b.example', 'https://count-b.example/', bingText, env)).total).toBe(45);
    const none = (async () => new Response(JSON.stringify({ error: "Google hasn't returned any results for this query." }), { status: 200 })) as unknown as typeof fetch;
    const n = await providerSearch('google', 'site:count-c.example', 'https://count-c.example/', none, env);
    expect(n).toMatchObject({ total: 0, outcome: 'not-observed' });
    expect(totalFrom(undefined, 3)).toBeNull();
  });
});

describe('site:domain outcome', () => {
  it('reads an unknown estimate from the results, not as zero', () => {
    expect(domainOutcome({ outcome: 'found-other', total: null, results: ['https://site.example/a'] })).toBe('found-exact');
    expect(domainOutcome({ outcome: 'not-observed', total: null, results: [] })).toBe('not-observed');
    expect(domainOutcome({ outcome: 'found-other', total: 0, results: [] })).toBe('not-observed');
    expect(domainOutcome({ outcome: 'not-observed', total: 412 })).toBe('found-exact');
    expect(domainOutcome({ outcome: 'failed', total: null })).toBe('failed');
  });
});

describe('webmaster integrations', () => {
  it('are reported as not implemented, with variable presence only', () => {
    const s = webmasterStatus({ BING_WEBMASTER_API_KEY: 'secret', BING_WEBMASTER_SITE: 'https://x.example/' });
    expect(s['bing-webmaster-tools']).toEqual({ implemented: false, variablesPresent: true });
    expect(s['google-search-console'].variablesPresent).toBe(false);
    expect(JSON.stringify(s)).not.toContain('secret');
  });
});
