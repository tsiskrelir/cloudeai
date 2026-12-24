// lib/auth/session.ts — database sessions. The browser holds a random
// 256-bit token in an HttpOnly, Secure, SameSite=Lax cookie; the database
// holds only its SHA-256. Sessions expire after 30 days, or 7 days unused.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Sql } from '../db/client';

export const SESSION_DAYS = 30;
export const IDLE_DAYS = 7;
const sha = (t: string) => createHash('sha256').update(t).digest();

export interface SessionUser { id: string; email: string; name: string | null; sessionId: string }

export async function createSession(sql: Sql, userId: string): Promise<{ token: string; expires: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await sql`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (${userId}, ${sha(token)}, ${expires})`;
  return { token, expires };
}

export async function sessionUser(sql: Sql, token: string | null | undefined): Promise<SessionUser | null> {
  if (!token || token.length < 20 || token.length > 100) return null;
  const [s] = await sql`SELECT s.id, s.last_seen_at, u.id AS user_id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${sha(token)} AND s.revoked_at IS NULL AND s.expires_at > now()
      AND s.last_seen_at > now() - make_interval(days => ${IDLE_DAYS}) AND u.deleted_at IS NULL`;
  if (!s) return null;
  if (Date.now() - new Date(s.last_seen_at as string).getTime() > 3_600_000) await sql`UPDATE sessions SET last_seen_at = now() WHERE id = ${s.id}`;
  return { id: s.user_id as string, email: s.email as string, name: (s.name as string) ?? null, sessionId: s.id as string };
}

export async function revokeSession(sql: Sql, token: string): Promise<void> {
  await sql`UPDATE sessions SET revoked_at = now() WHERE token_hash = ${sha(token)} AND revoked_at IS NULL`;
}

/** Signs up a Google identity or updates it; a new user gets a personal workspace. */
export async function upsertGoogleUser(sql: Sql, id: { sub: string; email: string; name: string | null }): Promise<{ userId: string; created: boolean }> {
  return sql.begin(async (tx) => {
    const [found] = await tx`SELECT id FROM users WHERE google_sub = ${id.sub} AND deleted_at IS NULL`;
    if (found) {
      await tx`UPDATE users SET email = ${id.email}, name = ${id.name}, last_login_at = now() WHERE id = ${found.id}`;
      return { userId: found.id as string, created: false };
    }
    const [byMail] = await tx`SELECT id, google_sub FROM users WHERE lower(email) = lower(${id.email}) AND deleted_at IS NULL`;
    if (byMail?.google_sub) throw new Error('This e-mail address belongs to another Google account.');
    const [u] = byMail
      ? await tx`UPDATE users SET google_sub = ${id.sub}, name = coalesce(${id.name}, name), last_login_at = now() WHERE id = ${byMail.id} RETURNING id`
      : await tx`INSERT INTO users (email, name, google_sub, last_login_at) VALUES (${id.email}, ${id.name}, ${id.sub}, now()) RETURNING id`;
    const [has] = await tx`SELECT 1 FROM workspace_members WHERE user_id = ${u.id} LIMIT 1`;
    if (!has) {
      const [w] = await tx`INSERT INTO workspaces (name, created_by) VALUES (${`${(id.name || id.email.split('@')[0]).slice(0, 80)}'s workspace`}, ${u.id}) RETURNING id`;
      await tx`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${w.id}, ${u.id}, 'owner')`;
    }
    return { userId: u.id as string, created: !byMail };
  });
}

/* Short-lived signed cookie carrying the OAuth state, PKCE verifier and nonce. */

export interface OAuthFlow { state: string; verifier: string; nonce: string; returnTo: string; purpose: string; exp: number; extra?: Record<string, string> }

export function sealFlow(flow: OAuthFlow, secret: string): string {
  const body = Buffer.from(JSON.stringify(flow)).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

export function openFlow(value: string | undefined, secret: string, now = Date.now()): OAuthFlow | null {
  if (!value) return null;
  const [body, mac] = value.split('.');
  if (!body || !mac) return null;
  const want = createHmac('sha256', secret).update(body).digest();
  const got = Buffer.from(mac, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const f = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as OAuthFlow;
    return f.exp > now ? f : null;
  } catch { return null; }
}

/** Only same-site relative paths are allowed as a destination after sign-in. */
export const safeReturnTo = (v: unknown) => (typeof v === 'string' && /^\/(?![/\\])[\w\-./?=&%#]*$/.test(v) ? v.slice(0, 300) : '/');
