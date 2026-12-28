// lib/integrations/google/http.ts — calls to Google APIs with errors mapped
// to provider states (401/403 → not_authorised, 429 → quota, 5xx → unavailable).
import { ProviderError } from '../providerTypes';

export type Fetcher = typeof fetch;

interface GoogleErrorBody { message?: string; status?: string; errors?: { reason?: string }[]; details?: { reason?: string }[] }

/** API switched off in the Cloud project, or a token without the needed scope; else null. */
export function googleErrorKind(status: number, e: GoogleErrorBody | undefined): 'api_disabled' | 'permission_denied' | null {
  if (status !== 403 && status !== 401) return null;
  const reasons = [...(e?.errors ?? []), ...(e?.details ?? [])].map((x) => x.reason ?? '');
  const msg = e?.message ?? '';
  if (reasons.some((r) => r === 'SERVICE_DISABLED' || r === 'accessNotConfigured') || /has not been used in project|is disabled\. Enable it/i.test(msg)) return 'api_disabled';
  if (reasons.some((r) => r === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' || r === 'insufficientPermissions' && /scope/i.test(msg)) || /insufficient authentication scopes/i.test(msg)) return 'permission_denied';
  return null;
}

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
  const data = await res.json().catch(() => ({})) as T & { error?: GoogleErrorBody };
  if (res.ok) return data;
  const msg = (data.error?.message || `HTTP ${res.status}`).slice(0, 300);
  const kind = googleErrorKind(res.status, data.error);
  if (kind === 'api_disabled') throw new ProviderError('error', `The Google API for this request is not enabled in this tool's Google Cloud project, so no account can use it yet. The operator has to enable it (Google Cloud console → APIs & Services → Library). Google said: ${msg}`, res.status, 'api_disabled');
  if (kind === 'permission_denied') throw new ProviderError('not_authorised', 'Google did not grant read-only access for this product. Connect the account again and allow access on the consent screen.', res.status, 'permission_denied');
  if (res.status === 401) throw new ProviderError('not_authorised', 'Google refused the access token: the grant was probably revoked. Connect the account again.', res.status, 'grant_revoked');
  if (res.status === 403) throw new ProviderError('not_authorised', msg, res.status, 'property_inaccessible');
  if (res.status === 429 || data.error?.status === 'RESOURCE_EXHAUSTED') throw new ProviderError('quota_exhausted', `Google quota reached: ${msg}`, res.status);
  if (res.status >= 500) throw new ProviderError('temporarily_unavailable', `Google error: ${msg}`, res.status);
  if (res.status === 404) throw new ProviderError('not_authorised', msg, 404, 'property_inaccessible');
  throw new ProviderError('error', msg, res.status);
}
