// lib/db/projects.ts — workspaces, members and projects. Every call checks
// the acting user's role first (see ./authz).
import type { Sql } from './client';
import { requireProject, requireWorkspace, AccessError, type Role } from './authz';

export const PROFILES = ['general', 'wordpress', 'ecommerce', 'legal', 'professional-services', 'healthcare', 'travel', 'publisher', 'local-business', 'b2b', 'multilingual'] as const;
export type WebsiteProfile = (typeof PROFILES)[number];
export const PROFILE_LABEL: Record<WebsiteProfile, string> = {
  general: 'General website', wordpress: 'WordPress website', ecommerce: 'E-commerce', legal: 'Legal website', 'professional-services': 'Professional services',
  healthcare: 'Healthcare', travel: 'Travel', publisher: 'Publisher / blog', 'local-business': 'Local business', b2b: 'B2B / SaaS', multilingual: 'Multilingual website',
};

export interface Workspace { id: string; name: string; role: Role; createdAt: string }
export interface Project { id: string; workspaceId: string; name: string; domain: string; startUrl: string; profile: WebsiteProfile; createdAt: string; archivedAt: string | null }

export class InputError extends Error { readonly status = 400; }

const cleanName = (v: unknown, what: string) => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (!s || s.length > 120) throw new InputError(`${what} must be 1 to 120 characters`);
  return s;
};

export function normaliseStartUrl(v: unknown): { startUrl: string; domain: string } {
  let u: URL;
  try { u = new URL(String(v ?? '').trim()); } catch { throw new InputError('Enter a full URL, e.g. https://example.com/'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new InputError('Only http and https URLs can be crawled');
  if (u.username || u.password) throw new InputError('URLs with credentials are not accepted');
  u.hash = '';
  return { startUrl: u.toString(), domain: u.hostname.toLowerCase() };
}

export async function createWorkspace(sql: Sql, userId: string, name: string): Promise<Workspace> {
  const n = cleanName(name, 'Workspace name');
  return sql.begin(async (tx) => {
    const [w] = await tx`INSERT INTO workspaces (name, created_by) VALUES (${n}, ${userId}) RETURNING id, name, created_at`;
    await tx`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${w.id}, ${userId}, 'owner')`;
    return { id: w.id as string, name: w.name as string, role: 'owner' as Role, createdAt: new Date(w.created_at as string).toISOString() };
  });
}

export async function listWorkspaces(sql: Sql, userId: string): Promise<Workspace[]> {
  const r = await sql`SELECT w.id, w.name, w.created_at, m.role FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
    WHERE m.user_id = ${userId} AND w.deleted_at IS NULL ORDER BY w.created_at`;
  return r.map((w) => ({ id: w.id as string, name: w.name as string, role: w.role as Role, createdAt: new Date(w.created_at as string).toISOString() }));
}

/** Adds an existing user by e-mail (admin or owner only). Owners cannot be added this way. */
export async function addMember(sql: Sql, userId: string, workspaceId: string, email: string, role: Exclude<Role, 'owner'>): Promise<void> {
  await requireWorkspace(sql, userId, workspaceId, 'admin');
  if (!['admin', 'editor', 'viewer'].includes(role)) throw new InputError('Unknown role');
  const [u] = await sql`SELECT id FROM users WHERE lower(email) = lower(${email}) AND deleted_at IS NULL`;
  if (!u) throw new InputError('No account with this e-mail address; the person has to sign in once first');
  await sql`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${workspaceId}, ${u.id}, ${role})
    ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = EXCLUDED.role WHERE workspace_members.role <> 'owner'`;
}

const toProject = (p: Record<string, unknown>): Project => ({
  id: p.id as string, workspaceId: p.workspace_id as string, name: p.name as string, domain: p.domain as string, startUrl: p.start_url as string,
  profile: p.profile as WebsiteProfile, createdAt: new Date(p.created_at as string).toISOString(), archivedAt: p.archived_at ? new Date(p.archived_at as string).toISOString() : null,
});

export async function createProject(sql: Sql, userId: string, workspaceId: string, input: { name?: unknown; startUrl: unknown; profile?: unknown }): Promise<Project> {
  await requireWorkspace(sql, userId, workspaceId, 'editor');
  const { startUrl, domain } = normaliseStartUrl(input.startUrl);
  const name = input.name ? cleanName(input.name, 'Project name') : domain;
  const profile = (PROFILES as readonly string[]).includes(String(input.profile)) ? String(input.profile) : 'general';
  return sql.begin(async (tx) => {
    const [p] = await tx`INSERT INTO projects (workspace_id, name, domain, start_url, profile, created_by)
      VALUES (${workspaceId}, ${name}, ${domain}, ${startUrl}, ${profile}, ${userId}) RETURNING *`;
    await tx`INSERT INTO project_settings (project_id) VALUES (${p.id})`;
    return toProject(p);
  });
}

export async function listProjects(sql: Sql, userId: string, opts: { workspaceId?: string; includeArchived?: boolean } = {}): Promise<Project[]> {
  const r = await sql`SELECT p.* FROM projects p JOIN workspace_members m ON m.workspace_id = p.workspace_id AND m.user_id = ${userId}
    JOIN workspaces w ON w.id = p.workspace_id AND w.deleted_at IS NULL
    WHERE (${opts.workspaceId ?? null}::uuid IS NULL OR p.workspace_id = ${opts.workspaceId ?? null}::uuid)
      AND (${!!opts.includeArchived} OR p.archived_at IS NULL)
    ORDER BY p.created_at DESC`;
  return r.map(toProject);
}

export async function getProject(sql: Sql, userId: string, projectId: string): Promise<Project & { role: Role; settings: ProjectSettings }> {
  const { role } = await requireProject(sql, userId, projectId);
  const [p] = await sql`SELECT p.*, s.crawl_settings, s.priority_pages, s.branded_terms, s.scoring_config FROM projects p LEFT JOIN project_settings s ON s.project_id = p.id WHERE p.id = ${projectId}`;
  if (!p) throw new AccessError();
  return { ...toProject(p), role, settings: { crawlSettings: (p.crawl_settings as Record<string, unknown>) ?? {}, priorityPages: (p.priority_pages as string[]) ?? [], brandedTerms: (p.branded_terms as string[]) ?? [], scoringConfig: (p.scoring_config as Record<string, unknown> | null) ?? null } };
}

export interface ProjectSettings { crawlSettings: Record<string, unknown>; priorityPages: string[]; brandedTerms: string[]; scoringConfig: Record<string, unknown> | null }

export async function updateProject(sql: Sql, userId: string, projectId: string, patch: { name?: unknown; profile?: unknown; archived?: boolean; priorityPages?: unknown; brandedTerms?: unknown; crawlSettings?: unknown }): Promise<void> {
  await requireProject(sql, userId, projectId, 'editor');
  const list = (v: unknown, max: number) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, max) : null);
  await sql.begin(async (tx) => {
    if (patch.name !== undefined) await tx`UPDATE projects SET name = ${cleanName(patch.name, 'Project name')} WHERE id = ${projectId}`;
    if (patch.profile !== undefined) {
      if (!(PROFILES as readonly string[]).includes(String(patch.profile))) throw new InputError('Unknown website profile');
      await tx`UPDATE projects SET profile = ${String(patch.profile)} WHERE id = ${projectId}`;
    }
    if (patch.archived !== undefined) await tx`UPDATE projects SET archived_at = ${patch.archived ? new Date() : null} WHERE id = ${projectId}`;
    const pp = list(patch.priorityPages, 500), bt = list(patch.brandedTerms, 200);
    if (pp) await tx`UPDATE project_settings SET priority_pages = ${pp}, updated_at = now() WHERE project_id = ${projectId}`;
    if (bt) await tx`UPDATE project_settings SET branded_terms = ${bt}, updated_at = now() WHERE project_id = ${projectId}`;
    if (patch.crawlSettings && typeof patch.crawlSettings === 'object') {
      // Never persist credentials that a crawl configuration may carry.
      const { fetch: f, ...rest } = patch.crawlSettings as Record<string, unknown> & { fetch?: Record<string, unknown> };
      const safe = { ...rest, ...(f ? { fetch: Object.fromEntries(Object.entries(f).filter(([k]) => k !== 'auth' && k !== 'authorised' && k !== 'cookies' && k !== 'headers')) } : {}) };
      await tx`UPDATE project_settings SET crawl_settings = ${tx.json(safe as never)}, updated_at = now() WHERE project_id = ${projectId}`;
    }
  });
}

/** Deletes a project and everything stored for it (admin or owner). */
export async function deleteProject(sql: Sql, userId: string, projectId: string): Promise<void> {
  await requireProject(sql, userId, projectId, 'admin');
  await sql`DELETE FROM artifacts WHERE key IN (SELECT artifact_key FROM crawl_runs WHERE project_id = ${projectId} AND artifact_key IS NOT NULL)`;
  await sql`DELETE FROM projects WHERE id = ${projectId}`;
}
