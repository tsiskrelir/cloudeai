// lib/integrations/google/http.ts — calls to Google APIs with errors mapped
// to provider states (401/403 → not_authorised, 429 → quota, 5xx → unavailable).
import { ProviderError } from '../providerTypes';

export type Fetcher = typeof fetch;

export async function googleApi<T>(fetcher: Fetcher, url: string, token: string, body?: unknown, method?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetcher(url, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });
  } catch (e) {
    throw new ProviderError('temporarily_unavailable', `Google did not answer: ${e instanceof Error ? e.message : 'network error'}`);
  }
  const data = await res.json().catch(() => ({})) as T & { error?: { message?: string; status?: string } };
  if (res.ok) return data;
  const msg = (data.error?.message || `HTTP ${res.status}`).slice(0, 300);
  if (res.status === 401 || res.status === 403) throw new ProviderError('not_authorised', msg, res.status);
  if (res.status === 429 || data.error?.status === 'RESOURCE_EXHAUSTED') throw new ProviderError('quota_exhausted', `Google quota reached: ${msg}`, res.status);
  if (res.status >= 500) throw new ProviderError('temporarily_unavailable', `Google error: ${msg}`, res.status);
  if (res.status === 404) throw new ProviderError('not_authorised', msg, 404);
  throw new ProviderError('error', msg, res.status);
}
