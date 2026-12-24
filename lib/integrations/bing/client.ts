// lib/integrations/bing/client.ts — Bing Webmaster Tools JSON API with a
// user's own API key (Settings → API Access in Bing Webmaster Tools).
// Methods and fields as documented by Microsoft (IWebmasterApi). Read only.
// Impressions in Bing are not proof that a page is in Bing's index.
import { ProviderError } from '../providerTypes';
import { bingDate } from '../webmaster';
import type { Fetcher } from '../google/http';

const BASE = 'https://ssl.bing.com/webmaster/api.svc/json/';

export async function bingCall<T>(fetcher: Fetcher, apiKey: string, method: string, params: Record<string, string> = {}): Promise<T> {
  const q = new URLSearchParams({ ...params, apikey: apiKey });
  let res: Response;
  try {
    res = await fetcher(`${BASE}${method}?${q}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(25_000) });
  } catch (e) { throw new ProviderError('temporarily_unavailable', `Bing did not answer: ${e instanceof Error ? e.message : 'network error'}`); }
  const text = await res.text();
  let data: { d?: T; Message?: string; ErrorCode?: number } = {};
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  if (res.ok && data.d !== undefined) return data.d;
  const msg = (data.Message || `HTTP ${res.status}`).slice(0, 300);
  // Bing answers 400 with ErrorCode 3 (InvalidApiKey) or 14 (NotAuthorized) for key and site access problems.
  if (res.status === 401 || res.status === 403 || data.ErrorCode === 3 || data.ErrorCode === 14 || /api ?key|not authori[sz]ed/i.test(msg)) throw new ProviderError('not_authorised', `Bing refused the request: ${msg}`, res.status);
  if (res.status === 429 || /quota|throttl/i.test(msg)) throw new ProviderError('quota_exhausted', `Bing quota reached: ${msg}`, res.status);
  if (res.status >= 500) throw new ProviderError('temporarily_unavailable', `Bing error: ${msg}`, res.status);
  throw new ProviderError('error', msg, res.status);
}

export interface BingSite { url: string; verified: boolean }
export async function userSites(fetcher: Fetcher, key: string): Promise<BingSite[]> {
  const d = await bingCall<{ Url: string; IsVerified: boolean }[]>(fetcher, key, 'GetUserSites');
  return (d ?? []).map((s) => ({ url: s.Url, verified: !!s.IsVerified }));
}

export interface BingStat { date: string | null; key: string; clicks: number; impressions: number; avgImpressionPosition: number | null; avgClickPosition: number | null }
const stat = (r: { Date?: string; Query?: string; Clicks?: number; Impressions?: number; AvgImpressionPosition?: number; AvgClickPosition?: number }): BingStat => ({
  date: bingDate(r.Date), key: r.Query ?? '', clicks: Number(r.Clicks ?? 0), impressions: Number(r.Impressions ?? 0),
  avgImpressionPosition: r.AvgImpressionPosition && r.AvgImpressionPosition > 0 ? Number(r.AvgImpressionPosition) : null,
  avgClickPosition: r.AvgClickPosition && r.AvgClickPosition > 0 ? Number(r.AvgClickPosition) : null,
});

/** Daily clicks and impressions (all verticals since March 2023). */
export async function rankAndTraffic(fetcher: Fetcher, key: string, site: string): Promise<{ date: string | null; clicks: number; impressions: number }[]> {
  const d = await bingCall<{ Date?: string; Clicks?: number; Impressions?: number }[]>(fetcher, key, 'GetRankAndTrafficStats', { siteUrl: site });
  return (d ?? []).map((r) => ({ date: bingDate(r.Date), clicks: Number(r.Clicks ?? 0), impressions: Number(r.Impressions ?? 0) }));
}
/** Top queries (weekly buckets; Bing updates them weekly). */
export const queryStats = async (f: Fetcher, key: string, site: string) => ((await bingCall<Parameters<typeof stat>[0][]>(f, key, 'GetQueryStats', { siteUrl: site })) ?? []).map(stat);
/** Top pages (weekly buckets; the page URL is in the Query field). */
export const pageStats = async (f: Fetcher, key: string, site: string) => ((await bingCall<Parameters<typeof stat>[0][]>(f, key, 'GetPageStats', { siteUrl: site })) ?? []).map(stat);

export interface BingCrawlDay { date: string | null; crawledPages: number; inIndex: number; crawlErrors: number; code2xx: number; code301: number; code302: number; code4xx: number; code5xx: number; blockedByRobots: number; inLinks: number; malware: number }
export async function crawlStats(fetcher: Fetcher, key: string, site: string): Promise<BingCrawlDay[]> {
  const d = await bingCall<Record<string, unknown>[]>(fetcher, key, 'GetCrawlStats', { siteUrl: site });
  const n = (v: unknown) => Number(v ?? 0) || 0;
  return (d ?? []).map((r) => ({ date: bingDate(r.Date), crawledPages: n(r.CrawledPages), inIndex: n(r.InIndex), crawlErrors: n(r.CrawlErrors), code2xx: n(r.Code2xx), code301: n(r.Code301), code302: n(r.Code302), code4xx: n(r.Code4xx), code5xx: n(r.Code5xx), blockedByRobots: n(r.BlockedByRobotsTxt), inLinks: n(r.InLinks), malware: n(r.ContainsMalware) }));
}

export interface BingCrawlIssue { url: string; httpCode: number; inLinks: number; issues: string }
export async function crawlIssues(fetcher: Fetcher, key: string, site: string): Promise<BingCrawlIssue[]> {
  const d = await bingCall<{ Url?: string; HttpCode?: number; InLinks?: number; Issues?: unknown }[]>(fetcher, key, 'GetCrawlIssues', { siteUrl: site });
  // Issues is documented inconsistently (a name in XML, a number in JSON); shown as given.
  return (d ?? []).map((r) => ({ url: r.Url ?? '', httpCode: Number(r.HttpCode ?? 0), inLinks: Number(r.InLinks ?? 0), issues: String(r.Issues ?? '') }));
}
