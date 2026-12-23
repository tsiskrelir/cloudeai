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
export interface ProviderAnswer { outcome: VisibilityOutcome; returnedUrl?: string; results: string[]; cached: boolean; evidence: string }

const CACHE_HOURS = 24;

export function providerStatus(env: Env = process.env): ProviderStatus {
  const configured = (env.SERP_PROVIDER || '').toLowerCase() === 'serpapi' && !!(env.SERPAPI_API_KEY || '').trim();
  const budget = Math.max(0, Math.min(10_000, Number(env.SERP_DAILY_BUDGET) || 100));
  return { configured, provider: configured ? 'serpapi' : null, engines: configured ? ['google', 'bing'] : [], dailyBudget: budget, cacheHours: CACHE_HOURS };
}

const memoryCache = new Map<string, { at: number; value: string[] }>();

async function cacheGet(key: string): Promise<string[] | null> {
  if (redisConfig()) {
    try { const v = await redisCommand(['GET', `serp:${key}`], 1500); return typeof v === 'string' ? JSON.parse(v) as string[] : null; } catch { /* fall through */ }
  }
  const hit = memoryCache.get(key);
  return hit && Date.now() - hit.at < CACHE_HOURS * 3_600_000 ? hit.value : null;
}
async function cacheSet(key: string, value: string[]) {
  if (redisConfig()) {
    try { await redisCommand(['SET', `serp:${key}`, JSON.stringify(value), 'EX', CACHE_HOURS * 3600], 1500); return; } catch { /* fall through */ }
  }
  if (memoryCache.size > 2000) memoryCache.clear();
  memoryCache.set(key, { at: Date.now(), value });
}

export class ProviderError extends Error { constructor(message: string, readonly status: number) { super(message); } }

/** Runs one search through the provider and classifies the answer for `url`. */
export async function providerSearch(engine: VisibilityEngine, query: string, url: string, fetcher: typeof fetch = fetch, env: Env = process.env): Promise<ProviderAnswer> {
  const status = providerStatus(env);
  if (!status.configured) throw new ProviderError('No search-results provider is configured on this server.', 501);
  const key = `${engine}:${query}`;
  let results = await cacheGet(key);
  const cached = !!results;
  if (!results) {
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
    const data = await res.json() as { organic_results?: { link?: string }[]; error?: string };
    if (data.error) throw new ProviderError('The search-results provider reported an error.', 502);
    results = (data.organic_results ?? []).map((r) => r.link).filter((l): l is string => typeof l === 'string').slice(0, 20);
    await cacheSet(key, results);
  }
  const o = outcomeFromResults(url, results);
  return { ...o, results, cached, evidence: `${results.length} result${results.length === 1 ? '' : 's'} from the provider${cached ? ' (cached)' : ''}${o.returnedUrl ? `; matched ${o.returnedUrl}` : ''}` };
}
