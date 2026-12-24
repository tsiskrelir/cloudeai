// lib/integrations/dataforseo/client.ts
//
// DataForSEO v3 (docs.dataforseo.com): HTTP Basic auth with the API login and
// API password, POST bodies as an array with one task, responses in an
// envelope { status_code, tasks: [{ status_code, cost, result }] }. 20000 is
// success; the other codes are mapped by range: 40100 credentials, 40104/40201/
// 40204/40207 account access, 40200/40203/40210 balance or cost limit, 40202/
// 40205/40206/40209 rate limits, 404xx no data, 405xx invalid parameters,
// 5xxxx provider errors. Every call costs money on the user's account, so the
// callers count each request against a daily budget first (quotas.ts).
import { aiFromDfs, type AiOverview } from '../serp/aiOverview';
import { ProviderError } from '../providerTypes';
import type { Fetcher } from '../google/http';

export const DFS_BASE = 'https://api.dataforseo.com/v3/';

export interface DfsCredentials { login: string; password: string }

/** The stored secret is "login:password"; the password may itself contain colons. */
export function parseCredentials(secret: string): DfsCredentials {
  const i = secret.indexOf(':');
  if (i <= 0) throw new ProviderError('error', 'The stored DataForSEO credentials are malformed.');
  return { login: secret.slice(0, i), password: secret.slice(i + 1) };
}

export function mapDfsStatus(code: number, message: string): ProviderError | null {
  if (code === 20000 || code === 20100) return null;
  const msg = `DataForSEO: ${message || `status ${code}`}`;
  if (code === 40100 || code === 40104 || code === 40201 || code === 40204 || code === 40207 || code === 40208) return new ProviderError('not_authorised', msg);
  if (code === 40200 || code === 40203 || code === 40210) return new ProviderError('quota_exhausted', msg);
  if (code === 40202 || code === 40205 || code === 40206 || code === 40209) return new ProviderError('temporarily_unavailable', msg);
  if (code === 40102 || (code >= 40400 && code < 40500)) return new ProviderError('partial', msg);
  if (code >= 40500 && code < 40600) return new ProviderError('error', msg);
  if (code >= 50000) return new ProviderError('temporarily_unavailable', msg);
  return new ProviderError('error', msg);
}

export interface DfsResponse<T> { result: T[]; cost: number }

export async function dfsCall<T>(fetcher: Fetcher, creds: DfsCredentials, path: string, task?: Record<string, unknown>): Promise<DfsResponse<T>> {
  const auth = 'Basic ' + Buffer.from(`${creds.login}:${creds.password}`).toString('base64');
  let res: Response;
  try {
    res = await fetcher(DFS_BASE + path, {
      method: task ? 'POST' : 'GET',
      headers: { Authorization: auth, ...(task ? { 'Content-Type': 'application/json' } : {}) },
      ...(task ? { body: JSON.stringify([task]) } : {}),
      signal: AbortSignal.timeout(55_000),
    });
  } catch (e) {
    throw new ProviderError('temporarily_unavailable', `DataForSEO could not be reached: ${e instanceof Error ? e.message : 'network error'}`);
  }
  if (res.status === 401) throw new ProviderError('not_authorised', 'DataForSEO did not accept the API login and password.', 401);
  if (res.status === 402) throw new ProviderError('quota_exhausted', 'DataForSEO: payment required (balance too low).', 402);
  if (res.status >= 500) throw new ProviderError('temporarily_unavailable', `DataForSEO answered HTTP ${res.status}.`, res.status);
  const data = await res.json().catch(() => null) as { status_code?: number; status_message?: string; cost?: number; tasks?: { status_code?: number; status_message?: string; cost?: number; result?: T[] | null }[] } | null;
  if (!data) throw new ProviderError('error', `DataForSEO answered HTTP ${res.status} without JSON.`, res.status);
  const top = mapDfsStatus(Number(data.status_code), String(data.status_message ?? ''));
  if (top) throw top;
  const t = data.tasks?.[0];
  if (!t) throw new ProviderError('error', 'DataForSEO returned no task.');
  const err = mapDfsStatus(Number(t.status_code), String(t.status_message ?? ''));
  if (err && err.state !== 'partial') throw err;
  return { result: t.result ?? [], cost: Number(t.cost ?? data.cost ?? 0) || 0 };
}

/* ---------------- account ---------------- */

export async function dfsBalance(fetcher: Fetcher, creds: DfsCredentials): Promise<{ balance: number | null; login: string }> {
  const r = await dfsCall<{ login?: string; money?: { balance?: number } }>(fetcher, creds, 'appendix/user_data');
  return { balance: typeof r.result[0]?.money?.balance === 'number' ? r.result[0].money.balance : null, login: r.result[0]?.login ?? creds.login };
}

/* ---------------- backlinks ---------------- */

export interface DfsSummary {
  backlinks: number; referringDomains: number; referringMainDomains: number; referringIps: number; brokenBacklinks: number; brokenPages: number;
  referringDomainsNofollow: number; rank: number | null; firstSeen: string | null;
}

export async function backlinkSummary(fetcher: Fetcher, creds: DfsCredentials, target: string): Promise<{ summary: DfsSummary; cost: number }> {
  const r = await dfsCall<Record<string, unknown>>(fetcher, creds, 'backlinks/summary/live', { target, include_subdomains: true, rank_scale: 'one_hundred' });
  const s = r.result[0] ?? {};
  const n = (k: string) => (typeof s[k] === 'number' ? (s[k] as number) : 0);
  return {
    summary: { backlinks: n('backlinks'), referringDomains: n('referring_domains'), referringMainDomains: n('referring_main_domains'), referringIps: n('referring_ips'), brokenBacklinks: n('broken_backlinks'), brokenPages: n('broken_pages'), referringDomainsNofollow: n('referring_domains_nofollow'), rank: typeof s.rank === 'number' ? s.rank : null, firstSeen: typeof s.first_seen === 'string' ? s.first_seen : null },
    cost: r.cost,
  };
}

export interface DfsBacklink {
  url_from: string; url_to: string; domain_from?: string; anchor?: string | null; dofollow?: boolean; item_type?: string; attributes?: string[] | null;
  first_seen?: string | null; last_seen?: string | null; is_lost?: boolean; is_new?: boolean; is_broken?: boolean; url_to_status_code?: number | null;
  domain_from_rank?: number | null; page_from_rank?: number | null; alt?: string | null;
}

/** Up to `max` backlinks (live and lost), newest first, 1,000 per request. */
export async function backlinkList(fetcher: Fetcher, creds: DfsCredentials, target: string, max: number, beforeEach: () => Promise<void>): Promise<{ items: DfsBacklink[]; total: number; cost: number }> {
  const items: DfsBacklink[] = [];
  let total = 0, cost = 0;
  for (let offset = 0; offset < max; offset += 1000) {
    await beforeEach();
    const r = await dfsCall<{ total_count?: number; items?: DfsBacklink[] | null }>(fetcher, creds, 'backlinks/backlinks/live', {
      target, mode: 'as_is', backlinks_status_type: 'all', include_subdomains: true, limit: Math.min(1000, max - offset), offset, rank_scale: 'one_hundred', order_by: ['first_seen,desc'],
    });
    cost += r.cost;
    total = r.result[0]?.total_count ?? total;
    const page = r.result[0]?.items ?? [];
    items.push(...page);
    if (page.length < 1000 || items.length >= total) break;
  }
  return { items, total, cost };
}

/** One referring domain that links to competitors (and, by the request, not to the site). */
export interface LinkGapDomain { domain: string; competitors: { target: string; backlinks: number; firstSeen: string | null }[]; rank: number | null }

/**
 * Referring domains that link to at least one of `targets` and to none of
 * `exclude` (DataForSEO backlinks/domain_intersection, "partial" mode). Each
 * item is a linking domain, with one entry per target it links to.
 */
export async function domainIntersection(fetcher: Fetcher, creds: DfsCredentials, targets: string[], exclude: string[], limit: number): Promise<{ items: LinkGapDomain[]; total: number; cost: number }> {
  const t = targets.slice(0, 20);
  const r = await dfsCall<{ total_count?: number; items?: { domain_intersection?: Record<string, Record<string, unknown> | null> | null }[] | null }>(fetcher, creds, 'backlinks/domain_intersection/live', {
    targets: Object.fromEntries(t.map((d, i) => [String(i + 1), d])), exclude_targets: exclude.slice(0, 10), intersection_mode: 'partial',
    include_subdomains: true, exclude_internal_backlinks: true, backlinks_status_type: 'live', rank_scale: 'one_hundred', limit: Math.max(1, Math.min(1000, limit)), order_by: ['1.backlinks,desc'],
  });
  const items: LinkGapDomain[] = [];
  for (const it of r.result[0]?.items ?? []) {
    const di = it?.domain_intersection;
    if (!di || typeof di !== 'object') continue;
    let domain = '', rank: number | null = null;
    const competitors: LinkGapDomain['competitors'] = [];
    for (const [k, v] of Object.entries(di)) {
      const i = Number(k) - 1;
      if (!v || typeof v !== 'object' || !t[i]) continue;
      const links = typeof v.backlinks === 'number' ? v.backlinks : 0;
      if (typeof v.target === 'string' && !domain) domain = v.target;
      if (typeof v.rank === 'number') rank = Math.max(rank ?? 0, v.rank);
      if (links > 0) competitors.push({ target: t[i], backlinks: links, firstSeen: typeof v.first_seen === 'string' ? v.first_seen : null });
    }
    if (domain && competitors.length) items.push({ domain: domain.toLowerCase(), competitors, rank });
  }
  items.sort((a, b) => b.competitors.length - a.competitors.length || (b.rank ?? 0) - (a.rank ?? 0) || a.domain.localeCompare(b.domain));
  return { items, total: r.result[0]?.total_count ?? items.length, cost: r.cost };
}

/* ---------------- SERP ---------------- */

export interface SerpQuery { keyword: string; country: string; language: string; location: string; device: 'desktop' | 'mobile' }
export interface SerpItem { position: number; url: string; domain: string; title: string }
export interface SerpPage { items: SerpItem[]; features: string[]; cost: number; checkedAt: string }

/** Top 100 organic results for the location given, or else for the country (by its name, which location_name accepts). */
export async function dfsSerp(fetcher: Fetcher, creds: DfsCredentials, q: SerpQuery): Promise<SerpPage> {
  const task: Record<string, unknown> = { keyword: q.keyword, language_code: q.language || 'en', device: q.device, depth: 100 };
  if (q.location) task.location_name = q.location;
  else task.location_name = COUNTRY_NAME[q.country.toUpperCase()] ?? 'United States';
  const r = await dfsCall<{ items?: { type: string; rank_group?: number; url?: string; domain?: string; title?: string }[] | null; item_types?: string[] }>(fetcher, creds, 'serp/google/organic/live/advanced', task);
  const res = r.result[0] ?? {};
  const items = (res.items ?? []).filter((i) => i.type === 'organic' && i.url).map((i) => ({ position: i.rank_group ?? 0, url: i.url!, domain: (i.domain ?? '').toLowerCase(), title: i.title ?? '' }));
  return { items, features: (res.item_types ?? []).filter((t) => t !== 'organic'), cost: r.cost, checkedAt: new Date().toISOString() };
}

/** The AI Overview of one Google result page (first page only, to keep the cost down). */
export async function dfsAiOverview(fetcher: Fetcher, creds: DfsCredentials, q: SerpQuery): Promise<{ ai: AiOverview; cost: number }> {
  const task: Record<string, unknown> = { keyword: q.keyword, language_code: q.language || 'en', device: q.device, depth: 10 };
  task.location_name = q.location || (COUNTRY_NAME[q.country.toUpperCase()] ?? 'United States');
  const r = await dfsCall<{ items?: Parameters<typeof aiFromDfs>[0] }>(fetcher, creds, 'serp/google/organic/live/advanced', task);
  return { ai: aiFromDfs(r.result[0]?.items), cost: r.cost };
}

/** DataForSEO location names for countries (location_name accepts the country name). */
export const COUNTRY_NAME: Record<string, string> = {
  US: 'United States', GB: 'United Kingdom', DE: 'Germany', AT: 'Austria', CH: 'Switzerland', FR: 'France', IT: 'Italy', ES: 'Spain', NL: 'Netherlands', BE: 'Belgium',
  PL: 'Poland', CZ: 'Czechia', SE: 'Sweden', NO: 'Norway', DK: 'Denmark', FI: 'Finland', IE: 'Ireland', PT: 'Portugal', GR: 'Greece', TR: 'Turkey', GE: 'Georgia',
  UA: 'Ukraine', RO: 'Romania', HU: 'Hungary', BG: 'Bulgaria', CA: 'Canada', AU: 'Australia', NZ: 'New Zealand', IN: 'India', JP: 'Japan', BR: 'Brazil', MX: 'Mexico',
  AR: 'Argentina', ZA: 'South Africa', AE: 'United Arab Emirates', IL: 'Israel', SG: 'Singapore', AM: 'Armenia', AZ: 'Azerbaijan', KZ: 'Kazakhstan',
};
