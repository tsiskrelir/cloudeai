// lib/db/authz.ts
// Workspace roles and membership checks. Every repository function takes the
// acting user's id and checks membership in the same query or transaction, so
// one tenant can never read or change another's data, whatever the caller
// passes as ids. Missing and forbidden both answer "not found", so ids of other
// tenants cannot be probed.
import type postgres from 'postgres';
import type { Sql } from './client';

export type Role = 'owner' | 'admin' | 'editor' | 'viewer';
const RANK: Record<Role, number> = { viewer: 1, editor: 2, admin: 3, owner: 4 };
export const atLeast = (have: Role, need: Role) => RANK[have] >= RANK[need];

export class AccessError extends Error {
  constructor(message = 'Not found', readonly status = 404) { super(message); }
}

type Tx = Sql | postgres.TransactionSql<Record<string, unknown>>;

export async function workspaceRole(sql: Tx, userId: string, workspaceId: string): Promise<Role | null> {
  const r = await sql`SELECT m.role FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
    WHERE m.workspace_id = ${workspaceId} AND m.user_id = ${userId} AND w.deleted_at IS NULL`;
  return (r[0]?.role as Role) ?? null;
}

export async function requireWorkspace(sql: Tx, userId: string, workspaceId: string, need: Role = 'viewer'): Promise<Role> {
  const role = await workspaceRole(sql, userId, workspaceId);
  if (!role || !atLeast(role, need)) throw new AccessError();
  return role;
}

/** The project's workspace and the user's role in it; throws when the user may not act on it. */
export async function requireProject(sql: Tx, userId: string, projectId: string, need: Role = 'viewer'): Promise<{ workspaceId: string; role: Role }> {
  const r = await sql`SELECT p.workspace_id, m.role FROM projects p
    JOIN workspaces w ON w.id = p.workspace_id AND w.deleted_at IS NULL
    JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = ${userId}
    WHERE p.id = ${projectId}`;
  const row = r[0];
  if (!row || !atLeast(row.role as Role, need)) throw new AccessError();
  return { workspaceId: row.workspace_id as string, role: row.role as Role };
}

/** The crawl's project, checked the same way. */
export async function requireCrawl(sql: Tx, userId: string, crawlId: string, need: Role = 'viewer'): Promise<{ projectId: string; workspaceId: string; role: Role }> {
  const r = await sql`SELECT c.project_id FROM crawl_runs c WHERE c.id = ${crawlId}`;
  if (!r[0]) throw new AccessError();
  const p = await requireProject(sql, userId, r[0].project_id as string, need);
  return { projectId: r[0].project_id as string, ...p };
}

export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
