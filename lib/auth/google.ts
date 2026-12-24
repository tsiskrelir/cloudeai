// lib/auth/google.ts — Google sign-in (OpenID Connect, authorisation code
// flow with PKCE S256, state and nonce). Sign-in asks only for openid, email
// and profile; Search Console and Analytics are separate, later grants.
import { createHash, randomBytes } from 'node:crypto';

export const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
export const SIGN_IN_SCOPES = ['openid', 'email', 'profile'];

const b64url = (b: Buffer) => b.toString('base64url');
export const randomToken = (bytes = 32) => b64url(randomBytes(bytes));
export const pkceChallenge = (verifier: string) => b64url(createHash('sha256').update(verifier).digest());

export function authorizationUrl(p: { clientId: string; redirectUri: string; state: string; nonce: string; verifier: string; scopes?: string[]; offline?: boolean; loginHint?: string }): string {
  const q = new URLSearchParams({
    client_id: p.clientId, redirect_uri: p.redirectUri, response_type: 'code', scope: (p.scopes ?? SIGN_IN_SCOPES).join(' '),
    state: p.state, nonce: p.nonce, code_challenge: pkceChallenge(p.verifier), code_challenge_method: 'S256',
    include_granted_scopes: 'false', prompt: p.offline ? 'consent' : 'select_account',
    ...(p.offline ? { access_type: 'offline' } : {}),
    ...(p.loginHint ? { login_hint: p.loginHint } : {}),
  });
  return `${GOOGLE_AUTH}?${q}`;
}

export interface GoogleTokens { access_token: string; expires_in: number; id_token?: string; refresh_token?: string; scope?: string; token_type: string }

export async function exchangeCode(p: { clientId: string; clientSecret: string; redirectUri: string; code: string; verifier: string }, fetcher: typeof fetch = fetch): Promise<GoogleTokens> {
  const res = await fetcher(GOOGLE_TOKEN, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({ client_id: p.clientId, client_secret: p.clientSecret, redirect_uri: p.redirectUri, code: p.code, code_verifier: p.verifier, grant_type: 'authorization_code' }),
  });
  const data = await res.json().catch(() => ({})) as GoogleTokens & { error?: string; error_description?: string };
  if (!res.ok || !data.access_token) throw new Error(`Google sign-in failed: ${(data.error_description || data.error || `HTTP ${res.status}`).slice(0, 200)}`);
  return data;
}

export interface GoogleIdentity { sub: string; email: string; name: string | null }

/**
 * Validates the ID token's claims. The token comes straight from Google's
 * token endpoint over TLS in exchange for the client secret, so OpenID
 * Connect Core 3.1.3.7 allows TLS to stand in for the signature check; the
 * issuer, audience, expiry, nonce and verified e-mail are still checked.
 */
export function identityFromIdToken(idToken: string, p: { clientId: string; nonce: string; now?: number }): GoogleIdentity {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed ID token');
  let c: Record<string, unknown>;
  try { c = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch { throw new Error('Malformed ID token'); }
  const now = Math.floor((p.now ?? Date.now()) / 1000);
  if (c.iss !== 'https://accounts.google.com' && c.iss !== 'accounts.google.com') throw new Error('ID token issuer is not Google');
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(p.clientId)) throw new Error('ID token was issued for another client');
  if (typeof c.exp !== 'number' || c.exp < now - 60) throw new Error('ID token expired');
  if (typeof c.iat === 'number' && c.iat > now + 300) throw new Error('ID token issued in the future');
  if (c.nonce !== p.nonce) throw new Error('ID token nonce does not match');
  if (typeof c.sub !== 'string' || !c.sub) throw new Error('ID token has no subject');
  if (typeof c.email !== 'string' || c.email_verified !== true) throw new Error('Google account e-mail is not verified');
  return { sub: c.sub, email: c.email, name: typeof c.name === 'string' ? c.name.slice(0, 200) : null };
}
