import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { encryptSecret, decryptSecret, encryptionConfigured, keyIdOf } from '../lib/security/crypto';
import { identityFromIdToken, authorizationUrl, pkceChallenge } from '../lib/auth/google';
import { sealFlow, openFlow, safeReturnTo } from '../lib/auth/session';
import { authConfig, accountsStatus, appOrigin, cookieName } from '../lib/auth/config';
import { validateHistoricCrawl } from '../lib/crawl/history';

const k1 = randomBytes(32).toString('base64'), k2 = randomBytes(32).toString('base64');

describe('secret encryption', () => {
  const env = { INTEGRATION_ENCRYPTION_KEY: k1, INTEGRATION_ENCRYPTION_KEY_ID: 'k1' };
  it('round-trips and binds the ciphertext to its record', () => {
    const c = encryptSecret('refresh-token-123', 'conn:a', env);
    expect(c.toString('utf8')).not.toContain('refresh-token-123');
    expect(decryptSecret(c, 'conn:a', env)).toBe('refresh-token-123');
    expect(() => decryptSecret(c, 'conn:b', env)).toThrow();
    const tampered = Buffer.from(c); tampered[tampered.length - 1] ^= 1;
    expect(() => decryptSecret(tampered, 'conn:a', env)).toThrow();
  });
  it('decrypts with rotated keys and encrypts with the current one', () => {
    const old = encryptSecret('s', 'x', env);
    const rotated = { INTEGRATION_ENCRYPTION_KEY: k2, INTEGRATION_ENCRYPTION_KEY_ID: 'k2', INTEGRATION_ENCRYPTION_OLD_KEYS: `k1:${k1}` };
    expect(decryptSecret(old, 'x', rotated)).toBe('s');
    expect(keyIdOf(encryptSecret('s', 'x', rotated))).toBe('k2');
    expect(() => decryptSecret(old, 'x', { INTEGRATION_ENCRYPTION_KEY: k2, INTEGRATION_ENCRYPTION_KEY_ID: 'k2' })).toThrow(/k1 is not configured/);
  });
  it('requires a 32-byte key', () => {
    expect(encryptionConfigured({})).toBe(false);
    expect(encryptionConfigured({ INTEGRATION_ENCRYPTION_KEY: 'c2hvcnQ=' })).toBe(false);
    expect(() => encryptSecret('s', 'x', {})).toThrow(/not set/);
  });
});

describe('Google sign-in', () => {
  const token = (claims: Record<string, unknown>) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
  const good = { iss: 'https://accounts.google.com', aud: 'client-1', exp: 2_000_000_000, iat: 1_900_000_000, nonce: 'n1', sub: '42', email: 'a@example.com', email_verified: true, name: 'A' };
  const opts = { clientId: 'client-1', nonce: 'n1', now: 1_900_000_100_000 };
  it('accepts a valid ID token', () => {
    expect(identityFromIdToken(token(good), opts)).toEqual({ sub: '42', email: 'a@example.com', name: 'A' });
  });
  it.each([
    ['issuer', { iss: 'https://evil.example' }, /issuer/],
    ['audience', { aud: 'other' }, /another client/],
    ['expiry', { exp: 1_800_000_000 }, /expired/],
    ['nonce', { nonce: 'n2' }, /nonce/],
    ['unverified e-mail', { email_verified: false }, /not verified/],
  ])('rejects a wrong %s', (_n, over, re) => {
    expect(() => identityFromIdToken(token({ ...good, ...over }), opts)).toThrow(re);
  });
  it('builds a PKCE S256 authorisation URL with minimal scopes', () => {
    const u = new URL(authorizationUrl({ clientId: 'c', redirectUri: 'https://app.example/api/auth/callback', state: 's', nonce: 'n', verifier: 'v'.repeat(50) }));
    expect(u.searchParams.get('code_challenge')).toBe(pkceChallenge('v'.repeat(50)));
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('scope')).toBe('openid email profile');
    expect(u.searchParams.has('access_type')).toBe(false);
  });
});

describe('OAuth flow cookie and redirects', () => {
  const secret = 'x'.repeat(40);
  const flow = { state: 's', verifier: 'v', nonce: 'n', returnTo: '/', purpose: 'sign-in', exp: Date.now() + 60_000 };
  it('rejects tampered, foreign and expired flows', () => {
    const sealed = sealFlow(flow, secret);
    expect(openFlow(sealed, secret)).toMatchObject({ state: 's' });
    expect(openFlow(sealed, 'y'.repeat(40))).toBeNull();
    const [body, mac] = sealed.split('.');
    const forged = Buffer.from(JSON.stringify({ ...flow, state: 'evil' })).toString('base64url');
    expect(openFlow(`${forged}.${mac}`, secret)).toBeNull();
    expect(openFlow(`${body}.${mac}`, secret, Date.now() + 120_000)).toBeNull();
  });
  it('allows only local paths after sign-in', () => {
    expect(safeReturnTo('/projects?id=1')).toBe('/projects?id=1');
    for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', null]) expect(safeReturnTo(bad)).toBe('/');
  });
});

describe('account configuration', () => {
  const env = { DATABASE_URL: 'postgres://x', GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's', SESSION_SECRET: 'z'.repeat(32), APP_URL: 'https://tools.example/' };
  it('needs database, OAuth client and session secret', () => {
    expect(authConfig(env)).toMatchObject({ appUrl: 'https://tools.example' });
    expect(authConfig({ ...env, SESSION_SECRET: 'short' })).toBeNull();
    expect(accountsStatus({ NODE_ENV: 'production' }).missing).toEqual(expect.arrayContaining(['DATABASE_URL', 'GOOGLE_CLIENT_ID', 'APP_URL']));
  });
  it('never trusts the Host header in production', () => {
    const cfg = authConfig({ ...env, APP_URL: '' })!;
    expect(appOrigin(cfg, 'https://evil.example/api/auth/login', { NODE_ENV: 'production' })).toBeNull();
    expect(appOrigin(cfg, 'http://localhost:3000/api/auth/login', { NODE_ENV: 'development' })).toBe('http://localhost:3000');
    expect(cookieName('seo_session', 'https://tools.example')).toBe('__Host-seo_session');
    expect(cookieName('seo_session', 'http://localhost:3000')).toBe('seo_session');
  });
});

describe('saved crawl validation', () => {
  const ok = { version: 1, scope: 's', host: 'a.example', state: 'complete', date: '2026-01-01T00:00:00Z', urls: [{ url: 'https://a.example/', status: 200, observed: true, title: 'x', hreflang: null }], findings: {}, issues: { 'missing-title': { severity: 'low', check: 'titles', title: 't', urls: ['https://a.example/'] } } };
  it('accepts a finished crawl and refuses malformed ones', () => {
    expect(validateHistoricCrawl(ok)).toBeNull();
    expect(validateHistoricCrawl({ ...ok, state: 'running' })).toMatch(/finished/);
    expect(validateHistoricCrawl({ ...ok, urls: [{ url: 'javascript:x', status: 0, observed: false }] })).toMatch(/URL entry/);
    expect(validateHistoricCrawl({ ...ok, host: 'a.example/evil' })).toMatch(/host/);
    expect(validateHistoricCrawl({ ...ok, issues: { 'Bad Id': { severity: 'low', urls: [] } } })).toMatch(/issue/);
  });
});
