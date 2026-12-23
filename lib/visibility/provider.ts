// lib/visibility/provider.ts
//
// Optional search-results provider for visibility checks. Off unless the
// server operator configures it (SERP_PROVIDER=serpapi and SERPAPI_API_KEY);
// the key stays on the server and never reaches reports, logs or exports.
// Calls are budgeted per day, cached and rate limited. The operator is
// responsible for the provider's terms and costs. Not verified against the
// live provider in this release, because no credentials were available.
import { hitSharedRateLimit } from '../security/rateLimit';
import { redisConfig, redisCommand } from '../storage/redis';
import { outcomeFromResults, type VisibilityEngine, type VisibilityOutcome } from './search';

/** Environment variables (process.env, or a plain object in tests). */
type Env = Record<string, string | undefined>;

export interface ProviderStatus { configured: boolean; provider: string | null; engines: VisibilityEngine[]; dailyBudget: number; cacheHours: number }
export interface ProviderAnswer { outcome: VisibilityOutcome; returnedUrl?: string; results: string[]; cached: boolean; evidence: string; /** The engine's own estimate of all results (site: counts); null when it gave none. */ total: number | null }

const CACHE_HOURS = 24;

export function providerStatus(env: Env = process.env): ProviderStatus {
  const configured = (env.SERP_PROVIDER || '').toLowerCase() === 'serpapi' && !!(env.SERPAPI_API_KEY || '').trim();
  const budget = Math.max(0, Math.min(10_000, Number(env.SERP_DAILY_BUDGET) || 100));
  return { configured, provider: configured ? 'serpapi' : null, engines: configured ? ['google', 'bing'] : [], dailyBudget: budget, cacheHours: CACHE_HOURS };
}

interface Cached { results: string[]; total: number | null }
const memoryCache = new Map<string, { at: number; value: Cached }>();

/** Older cache entries are plain result lists. */
const asCached = (v: unknown): Cached | null => Array.isArray(v) ? { results: v as string[], total: null } : v && typeof v === 'object' && Array.isArray((v as Cached).results) ? v as Cached : null;

async function cacheGet(key: string): Promise<Cached | null> {
  if (redisConfig()) {
    try { const v = await redisCommand(['GET', `serp:${key}`], 1500); return typeof v === 'string' ? asCached(JSON.parse(v)) : null; } catch { /* fall through */ }
  }
  const hit = memoryCache.get(key);
  return hit && Date.now() - hit.at < CACHE_HOURS * 3_600_000 ? hit.value : null;
}
async function cacheSet(key: string, value: Cached) {
  if (redisConfig()) {
    try { await redisCommand(['SET', `serp:${key}`, JSON.stringify(value), 'EX', CACHE_HOURS * 3600], 1500); return; } catch { /* fall through */ }
  }
  if (memoryCache.size > 2000) memoryCache.clear();
  memoryCache.set(key, { at: Date.now(), value });
}

/** The engine's result estimate: a number, or a string such as "About 1,230 results". */
export function totalFrom(raw: unknown, shown: number): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(raw, shown);
  if (typeof raw === 'string') { const n = Number(raw.replace(/[^\d]/g, '')); if (raw.match(/\d/) && Number.isFinite(n)) return Math.max(n, shown); }
  return shown === 0 ? 0 : null;
}

export class ProviderError extends Error { constructor(message: string, readonly status: number) { super(message); } }

/** Runs one search through the provider and classifies the answer for `url`. */
export async function providerSearch(engine: VisibilityEngine, query: string, url: string, fetcher: typeof fetch = fetch, env: Env = process.env): Promise<ProviderAnswer> {
  const status = providerStatus(env);
  if (!status.configured) throw new ProviderError('No search-results provider is configured on this server.', 501);
  const key = `${engine}:${query}`;
  let hit = await cacheGet(key);
  const cached = !!hit;
  if (!hit) {
    const day = new Date().toISOString().slice(0, 10);
    if (!(await hitSharedRateLimit(`serp-budget:${day}`, status.dailyBudget, 86_400_000))) throw new ProviderError(`The daily budget of ${status.dailyBudget} provider searches is used up.`, 429);
    const params = new URLSearchParams({ engine, q: query, num: '20', api_key: (env.SERPAPI_API_KEY || '').trim() });
    let res: Response;
    try {
      res = await fetcher(`https://serpapi.com/search.json?${params}`, { signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' } });
    } catch {
      throw new ProviderError('The search-results provider did not answer.', 502);
    }
    if (!res.ok) throw new ProviderError(`The search-results provider answered HTTP ${res.status}.`, 502);
    const data = await res.json() as { organic_results?: { link?: string }[]; search_information?: { total_results?: unknown; organic_results_state?: string }; error?: string };
    // "Google hasn't returned any results for this query." is an empty result, not a failure.
    if (data.error && !/hasn't returned any results|no results/i.test(data.error)) throw new ProviderError('The search-results provider reported an error.', 502);
    const results = (data.organic_results ?? []).map((r) => r.link).filter((l): l is string => typeof l === 'string').slice(0, 20);
    hit = { results, total: totalFrom(data.search_information?.total_results, results.length) };
    await cacheSet(key, hit);
  }
  const { results, total } = hit;
  const o = outcomeFromResults(url, results);
  return { ...o, results, total, cached, evidence: `${results.length} result${results.length === 1 ? '' : 's'} from the provider${total !== null ? `, about ${total.toLocaleString('en')} in all` : ''}${cached ? ' (cached)' : ''}${o.returnedUrl ? `; matched ${o.returnedUrl}` : ''}` };
}
