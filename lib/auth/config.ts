// lib/auth/config.ts — whether accounts are available, and their settings.
// Accounts need a database, a Google OAuth client and a session secret. The
// app URL is taken from APP_URL (never from the request's Host header, which
// a client controls), except on localhost during development.
import { dbEnabled } from '../db/client';
import { databaseEnv } from '../../db/databaseEnv.mjs';

function dbMissing(env: Env) {
  const { ambiguous } = databaseEnv(env as Record<string, string | undefined>);
  return ambiguous.length ? `DATABASE_URL (several prefixed database variables: ${ambiguous.join(', ')})` : 'DATABASE_URL';
}

type Env = Record<string, string | undefined>;

export interface AuthConfig { clientId: string; clientSecret: string; sessionSecret: string; appUrl: string | null }

export function authConfig(env: Env = process.env): AuthConfig | null {
  const clientId = (env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (env.GOOGLE_CLIENT_SECRET || '').trim();
  const sessionSecret = (env.SESSION_SECRET || '').trim();
  if (!clientId || !clientSecret || sessionSecret.length < 32 || !dbEnabled(env as NodeJS.ProcessEnv)) return null;
  const appUrl = (env.APP_URL || '').trim().replace(/\/+$/, '') || null;
  return { clientId, clientSecret, sessionSecret, appUrl };
}

export function accountsStatus(env: Env = process.env) {
  return {
    enabled: !!authConfig(env),
    missing: [
      !dbEnabled(env as NodeJS.ProcessEnv) && dbMissing(env),
      !(env.GOOGLE_CLIENT_ID || '').trim() && 'GOOGLE_CLIENT_ID',
      !(env.GOOGLE_CLIENT_SECRET || '').trim() && 'GOOGLE_CLIENT_SECRET',
      (env.SESSION_SECRET || '').trim().length < 32 && 'SESSION_SECRET (32+ characters)',
      env.NODE_ENV === 'production' && !(env.APP_URL || '').trim() && 'APP_URL',
    ].filter(Boolean) as string[],
  };
}

/** The app's public origin: APP_URL, or the request origin for localhost only. */
export function appOrigin(cfg: AuthConfig, requestUrl: string, env: Env = process.env): string | null {
  if (cfg.appUrl) { try { return new URL(cfg.appUrl).origin; } catch { return null; } }
  const u = new URL(requestUrl);
  if (env.NODE_ENV !== 'production' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return u.origin;
  return null;
}

export const secureCookies = (origin: string) => origin.startsWith('https://');
/** __Host- requires Secure; plain http on localhost uses a prefix-less name. */
export const cookieName = (base: string, origin: string) => (secureCookies(origin) ? `__Host-${base}` : base);
