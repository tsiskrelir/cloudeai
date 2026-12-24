// lib/integrations/connections.ts
//
// Provider connections of a workspace. A connection belongs to the user who
// made it: only that user can link its properties to projects, disconnect it
// or see which properties it can reach. Members of the workspace see the data
// of properties linked to their projects. Secrets are encrypted and never
// returned by any function that serves the browser.
import { randomUUID } from 'node:crypto';
import type { Sql } from '../db/client';
import { requireWorkspace, requireProject, AccessError } from '../db/authz';
import { InputError } from '../db/projects';
import { encryptSecret, decryptSecret } from '../security/crypto';
import { clearConnectionCache } from './privateCache';
import { ProviderError, GrantRevokedError, redactSecrets, type ProviderId } from './providerTypes';

export type ConnectionProvider = 'google-search-console' | 'google-analytics' | 'bing-webmaster' | 'dataforseo' | 'serpapi';

export interface ConnectionInfo {
  id: string; workspaceId: string; provider: ConnectionProvider; authKind: 'oauth' | 'api-key'; accountLabel: string | null;
  scopes: string[]; status: 'active' | 'needs-reauth' | 'revoked'; lastError: string | null; createdAt: string; mine: boolean; ownerEmail: string | null;
}

const aad = (id: string, kind: 'secret' | 'access') => `connection:${id}:${kind}`;

const info = (r: Record<string, unknown>, userId: string): ConnectionInfo => ({
  id: r.id as string, workspaceId: r.workspace_id as string, provider: r.provider as ConnectionProvider, authKind: r.auth_kind as ConnectionInfo['authKind'],
  accountLabel: (r.account_label as string) ?? null, scopes: (r.scopes as string[]) ?? [], status: r.status as ConnectionInfo['status'],
  lastError: (r.last_error as string) ?? null, createdAt: String(r.created_at), mine: r.user_id === userId, ownerEmail: (r.owner_email as string) ?? null,
});

/** Saves a new connection (or replaces the same user's connection for the same provider and account). */
export async function saveConnection(sql: Sql, userId: string, workspaceId: string, c: { provider: ConnectionProvider; authKind: 'oauth' | 'api-key'; accountLabel: string | null; scopes: string[]; secret: string }): Promise<string> {
  await requireWorkspace(sql, userId, workspaceId, 'editor');
  if (!c.secret) throw new InputError('Nothing to save');
  const [old] = await sql`SELECT id FROM integration_connections WHERE workspace_id = ${workspaceId} AND user_id = ${userId} AND provider = ${c.provider}
    AND coalesce(account_label, '') = ${c.accountLabel ?? ''} AND status <> 'revoked' LIMIT 1`;
  const id = (old?.id as string) ?? randomUUID();
  const blob = encryptSecret(c.secret, aad(id, 'secret'));
  if (old) {
    await sql`UPDATE integration_connections SET secret_ciphertext = ${blob}, access_ciphertext = NULL, access_expires_at = NULL, scopes = ${c.scopes},
      status = 'active', last_error = NULL, key_id = ${blob.subarray(2, 2 + blob[1]).toString()} WHERE id = ${id}`;
    await clearConnectionCache(c.provider, workspaceId, id);
  } else {
    await sql`INSERT INTO integration_connections (id, workspace_id, user_id, provider, auth_kind, account_label, scopes, secret_ciphertext, key_id)
      VALUES (${id}, ${workspaceId}, ${userId}, ${c.provider}, ${c.authKind}, ${c.accountLabel}, ${c.scopes}, ${blob}, ${blob.subarray(2, 2 + blob[1]).toString()})`;
  }
  return id;
}

export async function listConnections(sql: Sql, userId: string, workspaceId: string): Promise<ConnectionInfo[]> {
  await requireWorkspace(sql, userId, workspaceId);
  const rows = await sql`SELECT c.*, u.email AS owner_email FROM integration_connections c LEFT JOIN users u ON u.id = c.user_id
    WHERE c.workspace_id = ${workspaceId} AND c.status <> 'revoked' ORDER BY c.provider, c.created_at`;
  return rows.map((r) => info(r, userId));
}

/** A connection the user owns (for linking properties, disconnecting, listing reachable properties). */
export async function ownConnection(sql: Sql, userId: string, connectionId: string): Promise<ConnectionInfo> {
  const [r] = await sql`SELECT c.*, u.email AS owner_email FROM integration_connections c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = ${connectionId} AND c.status <> 'revoked'`;
  if (!r || r.user_id !== userId) throw new AccessError();
  await requireWorkspace(sql, userId, r.workspace_id as string, 'editor');
  return info(r, userId);
}

/** Server-only: the decrypted secret (refresh token or API key) of a connection. */
export async function connectionSecret(sql: Sql, connectionId: string): Promise<{ secret: string; cachedAccess: string | null; workspaceId: string; provider: ConnectionProvider; status: string }> {
  const [r] = await sql`SELECT workspace_id, provider, status, secret_ciphertext, access_ciphertext, access_expires_at FROM integration_connections WHERE id = ${connectionId}`;
  if (!r || r.status === 'revoked' || !r.secret_ciphertext) throw new ProviderError('not_connected', 'The connection was removed.');
  if (r.status === 'needs-reauth') throw new GrantRevokedError('The connection needs to be authorised again by the person who made it.');
  const access = r.access_ciphertext && r.access_expires_at && new Date(r.access_expires_at as string).getTime() > Date.now() + 60_000
    ? decryptSecret(r.access_ciphertext as Buffer, aad(connectionId, 'access')) : null;
  return { secret: decryptSecret(r.secret_ciphertext as Buffer, aad(connectionId, 'secret')), cachedAccess: access, workspaceId: r.workspace_id as string, provider: r.provider as ConnectionProvider, status: r.status as string };
}

export async function storeAccessToken(sql: Sql, connectionId: string, token: string, expiresAt: Date): Promise<void> {
  await sql`UPDATE integration_connections SET access_ciphertext = ${encryptSecret(token, aad(connectionId, 'access'))}, access_expires_at = ${expiresAt}, last_error = NULL WHERE id = ${connectionId}`;
}

/** Remembers the last failure without changing whether the connection works. */
export async function noteConnectionError(sql: Sql, connectionId: string, error: string | null): Promise<void> {
  await sql`UPDATE integration_connections SET last_error = ${error ? redactSecrets(error).slice(0, 300) : null} WHERE id = ${connectionId}`;
}

export async function markConnection(sql: Sql, connectionId: string, status: 'active' | 'needs-reauth', error: string | null): Promise<void> {
  await sql`UPDATE integration_connections SET status = ${status}, last_error = ${error ? redactSecrets(error).slice(0, 300) : null}, access_ciphertext = CASE WHEN ${status} = 'needs-reauth' THEN NULL ELSE access_ciphertext END WHERE id = ${connectionId}`;
}

/** Removes the connection: secrets deleted, cached data cleared, linked properties removed. */
export async function removeConnection(sql: Sql, userId: string, connectionId: string): Promise<{ secret: string | null; provider: ConnectionProvider }> {
  const c = await ownConnection(sql, userId, connectionId);
  let secret: string | null = null;
  try { secret = (await connectionSecret(sql, connectionId)).secret; } catch { /* already unusable */ }
  await sql`UPDATE integration_connections SET status = 'revoked', revoked_at = now(), secret_ciphertext = NULL, access_ciphertext = NULL WHERE id = ${connectionId}`;
  await sql`DELETE FROM integration_properties WHERE connection_id = ${connectionId}`;
  await clearConnectionCache(c.provider, c.workspaceId, connectionId);
  return { secret, provider: c.provider };
}

export interface LinkedProperty { connectionId: string; provider: ConnectionProvider; property: string; propertyKind: string | null; permissionLevel: string | null; accountLabel: string | null; status: string }

export async function linkProperty(sql: Sql, userId: string, projectId: string, connectionId: string, p: { property: string; propertyKind?: string | null; permissionLevel?: string | null }): Promise<void> {
  const c = await ownConnection(sql, userId, connectionId);
  const proj = await requireProject(sql, userId, projectId, 'editor');
  if (proj.workspaceId !== c.workspaceId) throw new AccessError();
  await sql.begin(async (tx) => {
    // One property per provider and project.
    await tx`DELETE FROM integration_properties ip USING integration_connections c WHERE ip.connection_id = c.id AND ip.project_id = ${projectId} AND c.provider = ${c.provider}`;
    await tx`INSERT INTO integration_properties (connection_id, project_id, property, property_kind, permission_level, verified_at)
      VALUES (${connectionId}, ${projectId}, ${p.property.slice(0, 500)}, ${p.propertyKind ?? null}, ${p.permissionLevel ?? null}, now())`;
  });
}

export async function unlinkProperty(sql: Sql, userId: string, projectId: string, provider: ConnectionProvider): Promise<void> {
  await requireProject(sql, userId, projectId, 'editor');
  await sql`DELETE FROM integration_properties ip USING integration_connections c WHERE ip.connection_id = c.id AND ip.project_id = ${projectId} AND c.provider = ${provider}`;
}

export async function projectProperties(sql: Sql, userId: string, projectId: string): Promise<LinkedProperty[]> {
  await requireProject(sql, userId, projectId);
  const rows = await sql`SELECT ip.connection_id, c.provider, ip.property, ip.property_kind, ip.permission_level, c.account_label, c.status
    FROM integration_properties ip JOIN integration_connections c ON c.id = ip.connection_id
    WHERE ip.project_id = ${projectId} AND c.status <> 'revoked'`;
  return rows.map((r) => ({ connectionId: r.connection_id as string, provider: r.provider as ConnectionProvider, property: r.property as string, propertyKind: (r.property_kind as string) ?? null, permissionLevel: (r.permission_level as string) ?? null, accountLabel: (r.account_label as string) ?? null, status: r.status as string }));
}

export async function projectProperty(sql: Sql, userId: string, projectId: string, provider: ProviderId): Promise<LinkedProperty | null> {
  return (await projectProperties(sql, userId, projectId)).find((p) => p.provider === provider) ?? null;
}
