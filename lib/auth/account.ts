// lib/auth/account.ts — deleting a user account and what belongs to it.
//
// Workspaces the user is the only member of are deleted with everything in
// them (projects, crawls, imported data, connections). In workspaces shared
// with others, the user's membership ends and the connections they made are
// revoked, so no grant of theirs outlives the account; when they were the
// only owner, the longest-standing remaining member (admins first) becomes
// owner. Sessions end with the user row. The Google grants are revoked at
// Google by the caller, after the database work, from the returned tokens.
import type { Sql } from '../db/client';
import { connectionSecret, type ConnectionProvider } from '../integrations/connections';
import { clearConnectionCache } from '../integrations/privateCache';

export interface DeletedAccount { workspacesDeleted: number; workspacesLeft: number; connectionsRemoved: number; googleTokens: string[] }

export async function deleteAccount(sql: Sql, userId: string): Promise<DeletedAccount> {
  const conns = await sql`SELECT id, workspace_id, provider FROM integration_connections WHERE user_id = ${userId} AND status <> 'revoked'`;
  const googleTokens: string[] = [];
  for (const c of conns) {
    if (!String(c.provider).startsWith('google-')) continue;
    try { googleTokens.push((await connectionSecret(sql, c.id as string)).secret); } catch { /* already unusable: nothing to revoke */ }
  }
  const memberships = await sql`SELECT m.workspace_id, m.role, (SELECT count(*)::int FROM workspace_members o WHERE o.workspace_id = m.workspace_id AND o.user_id <> ${userId}) AS others
    FROM workspace_members m WHERE m.user_id = ${userId}`;
  const sole = memberships.filter((m) => m.others === 0).map((m) => m.workspace_id as string);
  const shared = memberships.filter((m) => (m.others as number) > 0);
  await sql.begin(async (tx) => {
    if (sole.length) await tx`DELETE FROM workspaces WHERE id = ANY(${sole}::uuid[])`;
    for (const m of shared) {
      if (m.role === 'owner') {
        const [other] = await tx`SELECT 1 FROM workspace_members WHERE workspace_id = ${m.workspace_id} AND user_id <> ${userId} AND role = 'owner' LIMIT 1`;
        if (!other) await tx`UPDATE workspace_members SET role = 'owner' WHERE (workspace_id, user_id) = (SELECT workspace_id, user_id FROM workspace_members
          WHERE workspace_id = ${m.workspace_id} AND user_id <> ${userId} ORDER BY (role = 'admin') DESC, created_at LIMIT 1)`;
      }
    }
    // Connections left in shared workspaces: revoked, secrets wiped, unlinked from projects.
    const left = await tx`UPDATE integration_connections SET status = 'revoked', revoked_at = now(), secret_ciphertext = NULL, access_ciphertext = NULL
      WHERE user_id = ${userId} AND status <> 'revoked' RETURNING id`;
    if (left.length) await tx`DELETE FROM integration_properties WHERE connection_id = ANY(${left.map((r) => r.id as string)}::uuid[])`;
    await tx`DELETE FROM users WHERE id = ${userId}`;
  });
  for (const c of conns) await clearConnectionCache(c.provider as ConnectionProvider, c.workspace_id as string, c.id as string).catch(() => undefined);
  return { workspacesDeleted: sole.length, workspacesLeft: shared.length, connectionsRemoved: conns.length, googleTokens };
}
