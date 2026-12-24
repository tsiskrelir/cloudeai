// lib/integrations/serp/serpapi.ts
//
// SerpApi (serpapi.com) Google Search: GET /search.json with engine=google,
// q, gl, hl, location, device and api_key. Errors come as HTTP 401 (invalid
// key), 403 (account), 429 (out of searches or hourly limit), 5xx; an empty
// result page is HTTP 200 with an "error" field and
// search_information.organic_results_state "Fully empty". Identical searches
// within an hour are served from SerpApi's cache and not counted. The Account
// API (account.json) is free and does not use a search.
import { ProviderError } from '../providerTypes';
import type { Fetcher } from '../google/http';
import type { SerpPage, SerpQuery } from '../dataforseo/client';
import { aiFromSerpapi, type AiOverview } from './aiOverview';

const BASE = 'https://serpapi.com/';

function mapStatus(status: number, error: string): ProviderError | null {
  if (status === 200) return null;
  const msg = `SerpApi: ${error || `HTTP ${status}`}`;
  if (status === 401 || status === 403) return new ProviderError('not_authorised', msg, status);
  if (status === 429) return new ProviderError(/run out|searches left|out of searches/i.test(error) ? 'quota_exhausted' : 'temporarily_unavailable', msg, status);
  if (status >= 500) return new ProviderError('temporarily_unavailable', msg, status);
  return new ProviderError('error', msg, status);
}

async function get(fetcher: Fetcher, path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const url = BASE + path + '?' + new URLSearchParams(params).toString();
  let res: Response;
  try { res = await fetcher(url, { signal: AbortSignal.timeout(55_000) }); } catch (e) {
    throw new ProviderError('temporarily_unavailable', `SerpApi could not be reached: ${e instanceof Error ? e.message : 'network error'}`);
  }
  const data = await res.json().catch(() => ({})) as Record<string, unknown>;
  const err = mapStatus(res.status, typeof data.error === 'string' ? data.error : '');
  if (err) throw err;
  return data;
}

export async function serpapiAccount(fetcher: Fetcher, apiKey: string): Promise<{ searchesLeft: number | null; plan: string | null }> {
  const d = await get(fetcher, 'account.json', { api_key: apiKey });
  return { searchesLeft: typeof d.total_searches_left === 'number' ? d.total_searches_left : typeof d.plan_searches_left === 'number' ? d.plan_searches_left : null, plan: typeof d.plan_name === 'string' ? d.plan_name : null };
}

const FEATURE_KEYS = ['answer_box', 'ai_overview', 'knowledge_graph', 'local_results', 'related_questions', 'top_stories', 'inline_images', 'inline_videos', 'shopping_results', 'immersive_products', 'perspectives', 'things_to_know'];

const domainOf = (u: string) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };

/**
 * The first 100 organic results, in pages of 10 (num is not a documented
 * parameter, so start is used). Each page is one search; `beforeEach` counts it.
 * Stops early once `stopWhen` is satisfied (the site was found) to save searches.
 */
export async function serpapiSearch(fetcher: Fetcher, apiKey: string, q: SerpQuery, opts: { pages: number; beforeEach: () => Promise<void>; stopWhen?: (items: SerpPage['items']) => boolean }): Promise<SerpPage> {
  const items: SerpPage['items'] = [];
  const features = new Set<string>();
  for (let p = 0; p < opts.pages; p++) {
    await opts.beforeEach();
    const params: Record<string, string> = { engine: 'google', q: q.keyword, device: q.device, api_key: apiKey, start: String(p * 10) };
    if (q.country) params.gl = q.country.toLowerCase();
    if (q.language) params.hl = q.language.toLowerCase();
    if (q.location) params.location = q.location;
    const d = await get(fetcher, 'search.json', params);
    if (p === 0) for (const k of FEATURE_KEYS) if (d[k]) features.add(k);
    const organic = Array.isArray(d.organic_results) ? d.organic_results as { position?: number; link?: string; title?: string }[] : [];
    for (const o of organic) if (o.link) items.push({ position: 0, url: o.link, domain: domainOf(o.link), title: o.title ?? '' });
    if (!organic.length || (opts.stopWhen && opts.stopWhen(items))) break;
  }
  // Organic order across the pages is the position.
  items.forEach((it, i) => { it.position = i + 1; });
  return { items, features: [...features], cost: 0, checkedAt: new Date().toISOString() };
}

/** The AI Overview of a Google search; follows the page token SerpApi returns for overviews Google loads later (one more search). */
export async function serpapiAiOverview(fetcher: Fetcher, apiKey: string, q: SerpQuery, beforeEach: () => Promise<void>): Promise<{ ai: AiOverview; searches: number }> {
  await beforeEach();
  const params: Record<string, string> = { engine: 'google', q: q.keyword, device: q.device, api_key: apiKey };
  if (q.country) params.gl = q.country.toLowerCase();
  if (q.language) params.hl = q.language.toLowerCase();
  if (q.location) params.location = q.location;
  const d = await get(fetcher, 'search.json', params);
  const first = aiFromSerpapi(d.ai_overview as Parameters<typeof aiFromSerpapi>[0]);
  if (!first.pageToken) return { ai: first, searches: 1 };
  await beforeEach();
  const f = await get(fetcher, 'search.json', { engine: 'google_ai_overview', page_token: first.pageToken, api_key: apiKey });
  const second = aiFromSerpapi(f.ai_overview as Parameters<typeof aiFromSerpapi>[0]);
  return { ai: { present: second.present, text: second.text, references: second.references }, searches: 2 };
}
