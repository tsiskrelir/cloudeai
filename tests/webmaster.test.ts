import { describe, it, expect, beforeEach } from 'vitest';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { accessAllowed, bingDate, clearWebmasterCache, fromBing, fromGoogle, inspectBing, inspectGoogle, pickBingSite, pickProperty, serviceAccount, webmasterStatus } from '../lib/integrations/webmaster';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const SA = JSON.stringify({ type: 'service_account', client_email: 'audit@proj.iam.gserviceaccount.com', private_key: pem });

type Call = { url: string; init?: RequestInit };
function fake(routes: Record<string, (c: Call) => { status?: number; body: unknown }>) {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) throw new Error(`unexpected ${url}`);
    const r = routes[key]({ url, init });
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { f, calls };
}

beforeEach(() => clearWebmasterCache());

describe('configuration and access', () => {
  it('reads the service account as JSON or base64 and never reports secrets', () => {
    expect(serviceAccount({ GSC_SERVICE_ACCOUNT_JSON: SA })?.client_email).toBe('audit@proj.iam.gserviceaccount.com');
    expect(serviceAccount({ GSC_SERVICE_ACCOUNT_JSON: Buffer.from(SA).toString('base64') })?.client_email).toBe('audit@proj.iam.gserviceaccount.com');
    expect(serviceAccount({ GSC_SERVICE_ACCOUNT_JSON: '{"client_email":"x"}' })).toBeNull();
    const s = webmasterStatus({ GSC_SERVICE_ACCOUNT_JSON: SA, BING_WEBMASTER_API_KEY: 'bing-secret-value', WEBMASTER_ACCESS_KEY: 'a-long-access-key-123' });
    expect(s.google.configured && s.bing.configured).toBe(true);
    expect(s.access).toBe('key');
    expect(JSON.stringify(s)).not.toMatch(/PRIVATE KEY|bing-secret-value|a-long-access-key/);
  });

  it('is locked without an access key, and accepts only the right key', () => {
    expect(accessAllowed('anything', {})).toBe(false);
    expect(webmasterStatus({ WEBMASTER_ACCESS_KEY: 'short' }).access).toBe('locked');
    const env = { WEBMASTER_ACCESS_KEY: 'a-long-access-key-123' };
    expect(accessAllowed('a-long-access-key-123', env)).toBe(true);
    expect(accessAllowed('a-long-access-key-124', env)).toBe(false);
    expect(accessAllowed(null, env)).toBe(false);
    expect(accessAllowed(null, { WEBMASTER_PUBLIC: '1' })).toBe(true);
  });
});

describe('property matching', () => {
  const props = ['sc-domain:example.com', 'https://www.example.com/', 'https://www.example.com/en/', 'http://other.example/'];
  it('prefers the longest URL-prefix property, then a domain property', () => {
    expect(pickProperty('https://www.example.com/en/page', props)).toBe('https://www.example.com/en/');
    expect(pickProperty('https://www.example.com/de/', props)).toBe('https://www.example.com/');
    expect(pickProperty('https://shop.example.com/x', props)).toBe('sc-domain:example.com');
    expect(pickProperty('https://notexample.com/', props)).toBeNull();
    expect(pickProperty('https://other.example/', props)).toBeNull();
  });
  it('matches Bing sites by host and path, preferring the same scheme', () => {
    const sites = ['http://www.example.com/', 'https://www.example.com/', 'https://example.com/'];
    expect(pickBingSite('https://www.example.com/a', sites)).toBe('https://www.example.com/');
    expect(pickBingSite('https://example.com/a', sites)).toBe('https://example.com/');
    expect(pickBingSite('https://blog.example.com/', sites)).toBeNull();
  });
});

describe('mapping', () => {
  it('maps URL Inspection verdicts', () => {
    const r = fromGoogle('https://x.example/a', 'sc-domain:x.example', { inspectionResult: { inspectionResultLink: 'https://search.google.com/x', indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed', lastCrawlTime: '2026-12-01T10:00:00Z', googleCanonical: 'https://x.example/a', userCanonical: 'https://x.example/a' } } });
    expect(r.verdict).toBe('indexed');
    expect(r.link).toBe('https://search.google.com/x');
    expect(fromGoogle('u', 'p', { inspectionResult: { indexStatusResult: { verdict: 'NEUTRAL', coverageState: 'Crawled - currently not indexed' } } }).verdict).toBe('not-indexed');
    // PARTIAL is reserved and no longer used by Google: never treated as indexed.
    expect(fromGoogle('u', 'p', { inspectionResult: { indexStatusResult: { verdict: 'PARTIAL' } } })).toMatchObject({ verdict: 'unknown', rawVerdict: 'PARTIAL' });
    expect(fromGoogle('u', 'p', { inspectionResult: { indexStatusResult: { verdict: 'FAIL', coverageState: 'Server error (5xx)' } } }).verdict).toBe('not-indexed');
    expect(fromGoogle('u', 'p', { inspectionResult: { indexStatusResult: { verdict: 'VERDICT_UNSPECIFIED', lastCrawlTime: '1970-01-01T00:00:00Z' } } })).toMatchObject({ verdict: 'unknown', lastCrawl: null });
  });
  it('claims Bing indexing only from impressions', () => {
    expect(bingDate('/Date(1316213995266-0700)/')).toBe('2011-09-16T22:59:55.266Z');
    expect(bingDate('/Date(-62135568000000)/')).toBeNull();
    expect(fromBing('u', 's', { HttpStatus: 200, LastCrawledDate: '/Date(1316213995266)/' }, { Impressions: 12, Clicks: 1 }).verdict).toBe('indexed');
    const crawled = fromBing('u', 's', { HttpStatus: 200, LastCrawledDate: '/Date(1316213995266)/' }, { Impressions: 0 });
    expect(crawled.verdict).toBe('unknown');
    expect(crawled.coverageState).toMatch(/Crawled by Bing \(HTTP 200\)/);
    expect(fromBing('u', 's', null, null).coverageState).toMatch(/no data/);
  });
});

describe('inspection calls', () => {
  it('signs a read-only token, finds the property and inspects; the second call is cached', async () => {
    const { f, calls } = fake({
      'oauth2.googleapis.com/token': ({ init }) => {
        const assertion = new URLSearchParams(String(init?.body)).get('assertion')!;
        const [h, p, sig] = assertion.split('.');
        const ok = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(sig.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
        const claims = JSON.parse(Buffer.from(p, 'base64').toString());
        return ok && claims.scope === 'https://www.googleapis.com/auth/webmasters.readonly' ? { body: { access_token: 'tok', expires_in: 3600 } } : { status: 400, body: { error_description: 'bad' } };
      },
      'webmasters/v3/sites': () => ({ body: { siteEntry: [{ siteUrl: 'sc-domain:x.example', permissionLevel: 'siteFullUser' }, { siteUrl: 'https://y.example/', permissionLevel: 'siteUnverifiedUser' }] } }),
      'urlInspection/index:inspect': ({ init }) => {
        const b = JSON.parse(String(init?.body));
        return { body: { inspectionResult: { indexStatusResult: { verdict: b.siteUrl === 'sc-domain:x.example' ? 'PASS' : 'FAIL', coverageState: 'Submitted and indexed' } } } };
      },
    });
    const env = { GSC_SERVICE_ACCOUNT_JSON: SA };
    const r = await inspectGoogle('https://www.x.example/a', f, env);
    expect(r).toMatchObject({ verdict: 'indexed', property: 'sc-domain:x.example' });
    expect(calls.find((c) => c.url.includes('index:inspect'))?.init?.headers).toMatchObject({ Authorization: 'Bearer tok' });
    expect((await inspectGoogle('https://www.x.example/a', f, env)).cached).toBe(true);
    await expect(inspectGoogle('https://y.example/', f, env)).rejects.toThrow(/No Search Console property/);
  });

  it('reports Search Console errors without leaking credentials', async () => {
    const { f } = fake({
      'oauth2.googleapis.com/token': () => ({ body: { access_token: 'tok', expires_in: 3600 } }),
      'urlInspection/index:inspect': () => ({ status: 403, body: { error: { message: "User does not have sufficient permission for site 'sc-domain:x.example'." } } }),
    });
    const err = await inspectGoogle('https://x.example/', f, { GSC_SERVICE_ACCOUNT_JSON: SA, GSC_PROPERTY: 'sc-domain:x.example' }).catch((e) => e);
    expect(err.message).toMatch(/sufficient permission/);
    expect(err.message).not.toMatch(/PRIVATE KEY|tok/);
  });

  it('inspects Bing with the verified site and the key in the query only', async () => {
    const { f, calls } = fake({
      GetUserSites: () => ({ body: { d: [{ Url: 'https://x.example/', IsVerified: true }, { Url: 'https://y.example/', IsVerified: false }] } }),
      GetUrlInfo: () => ({ body: { d: { HttpStatus: 200, LastCrawledDate: '/Date(1765000000000)/', DiscoveryDate: '/Date(1760000000000)/' } } }),
      GetUrlTrafficInfo: () => ({ body: { d: { Impressions: 0, Clicks: 0 } } }),
    });
    const env = { BING_WEBMASTER_API_KEY: 'bingkey' };
    const r = await inspectBing('https://x.example/a', f, env);
    expect(r).toMatchObject({ verdict: 'unknown', property: 'https://x.example/', httpStatus: 200 });
    expect(calls.every((c) => c.url.startsWith('https://ssl.bing.com/webmaster/api.svc/json/'))).toBe(true);
    expect(JSON.stringify(r)).not.toContain('bingkey');
    await expect(inspectBing('https://y.example/', f, env)).rejects.toThrow(/No verified Bing/);
  });

  it('turns a Bing error on both calls into an error, not "no data"', async () => {
    const { f } = fake({
      GetUrlInfo: () => ({ status: 500, body: { ErrorCode: 1, Message: 'InternalError' } }),
      GetUrlTrafficInfo: () => ({ status: 500, body: { ErrorCode: 1, Message: 'InternalError' } }),
    });
    await expect(inspectBing('https://x.example/', f, { BING_WEBMASTER_API_KEY: 'k', BING_WEBMASTER_SITE: 'https://x.example/' })).rejects.toThrow(/InternalError/);
  });
});
