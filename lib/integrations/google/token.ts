// lib/integrations/google/token.ts — a valid access token for a Google
// connection, refreshed on the server when needed.
import type { Sql } from '../../db/client';
import { authConfig } from '../../auth/config';
import { connectionSecret, storeAccessToken, markConnection } from '../connections';
import { refreshAccessToken } from '../oauth/google';
import { ProviderError, GrantRevokedError } from '../providerTypes';
import type { Fetcher } from './http';

export async function googleAccess(sql: Sql, connectionId: string, fetcher: Fetcher = fetch): Promise<string> {
  const cfg = authConfig();
  if (!cfg) throw new ProviderError('not_connected', 'Google sign-in is not set up on this server.');
  const c = await connectionSecret(sql, connectionId);
  if (c.cachedAccess) return c.cachedAccess;
  try {
    const { token, expiresAt } = await refreshAccessToken({ clientId: cfg.clientId, clientSecret: cfg.clientSecret, refreshToken: c.secret }, fetcher);
    await storeAccessToken(sql, connectionId, token, expiresAt);
    return token;
  } catch (e) {
    if (e instanceof GrantRevokedError) await markConnection(sql, connectionId, 'needs-reauth', e.message);
    throw e;
  }
}
