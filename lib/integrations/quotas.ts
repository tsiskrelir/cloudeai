// lib/integrations/quotas.ts
// Daily request budgets per provider and connection (Redis when configured,
// memory otherwise), so one workspace cannot use up a shared quota.
import { hitSharedRateLimit } from '../security/rateLimit';
import { ProviderError, type ProviderId } from './providerTypes';

type Env = Record<string, string | undefined>;

const DEFAULTS: Partial<Record<ProviderId, number>> = {
  // Search Console: URL Inspection allows 2000 per property per day; analytics queries are generous.
  'google-search-console': 1500,
  'google-analytics': 1000,
  'bing-webmaster': 1000,
  dataforseo: 300,
  serpapi: 100,
};

export function dailyBudget(provider: ProviderId, env: Env = process.env): number {
  const v = Number(env[`QUOTA_${provider.toUpperCase().replace(/-/g, '_')}_DAILY`]);
  return Number.isFinite(v) && v > 0 ? v : DEFAULTS[provider] ?? 200;
}

/** Counts `cost` requests against today's budget; throws quota_exhausted when used up. */
export async function spend(provider: ProviderId, connectionId: string, cost = 1, env: Env = process.env): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  const limit = dailyBudget(provider, env);
  for (let i = 0; i < cost; i++) {
    if (!(await hitSharedRateLimit(`quota:${provider}:${connectionId}:${day}`, limit, 86_400_000))) {
      throw new ProviderError('quota_exhausted', `The daily budget of ${limit} requests for this ${provider} connection is used up. It resets at midnight UTC.`);
    }
  }
}
