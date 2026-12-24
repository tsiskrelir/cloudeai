// lib/integrations/oauth/google.ts
//
// Per-user Google grants for Search Console (webmasters.readonly) and
// Analytics (analytics.readonly), separate from sign-in: offline access,
// PKCE, state and nonce, one product per grant (incremental authorisation).
// Refresh tokens are stored encrypted (AES-256-GCM, bound to the connection
// id); access tokens are refreshed on the server and never reach the browser.
import { GOOGLE_TOKEN, authorizationUrl, type GoogleTokens } from '../../auth/google';
import { ProviderError, GrantRevokedError } from '../providerTypes';
import type { Fetcher } from '../google/http';

export type GoogleProduct = 'google-search-console' | 'google-analytics';
export const PRODUCT_SCOPES: Record<GoogleProduct, string[]> = {
  'google-search-console': ['https://www.googleapis.com/auth/webmasters.readonly'],
  'google-analytics': ['https://www.googleapis.com/auth/analytics.readonly'],
};

export function connectUrl(p: { clientId: string; redirectUri: string; product: GoogleProduct; state: string; nonce: string; verifier: string; loginHint?: string }): string {
  return authorizationUrl({ ...p, scopes: ['openid', 'email', ...PRODUCT_SCOPES[p.product]], offline: true });
}

/** Granted scopes must include the product scope (users can untick it on the consent screen). */
export function grantedAll(tokens: Pick<GoogleTokens, 'scope'>, product: GoogleProduct): boolean {
  const got = new Set((tokens.scope || '').split(/\s+/));
  return PRODUCT_SCOPES[product].every((s) => got.has(s));
}

export async function refreshAccessToken(p: { clientId: string; clientSecret: string; refreshToken: string }, fetcher: Fetcher = fetch): Promise<{ token: string; expiresAt: Date }> {
  let res: Response;
  try {
    res = await fetcher(GOOGLE_TOKEN, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({ client_id: p.clientId, client_secret: p.clientSecret, refresh_token: p.refreshToken, grant_type: 'refresh_token' }),
    });
  } catch { throw new ProviderError('temporarily_unavailable', 'Google did not answer the token request.'); }
  const data = await res.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error?: string };
  if (res.ok && data.access_token) return { token: data.access_token, expiresAt: new Date(Date.now() + Math.max(60, (data.expires_in ?? 3600) - 120) * 1000) };
  // invalid_grant: revoked, expired (unverified apps: 7 days) or the password changed.
  if (data.error === 'invalid_grant' || res.status === 400 || res.status === 401) throw new GrantRevokedError('The Google grant is no longer valid (revoked or expired). The person who connected the account has to connect it again.');
  throw new ProviderError('temporarily_unavailable', `Google token error: ${data.error || res.status}`);
}

export async function revokeGoogleToken(token: string, fetcher: Fetcher = fetch): Promise<void> {
  await fetcher('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
}
