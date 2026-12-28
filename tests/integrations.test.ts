// Provider adapters with fake HTTP: no real Google or Bing credentials are used.
import { describe, it, expect } from 'vitest';
import { GSC_UNAVAILABLE, toResult, ProviderError } from '../lib/integrations/providerTypes';
import { urlKey, pathToUrl, dayRange, sameSite } from '../lib/integrations/normalization';
import { googleApi } from '../lib/integrations/google/http';
import { connectUrl, grantedAll, refreshAccessToken, PRODUCT_SCOPES } from '../lib/integrations/oauth/google';
import { listSites, searchAnalytics } from '../lib/integrations/gsc/client';
import { matchProperty, runReport, listProperties } from '../lib/integrations/ga4/client';
import { bingCall, crawlStats, pageStats, userSites } from '../lib/integrations/bing/client';
import { scanTags, tagIssues } from '../lib/integrations/ga4/tagAudit';
import { checkIndexNowKey } from '../lib/integrations/bing/indexnow';
import { parseGscCsv } from '../lib/integrations/service';
import { priorityScore } from '../lib/integrations/urlModel';
import { accessMode, accessAllowed } from '../lib/integrations/webmaster';
import { dailyBudget, spend } from '../lib/integrations/quotas';

type Call = { url: string; init?: RequestInit };
function fakeFetch(route: (url: string, body: unknown) => { status?: number; json?: unknown; text?: string }) {
  const calls: Call[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const body = typeof init?.body === 'string' ? (() => { try { return JSON.parse(init.body as string); } catch { return init.body; } })() : init?.body;
    const r = route(url, body);
    return new Response(r.text ?? JSON.stringify(r.json ?? {}), { status: r.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return Object.assign(f, { calls });
}

describe('provider result model', () => {
  it('uses the exact Search Console wording', () => {
    expect(GSC_UNAVAILABLE).toBe('Google Search Console data is unavailable. Your connected Google account does not have access to a verified Search Console property covering this website. Public technical SEO analysis remains available.');
  });
  it('maps errors to states', () => {
    expect(toResult('google-analytics', new ProviderError('quota_exhausted', 'q')).state).toBe('quota_exhausted');
    expect(toResult('google-analytics', new Error('x')).state).toBe('error');
  });
});

describe('URL normalisation', () => {
  it('joins spellings of one page', () => {
    expect(urlKey('https://Example.com:443/a/index.html?utm_source=x&b=2&a=1#top')).toBe('https://example.com/a/?a=1&b=2');
    expect(urlKey('https://example.com/A')).toBe('https://example.com/A');
    expect(urlKey('mailto:x@y.z')).toBeNull();
    expect(pathToUrl('/p?q=1', 'https://example.com')).toBe('https://example.com/p?q=1');
    expect(pathToUrl('(not set)', 'https://example.com')).toBeNull();
    expect(sameSite('https://www.example.com/', 'https://example.com/x')).toBe(true);
  });
  it('builds date ranges', () => {
    expect(dayRange(7, 3, new Date('2026-12-24T12:00:00Z'))).toEqual({ startDate: '2026-12-15', endDate: '2026-12-21' });
  });
});

describe('Google HTTP and OAuth', () => {
  it('maps HTTP errors', async () => {
    for (const [status, state] of [[403, 'not_authorised'], [401, 'not_authorised'], [429, 'quota_exhausted'], [503, 'temporarily_unavailable'], [400, 'error']] as const) {
      const f = fakeFetch(() => ({ status, json: { error: { message: 'm' } } }));
      await expect(googleApi(f, 'https://x', 't')).rejects.toMatchObject({ state });
    }
    const f = fakeFetch(() => ({ json: { ok: 1 } }));
    expect(await googleApi(f, 'https://x', 'tok', { a: 1 })).toEqual({ ok: 1 });
    expect((f.calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });
  it('asks for offline, read-only access with PKCE', () => {
    const u = new URL(connectUrl({ clientId: 'c', redirectUri: 'https://app/cb', product: 'google-search-console', state: 's', nonce: 'n', verifier: 'v'.repeat(43) }));
    expect(u.searchParams.get('scope')).toBe('openid email https://www.googleapis.com/auth/webmasters.readonly');
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('prompt')).toBe('consent');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(grantedAll({ scope: `openid ${PRODUCT_SCOPES['google-analytics'][0]}` }, 'google-analytics')).toBe(true);
    expect(grantedAll({ scope: 'openid email' }, 'google-analytics')).toBe(false);
  });
  it('treats invalid_grant as lost authorisation', async () => {
    await expect(refreshAccessToken({ clientId: 'c', clientSecret: 's', refreshToken: 'r' }, fakeFetch(() => ({ status: 400, json: { error: 'invalid_grant' } })))).rejects.toMatchObject({ state: 'not_authorised' });
    const ok = await refreshAccessToken({ clientId: 'c', clientSecret: 's', refreshToken: 'r' }, fakeFetch(() => ({ json: { access_token: 'a', expires_in: 3600 } })));
    expect(ok.token).toBe('a');
  });
});

describe('Search Console client', () => {
  it('drops unverified properties', async () => {
    const f = fakeFetch(() => ({ json: { siteEntry: [{ siteUrl: 'sc-domain:a.com', permissionLevel: 'siteOwner' }, { siteUrl: 'https://b.com/', permissionLevel: 'siteUnverifiedUser' }] } }));
    expect(await listSites(f, 't')).toEqual([{ siteUrl: 'sc-domain:a.com', permissionLevel: 'siteOwner' }]);
  });
  it('pages through 25,000-row results', async () => {
    let n = 0;
    const f = fakeFetch((_u, body) => { n++; const start = (body as { startRow: number }).startRow; const len = start === 0 ? 25_000 : 10; return { json: { rows: Array.from({ length: len }, (_, i) => ({ keys: ['2026-01-01', `https://a.com/${start + i}`], clicks: 1, impressions: 2, ctr: 0.5, position: 3 })) } }; });
    const r = await searchAnalytics(f, 't', 'sc-domain:a.com', { startDate: '2026-01-01', endDate: '2026-01-31', dimensions: ['date', 'page'] });
    expect(n).toBe(2); expect(r.rows.length).toBe(25_010); expect(r.truncated).toBe(false);
    expect(f.calls[0].url).toContain(encodeURIComponent('sc-domain:a.com'));
  });
});

describe('Analytics client', () => {
  it('lists properties with web streams and matches the site', async () => {
    const f = fakeFetch((u) => u.includes('accountSummaries')
      ? { json: { accountSummaries: [{ displayName: 'Acc', propertySummaries: [{ property: 'properties/1', displayName: 'Shop', propertyType: 'PROPERTY_TYPE_ORDINARY' }, { property: 'properties/2', displayName: 'Rollup', propertyType: 'PROPERTY_TYPE_ROLLUP' }] }] } }
      : { json: { dataStreams: [{ type: 'WEB_DATA_STREAM', webStreamData: { defaultUri: 'https://www.shop.example', measurementId: 'G-ABC123' } }] } });
    const props = await listProperties(f, 't');
    expect(props.map((p) => p.property)).toEqual(['properties/1']);
    expect(matchProperty('https://shop.example/de/', props)?.property).toBe('properties/1');
    expect(matchProperty('https://other.example/', props)).toBeNull();
  });
  it('reads report rows and flags sampling', async () => {
    const f = fakeFetch(() => ({ json: { rowCount: 1, rows: [{ dimensionValues: [{ value: '20260101' }, { value: '/a' }], metricValues: [{ value: '10' }, { value: '7' }, { value: '2' }, { value: '19.5' }] }], metadata: { dataLossFromOtherRow: true } } }));
    const r = await runReport(f, 't', 'properties/1', { startDate: '2026-01-01', endDate: '2026-01-02', dimensions: ['date', 'landingPage'] });
    expect(r.rows[0]).toEqual({ dims: ['20260101', '/a'], sessions: 10, engaged: 7, keyEvents: 2, revenue: 19.5 });
    expect(r.sampled).toBe(true);
  });
});

describe('Bing client', () => {
  it('unwraps {d}, parses dates and maps key errors', async () => {
    const f = fakeFetch((u) => u.includes('GetUserSites') ? { json: { d: [{ Url: 'https://a.com/', IsVerified: true }, { Url: 'https://b.com/', IsVerified: false }] } }
      : u.includes('GetCrawlStats') ? { json: { d: [{ Date: '/Date(1735689600000-0800)/', CrawledPages: 12, InIndex: 40, CrawlErrors: 1, Code4xx: 1 }] } }
        : { json: { d: [{ Date: '/Date(1735689600000)/', Query: 'https://a.com/p', Clicks: 3, Impressions: 50, AvgImpressionPosition: 4.2, AvgClickPosition: -1 }] } });
    expect(await userSites(f, 'k')).toEqual([{ url: 'https://a.com/', verified: true }, { url: 'https://b.com/', verified: false }]);
    expect((await crawlStats(f, 'k', 'https://a.com/'))[0]).toMatchObject({ date: '2025-01-01T00:00:00.000Z', crawledPages: 12, inIndex: 40 });
    expect((await pageStats(f, 'k', 'https://a.com/'))[0]).toMatchObject({ key: 'https://a.com/p', clicks: 3, avgImpressionPosition: 4.2, avgClickPosition: null });
    expect(f.calls[0].url).toContain('apikey=k');
    await expect(bingCall(fakeFetch(() => ({ status: 400, json: { ErrorCode: 3, Message: 'InvalidApiKey' } })), 'k', 'GetUserSites')).rejects.toMatchObject({ state: 'not_authorised' });
    await expect(bingCall(fakeFetch(() => ({ status: 500, text: 'oops' })), 'k', 'GetUserSites')).rejects.toMatchObject({ state: 'temporarily_unavailable' });
  });
});

describe('analytics implementation audit', () => {
  const page = (body: string) => `<html><head>${body}</head><body><p>Text mentioning G-NOTATAG1 is ignored.</p></body></html>`;
  it('finds IDs in scripts only', () => {
    const f = scanTags(page(`<script async src="https://www.googletagmanager.com/gtag/js?id=G-AAAA1111"></script><script>gtag('consent','default',{});gtag('config','G-AAAA1111');gtag('config','UA-123456-1')</script>`), 'https://a.com/');
    expect(f.ga4).toEqual(['G-AAAA1111']); expect(f.universal).toEqual(['UA-123456-1']); expect(f.consentDefault).toBe(true); expect(f.gtagLoads).toBe(1);
  });
  it('reports site-level problems and treats GTM-only as inconclusive', () => {
    const a = scanTags(page(`<script src="https://www.googletagmanager.com/gtag/js?id=G-AAAA1111"></script><script src="https://www.googletagmanager.com/gtag/js?id=G-AAAA1111"></script>`), 'https://a.com/');
    const b = scanTags(page(`<script>(function(w,d,s,l,i){})(window,document,'script','dataLayer','GTM-ABCD12');</script>`), 'https://a.com/b');
    const c = scanTags(page(`<script>gtag('config','UA-999999-2')</script>`), 'https://a.com/c');
    const d = scanTags(page(`<script src="https://www.googletagmanager.com/gtag/js?id=G-BBBB2222"></script>`), 'https://a.com/d');
    const ids = Object.fromEntries(tagIssues([a, b, c, d], 'G-AAAA1111').map((i) => [i.id, i]));
    expect(ids['ga-double-gtag'].urls).toEqual(['https://a.com/']);
    expect(ids['ga-gtm-only'].status).toBe('inconclusive');
    expect(ids['ga-universal-only'].urls).toEqual(['https://a.com/c']);
    expect(ids['ga-wrong-property'].urls).toEqual(['https://a.com/d']);
    expect(ids['ga-inconsistent']).toBeTruthy();
  });
});

describe('IndexNow diagnostics', () => {
  const resp = (status: number, body: string, finalUrl: string, ct = 'text/plain') => (async () => ({ status, body, finalUrl, headers: { 'content-type': ct } })) as never;
  it('confirms a correct key file without submitting anything', async () => {
    const r = await checkIndexNowKey('https://a.com/x', 'abcdef12-3456', null, resp(200, 'abcdef12-3456\n', 'https://a.com/abcdef12-3456.txt'));
    expect(r).toMatchObject({ matches: true, keyFileUrl: 'https://a.com/abcdef12-3456.txt', problems: [] });
  });
  it('explains problems', async () => {
    expect((await checkIndexNowKey('https://a.com', 'bad key!', null)).keyFormatOk).toBe(false);
    const r = await checkIndexNowKey('https://a.com', 'abcdef123456', 'https://a.com/keys/k.txt', resp(404, 'Not found', 'https://a.com/keys/k.txt', 'text/html'));
    expect(r.matches).toBe(false);
    expect(r.problems.join(' ')).toMatch(/only covers URLs under https:\/\/a\.com\/keys\//);
    expect(r.problems.join(' ')).toMatch(/HTTP 404/);
    expect((await checkIndexNowKey('https://a.com', 'abcdef123456', 'https://evil.example/k.txt', resp(200, 'abcdef123456', 'https://a.com/abcdef123456.txt'))).problems[0]).toMatch(/same host/);
  });
});

describe('Search Console CSV', () => {
  it('reads Pages and Queries exports', () => {
    const p = parseGscCsv('\uFEFFTop pages,Clicks,Impressions,CTR,Position\r\n"https://a.com/x,y",1,234,"0,4%",3.5\r\nhttps://a.com/,12,1000,1.2%,2\r\n');
    expect(p.kind).toBe('page');
    expect(p.rows[0]).toEqual({ key: 'https://a.com/x,y', clicks: 1, impressions: 234, position: 3.5 });
    const q = parseGscCsv('Top queries,Clicks,Impressions,CTR,Position\nshoes,"1,234",50000,2%,7.1');
    expect(q.kind).toBe('query'); expect(q.rows[0].clicks).toBe(1234);
    expect(() => parseGscCsv('a,b\n1,2')).toThrow();
  });
});

describe('issue priority', () => {
  it('orders by severity and reach, and works without traffic data', () => {
    const base = { urlShare: 0.1, trafficShare: 0.5, impressionShare: 0.5, priorityShare: 0 };
    expect(priorityScore({ severity: 'critical', ...base })).toBeGreaterThan(priorityScore({ severity: 'medium', ...base }));
    expect(priorityScore({ severity: 'high', ...base, trafficShare: 0.9 })).toBeGreaterThan(priorityScore({ severity: 'high', ...base, trafficShare: 0.01 }));
    expect(priorityScore({ severity: 'high', ...base, priorityShare: 1 })).toBeGreaterThan(priorityScore({ severity: 'high', ...base }));
    expect(priorityScore({ severity: 'high', urlShare: 1, trafficShare: null, impressionShare: null, priorityShare: 0 })).toBe(70);
    expect(priorityScore({ severity: 'advice', urlShare: 1, trafficShare: 1, impressionShare: 1, priorityShare: 1 })).toBe(0);
    expect(priorityScore({ severity: 'critical', urlShare: 1, trafficShare: 1, impressionShare: 1, priorityShare: 1 })).toBe(100);
  });
});

describe('shared webmaster credentials', () => {
  const accounts = { DATABASE_URL: 'postgres://x', GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's', SESSION_SECRET: 'x'.repeat(32) };
  it('are off when accounts are enabled', () => {
    expect(accessMode({ ...accounts, WEBMASTER_ACCESS_KEY: 'k'.repeat(20) })).toBe('per-user');
    expect(accessMode({ ...accounts, WEBMASTER_PUBLIC: '1' })).toBe('per-user');
    expect(accessAllowed('k'.repeat(20), { ...accounts, WEBMASTER_ACCESS_KEY: 'k'.repeat(20) })).toBe(false);
    expect(accessMode({ ...accounts, WEBMASTER_ACCESS_KEY: 'k'.repeat(20), WEBMASTER_OPERATOR_MODE: '1' })).toBe('key');
    expect(accessMode({ WEBMASTER_ACCESS_KEY: 'k'.repeat(20) })).toBe('key');
  });
});

describe('quotas', () => {
  it('stops at the daily budget', async () => {
    const env = { QUOTA_SERPAPI_DAILY: '2' };
    expect(dailyBudget('serpapi', env)).toBe(2);
    const id = `test-${Math.random()}`;
    await spend('serpapi', id, 2, env);
    await expect(spend('serpapi', id, 1, env)).rejects.toMatchObject({ state: 'quota_exhausted' });
  });
});

describe('Google API errors', () => {
  const run = async (status: number, error: unknown) => {
    const { googleApi } = await import('../lib/integrations/google/http');
    const f = (async () => new Response(JSON.stringify({ error }), { status })) as typeof fetch;
    return googleApi(f, 'https://www.googleapis.com/webmasters/v3/sites', 'token').then(() => null, (e) => e);
  };
  it('names a disabled API, a missing scope, a revoked token and an inaccessible property differently', async () => {
    expect(await run(403, { status: 'PERMISSION_DENIED', message: 'Google Search Console API has not been used in project 1 before or it is disabled.', details: [{ reason: 'SERVICE_DISABLED' }] })).toMatchObject({ state: 'error', reason: 'api_disabled' });
    expect(await run(403, { message: 'Access Not Configured.', errors: [{ reason: 'accessNotConfigured' }] })).toMatchObject({ reason: 'api_disabled' });
    expect(await run(403, { status: 'PERMISSION_DENIED', message: 'Request had insufficient authentication scopes.', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] })).toMatchObject({ state: 'not_authorised', reason: 'permission_denied' });
    expect(await run(401, { status: 'UNAUTHENTICATED', message: 'Request had invalid authentication credentials.' })).toMatchObject({ state: 'not_authorised', reason: 'grant_revoked' });
    expect(await run(403, { message: "User does not have sufficient permission for site 'https://x.example/'." })).toMatchObject({ state: 'not_authorised', reason: 'property_inaccessible' });
    expect(await run(429, { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' })).toMatchObject({ state: 'quota_exhausted' });
    expect(await run(503, { message: 'Backend error' })).toMatchObject({ state: 'temporarily_unavailable' });
  });
  it('uses the required wording when no property covers the site', async () => {
    const { GSC_UNAVAILABLE } = await import('../lib/integrations/providerTypes');
    expect(GSC_UNAVAILABLE).toBe('Google Search Console data is unavailable. Your connected Google account does not have access to a verified Search Console property covering this website. Public technical SEO analysis remains available.');
  });
});

