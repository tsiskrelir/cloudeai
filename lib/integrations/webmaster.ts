// lib/integrations/webmaster.ts
//
// Index status from the site owner's own accounts:
// - Google Search Console, URL Inspection API, through a service account that
//   the owner adds as a user of the Search Console property;
// - Bing Webmaster Tools, JSON API, with the owner's API key.
//
// Off unless the server operator sets the variables. Credentials stay on the
// server and never appear in responses, reports, logs or exports. Search
// Console data is private to the site owner, so the route that calls this
// asks for an access key unless the operator explicitly makes it public
// (see accessAllowed and docs/INTEGRATIONS.md). Read-only scope only.
import { createSign, timingSafeEqual, createHash } from 'node:crypto';
import { hitSharedRateLimit } from '../security/rateLimit';
import { privateCacheGet, privateCacheSet, clearPrivateMemoryCache, hash, type PrivateCacheScope } from './privateCache';
import { accountsStatus } from '../auth/config';

/** Environment variables (process.env, or a plain object in tests). */
type Env = Record<string, string | undefined>;
type Fetcher = typeof fetch;

export type WebmasterSource = 'google-search-console' | 'bing-webmaster-tools';
export const SOURCE_NAME: Record<WebmasterSource, string> = { 'google-search-console': 'Google Search Console', 'bing-webmaster-tools': 'Bing Webmaster Tools' };

/** indexed: the service says the URL is in its index; not-indexed: it says it is not; unknown: it does not say. */
export type IndexVerdict = 'indexed' | 'not-indexed' | 'unknown';

/** One inspection, normalised across both services. */
export interface IndexInspection {
  url: string;
  source: WebmasterSource;
  /** The Search Console property or Bing site the URL was inspected in. */
  property: string;
  verdict: IndexVerdict;
  /** The service's own verdict value, e.g. PASS, NEUTRAL (Search Console only). */
  rawVerdict?: string | null;
  /** As the service reports it, e.g. "Submitted and indexed", "Crawled - currently not indexed". */
  coverageState: string;
  lastCrawl: string | null;
  googleCanonical?: string | null;
  userCanonical?: string | null;
  robotsTxtState?: string | null;
  indexingState?: string | null;
  pageFetchState?: string | null;
  crawledAs?: string | null;
  sitemaps?: string[];
  referringUrls?: string[];
  httpStatus?: number | null;
  discovered?: string | null;
  impressions?: number | null;
  clicks?: number | null;
  /** Search Console's own page for this inspection. */
  link?: string | null;
  inspectedAt: string;
  cached?: boolean;
}

export class WebmasterError extends Error {
  constructor(message: string, readonly status: number, readonly code: 'not-configured' | 'no-property' | 'budget' | 'upstream' | 'auth' = 'upstream') { super(message); }
}

/** The environment variables each integration reads (names only). */
export const WEBMASTER_ENV: Record<WebmasterSource, { required: string[]; optional: string[] }> = {
  'google-search-console': { required: ['GSC_SERVICE_ACCOUNT_JSON'], optional: ['GSC_PROPERTY', 'GSC_DAILY_BUDGET'] },
  'bing-webmaster-tools': { required: ['BING_WEBMASTER_API_KEY'], optional: ['BING_WEBMASTER_SITE', 'BING_DAILY_BUDGET'] },
};

const CACHE_HOURS = 12;
const clampBudget = (v: string | undefined, def: number) => Math.max(0, Math.min(100_000, Number(v) || def));

/* ------------------------------------------------------------------ configuration */

interface ServiceAccount { client_email: string; private_key: string; token_uri?: string }

/** GSC_SERVICE_ACCOUNT_JSON: the key file's JSON, as is or base64 encoded. */
export function serviceAccount(env: Env = process.env): ServiceAccount | null {
  const raw = (env.GSC_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;
  for (const text of [raw, (() => { try { return Buffer.from(raw, 'base64').toString('utf8'); } catch { return ''; } })()]) {
    try {
      const j = JSON.parse(text) as Partial<ServiceAccount>;
      if (typeof j.client_email === 'string' && typeof j.private_key === 'string' && j.private_key.includes('PRIVATE KEY')) {
        return { client_email: j.client_email, private_key: j.private_key.replace(/\\n/g, '\n'), token_uri: j.token_uri };
      }
    } catch { /* try the next form */ }
  }
  return null;
}

const list = (v: string | undefined) => (v || '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);

export type AccessMode = 'key' | 'public' | 'locked' | 'per-user';

export interface WebmasterStatus {
  google: { configured: boolean; account: string | null; pinnedProperties: number; dailyBudget: number };
  bing: { configured: boolean; pinnedSites: number; dailyBudget: number };
  /** key: callers need WEBMASTER_ACCESS_KEY; public: anyone may inspect; locked: configured but no access key set, so nobody can;
   *  per-user: accounts are enabled, so every user connects their own Search Console / Bing in a project and the shared operator credentials are off. */
  access: AccessMode;
  cacheHours: number;
}

export function accessMode(env: Env = process.env): AccessMode {
  // With sign-in enabled the tool is multi-user: a shared password would give
  // every visitor the operator's private Search Console data. Operators who
  // really want both must opt in with WEBMASTER_OPERATOR_MODE=1.
  if (accountsStatus(env).enabled && env.WEBMASTER_OPERATOR_MODE !== '1') return 'per-user';
  if (env.WEBMASTER_PUBLIC === '1') return 'public';
  return (env.WEBMASTER_ACCESS_KEY || '').trim().length >= 16 ? 'key' : 'locked';
}

/** Status for the browser and the health endpoint: never a secret value. The service account's e-mail is shown so the owner knows whom to add in Search Console. */
export function webmasterStatus(env: Env = process.env): WebmasterStatus {
  const sa = serviceAccount(env);
  return {
    google: { configured: !!sa, account: sa?.client_email ?? null, pinnedProperties: list(env.GSC_PROPERTY).length, dailyBudget: clampBudget(env.GSC_DAILY_BUDGET, 2000) },
    bing: { configured: !!(env.BING_WEBMASTER_API_KEY || '').trim(), pinnedSites: list(env.BING_WEBMASTER_SITE).length, dailyBudget: clampBudget(env.BING_DAILY_BUDGET, 1000) },
    access: accessMode(env),
    cacheHours: CACHE_HOURS,
  };
}

/** Whether a caller may inspect: the access key in constant time, or an explicitly public setup. */
export function accessAllowed(given: string | null | undefined, env: Env = process.env): boolean {
  const mode = accessMode(env);
  if (mode === 'public') return true;
  if (mode === 'locked' || mode === 'per-user' || !given) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update((env.WEBMASTER_ACCESS_KEY || '').trim()).digest();
  return timingSafeEqual(a, b);
}

/* ------------------------------------------------------------------ cache */

/** Operator (private-installation) mode: one workspace, one connection per credential identity. */
const OPERATOR = 'operator';
const scopeOf = (provider: string, connection: string, property: string, resource: string, params?: PrivateCacheScope['params']): PrivateCacheScope =>
  ({ provider, workspace: OPERATOR, connection, property, resource, params });

/** Test hook. */
export function clearWebmasterCache() { clearPrivateMemoryCache(); tokens.clear(); }

/* ------------------------------------------------------------------ properties */

const norm = (u: string) => { try { const x = new URL(u); return `${x.protocol}//${x.host.toLowerCase()}${x.pathname}`; } catch { return u; } };

/**
 * The most specific property that covers `url`: the longest URL-prefix
 * property it starts with, else a domain property (sc-domain:) for its host
 * or a parent domain.
 */
export function pickProperty(url: string, properties: string[]): string | null {
  let host: string;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  const target = norm(url);
  const prefixes = properties.filter((p) => /^https?:\/\//i.test(p) && target.startsWith(norm(p))).sort((a, b) => b.length - a.length);
  if (prefixes.length) return prefixes[0];
  const domains = properties.filter((p) => p.startsWith('sc-domain:')).map((p) => [p, p.slice(10).toLowerCase()] as const)
    .filter(([, d]) => host === d || host.endsWith(`.${d}`)).sort((a, b) => b[1].length - a[1].length);
  return domains[0]?.[0] ?? null;
}

/* ------------------------------------------------------------------ Google */

const tokens = new Map<string, { token: string; until: number }>();
const b64url = (s: string | Buffer) => Buffer.from(s).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

async function googleToken(sa: ServiceAccount, fetcher: Fetcher): Promise<string> {
  const hit = tokens.get(sa.client_email);
  if (hit && hit.until > Date.now()) return hit.token;
  const now = Math.floor(Date.now() / 1000);
  const aud = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/webmasters.readonly', aud, iat: now, exp: now + 3600 }))}`;
  let signature: string;
  try { signature = b64url(createSign('RSA-SHA256').update(unsigned).sign(sa.private_key)); } catch { throw new WebmasterError('The Search Console service account key could not be used. Check GSC_SERVICE_ACCOUNT_JSON.', 500, 'auth'); }
  let res: Response;
  try {
    res = await fetcher(aud, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }), signal: AbortSignal.timeout(15_000) });
  } catch { throw new WebmasterError('Google sign-in did not answer.', 502); }
  const data = await res.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !data.access_token) throw new WebmasterError(`Google refused the service account (${data.error_description || `HTTP ${res.status}`}).`, 502, 'auth');
  tokens.set(sa.client_email, { token: data.access_token, until: Date.now() + Math.max(60, (data.expires_in ?? 3600) - 120) * 1000 });
  return data.access_token;
}

async function googleJson<T>(fetcher: Fetcher, url: string, token: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetcher(url, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20_000) });
  } catch { throw new WebmasterError('Search Console did not answer.', 502); }
  const data = await res.json().catch(() => ({})) as T & { error?: { message?: string } };
  if (!res.ok) {
    const msg = data.error?.message ? data.error.message.slice(0, 300) : `HTTP ${res.status}`;
    throw new WebmasterError(`Search Console answered: ${msg}`, res.status === 429 ? 429 : 502, res.status === 403 ? 'no-property' : 'upstream');
  }
  return data;
}

async function googleProperties(sa: ServiceAccount, token: string, fetcher: Fetcher, env: Env): Promise<string[]> {
  const pinned = list(env.GSC_PROPERTY);
  if (pinned.length) return pinned;
  const key = scopeOf('gsc', `sa:${hash(sa.client_email)}`, '', '', { call: 'sites.list' });
  const hit = await privateCacheGet<string[]>(key);
  if (hit) return hit;
  const data = await googleJson<{ siteEntry?: { siteUrl?: string; permissionLevel?: string }[] }>(fetcher, 'https://www.googleapis.com/webmasters/v3/sites', token);
  const sites = (data.siteEntry ?? []).filter((s) => s.siteUrl && s.permissionLevel !== 'siteUnverifiedUser').map((s) => s.siteUrl!);
  await privateCacheSet(key, sites, 3600);
  return sites;
}

interface InspectionResponse {
  inspectionResult?: {
    inspectionResultLink?: string;
    indexStatusResult?: {
      verdict?: string; coverageState?: string; robotsTxtState?: string; indexingState?: string; lastCrawlTime?: string; pageFetchState?: string;
      googleCanonical?: string; userCanonical?: string; crawledAs?: string; sitemap?: string[]; referringUrls?: string[];
    };
  };
}

/**
 * Maps the URL Inspection verdict (official Verdict enum): PASS = valid (in
 * the index); FAIL = error or invalid and NEUTRAL = excluded (not in the
 * index); PARTIAL is reserved and no longer used, and VERDICT_UNSPECIFIED
 * says nothing: both stay "unknown", never "indexed".
 */
export function fromGoogle(url: string, property: string, data: InspectionResponse): IndexInspection {
  const r = data.inspectionResult?.indexStatusResult ?? {};
  const verdict: IndexVerdict = r.verdict === 'PASS' ? 'indexed' : r.verdict === 'FAIL' || r.verdict === 'NEUTRAL' ? 'not-indexed' : 'unknown';
  return {
    url, source: 'google-search-console', property, verdict, rawVerdict: r.verdict ?? null,
    coverageState: r.coverageState || (verdict === 'indexed' ? 'Indexed' : r.verdict === 'PARTIAL' ? 'Partial verdict (reserved by Google, not a confirmed index state)' : 'No coverage state given'),
    lastCrawl: r.lastCrawlTime && !r.lastCrawlTime.startsWith('1970') ? r.lastCrawlTime : null,
    googleCanonical: r.googleCanonical ?? null, userCanonical: r.userCanonical ?? null,
    robotsTxtState: r.robotsTxtState ?? null, indexingState: r.indexingState ?? null, pageFetchState: r.pageFetchState ?? null, crawledAs: r.crawledAs ?? null,
    sitemaps: (r.sitemap ?? []).slice(0, 20), referringUrls: (r.referringUrls ?? []).slice(0, 20),
    link: data.inspectionResult?.inspectionResultLink ?? null,
    inspectedAt: new Date().toISOString(),
  };
}

export async function inspectGoogle(url: string, fetcher: Fetcher = fetch, env: Env = process.env): Promise<IndexInspection> {
  const sa = serviceAccount(env);
  if (!sa) throw new WebmasterError('Google Search Console is not set up on this server.', 501, 'not-configured');
  const token = await googleToken(sa, fetcher);
  const property = pickProperty(url, await googleProperties(sa, token, fetcher, env));
  if (!property) throw new WebmasterError(`No Search Console property covers this URL. Add ${sa.client_email} as a user of the property in Search Console.`, 404, 'no-property');
  // Keyed by credential identity, property, URL and request parameters; read only after the property was confirmed accessible.
  const cacheKey = scopeOf('gsc', `sa:${hash(sa.client_email)}`, property, url, { call: 'urlInspection.index.inspect', languageCode: 'en-US' });
  const hit = await privateCacheGet<IndexInspection>(cacheKey);
  if (hit) return { ...hit, cached: true };
  const day = new Date().toISOString().slice(0, 10);
  const budget = webmasterStatus(env).google.dailyBudget;
  if (!(await hitSharedRateLimit(`gsc-budget:${day}:${property}`, budget, 86_400_000))) throw new WebmasterError(`The daily budget of ${budget} inspections for ${property} is used up (Google allows 2,000 a day per property).`, 429, 'budget');
  const data = await googleJson<InspectionResponse>(fetcher, 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', token, { inspectionUrl: url, siteUrl: property, languageCode: 'en-US' });
  const result = fromGoogle(url, property, data);
  await privateCacheSet(cacheKey, result, CACHE_HOURS * 3600);
  return result;
}

/* ------------------------------------------------------------------ Bing */

/** "/Date(1316213995266-0700)/" → ISO time; null for missing or placeholder dates. */
export function bingDate(v: unknown): string | null {
  const m = typeof v === 'string' ? v.match(/\/Date\((-?\d+)(?:[+-]\d{4})?\)\//) : null;
  if (!m) return null;
  const ms = Number(m[1]);
  return Number.isFinite(ms) && ms > 86_400_000 ? new Date(ms).toISOString() : null;
}

async function bingCall<T>(fetcher: Fetcher, method: string, params: Record<string, string>, env: Env): Promise<T> {
  const q = new URLSearchParams({ ...params, apikey: (env.BING_WEBMASTER_API_KEY || '').trim() });
  let res: Response;
  try {
    res = await fetcher(`https://ssl.bing.com/webmaster/api.svc/json/${method}?${q}`, { headers: { Accept: 'application/json', 'Content-Type': 'application/json; charset=utf-8' }, signal: AbortSignal.timeout(20_000) });
  } catch { throw new WebmasterError('Bing Webmaster Tools did not answer.', 502); }
  const data = await res.json().catch(() => ({})) as { d?: T; ErrorCode?: number | string; Message?: string };
  if (!res.ok || data.ErrorCode !== undefined) {
    const raw = (data.Message || `HTTP ${res.status}`).replace(/^ERROR!+\s*/i, '').slice(0, 300);
    const msg = /InvalidApiKey/i.test(raw) ? 'the API key was rejected (InvalidApiKey). Check BING_WEBMASTER_API_KEY.' : raw;
    throw new WebmasterError(`Bing Webmaster Tools answered: ${msg}`, res.status === 401 || res.status === 403 ? 502 : res.status === 429 ? 429 : 502, res.status === 401 || /api ?key|unauthori/i.test(msg) ? 'auth' : 'upstream');
  }
  return data.d as T;
}

async function bingSites(fetcher: Fetcher, env: Env): Promise<string[]> {
  const pinned = list(env.BING_WEBMASTER_SITE);
  if (pinned.length) return pinned;
  const key = scopeOf('bing', `key:${hash(env.BING_WEBMASTER_API_KEY || '')}`, '', '', { call: 'GetUserSites' });
  const hit = await privateCacheGet<string[]>(key);
  if (hit) return hit;
  const sites = (await bingCall<{ Url?: string; IsVerified?: boolean }[]>(fetcher, 'GetUserSites', {}, env) ?? []).filter((s) => s.Url && s.IsVerified).map((s) => s.Url!);
  await privateCacheSet(key, sites, 3600);
  return sites;
}

/** Bing sites are URLs; www and non-www are separate sites, http and https may be registered either way. */
export function pickBingSite(url: string, sites: string[]): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const matches = sites.filter((s) => { try { const x = new URL(s); return x.hostname.toLowerCase() === u.hostname.toLowerCase() && u.pathname.startsWith(x.pathname); } catch { return false; } })
    .sort((a, b) => (Number(new URL(b).protocol === u.protocol) - Number(new URL(a).protocol === u.protocol)) || b.length - a.length);
  return matches[0] ?? null;
}

interface BingUrlInfo { HttpStatus?: number; LastCrawledDate?: string; DiscoveryDate?: string; DocumentSize?: number; IsPage?: boolean }
interface BingTraffic { Impressions?: number; Clicks?: number }

/**
 * Bing's API has no "indexed" flag. Impressions prove the URL is in the
 * index; crawl and discovery dates only say Bing knows it. Nothing else is
 * claimed.
 */
export function fromBing(url: string, site: string, info: BingUrlInfo | null, traffic: BingTraffic | null): IndexInspection {
  const lastCrawl = bingDate(info?.LastCrawledDate);
  const discovered = bingDate(info?.DiscoveryDate);
  const impressions = typeof traffic?.Impressions === 'number' ? traffic.Impressions : null;
  const clicks = typeof traffic?.Clicks === 'number' ? traffic.Clicks : null;
  const http = info?.HttpStatus ? info.HttpStatus : null;
  const verdict: IndexVerdict = impressions && impressions > 0 ? 'indexed' : 'unknown';
  const coverageState = verdict === 'indexed'
    ? `Shown in Bing results (${impressions!.toLocaleString('en')} impressions)`
    : lastCrawl ? `Crawled by Bing${http ? ` (HTTP ${http})` : ''}, no search impressions recorded`
      : discovered ? 'Known to Bing, not crawled yet'
        : 'Bing Webmaster Tools has no data for this URL';
  return { url, source: 'bing-webmaster-tools', property: site, verdict, coverageState, lastCrawl, discovered, httpStatus: http, impressions, clicks, inspectedAt: new Date().toISOString() };
}

export async function inspectBing(url: string, fetcher: Fetcher = fetch, env: Env = process.env): Promise<IndexInspection> {
  if (!(env.BING_WEBMASTER_API_KEY || '').trim()) throw new WebmasterError('Bing Webmaster Tools is not set up on this server.', 501, 'not-configured');
  const site = pickBingSite(url, await bingSites(fetcher, env));
  if (!site) throw new WebmasterError('No verified Bing Webmaster Tools site covers this URL.', 404, 'no-property');
  const cacheKey = scopeOf('bing', `key:${hash(env.BING_WEBMASTER_API_KEY || '')}`, site, url, { call: 'GetUrlInfo+GetUrlTrafficInfo' });
  const hit = await privateCacheGet<IndexInspection>(cacheKey);
  if (hit) return { ...hit, cached: true };
  const day = new Date().toISOString().slice(0, 10);
  const budget = webmasterStatus(env).bing.dailyBudget;
  if (!(await hitSharedRateLimit(`bing-budget:${day}`, budget, 86_400_000))) throw new WebmasterError(`The daily budget of ${budget} Bing inspections is used up.`, 429, 'budget');
  // Either call may fail for a URL Bing does not know; only when both fail is the answer an error.
  const [a, b] = await Promise.allSettled([
    bingCall<BingUrlInfo>(fetcher, 'GetUrlInfo', { siteUrl: site, url }, env),
    bingCall<BingTraffic>(fetcher, 'GetUrlTrafficInfo', { siteUrl: site, url }, env),
  ]);
  for (const r of [a, b]) if (r.status === 'rejected' && r.reason instanceof WebmasterError && r.reason.code === 'auth') throw r.reason;
  if (a.status === 'rejected' && b.status === 'rejected') throw a.reason;
  const info = a.status === 'fulfilled' ? a.value ?? null : null;
  const traffic = b.status === 'fulfilled' ? b.value ?? null : null;
  const result = fromBing(url, site, info, traffic);
  await privateCacheSet(cacheKey, result, CACHE_HOURS * 3600);
  return result;
}
