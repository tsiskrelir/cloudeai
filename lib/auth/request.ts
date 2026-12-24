// lib/auth/request.ts — the signed-in user of a request, and same-origin
// checks for requests that change data (CSRF protection on top of SameSite).
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getSql, type Sql } from '../db/client';
import { authConfig, appOrigin, cookieName } from './config';
import { sessionUser, type SessionUser } from './session';
import { AccessError } from '../db/authz';
import { InputError } from '../db/projects';

export const NO_STORE = { 'Cache-Control': 'no-store' };

export function sessionCookieName(request: NextRequest): string | null {
  const cfg = authConfig();
  if (!cfg) return null;
  const origin = appOrigin(cfg, request.url);
  return origin ? cookieName('seo_session', origin) : null;
}

export async function currentUser(request: NextRequest): Promise<{ user: SessionUser; sql: Sql } | null> {
  const name = sessionCookieName(request);
  const sql = getSql();
  if (!name || !sql) return null;
  const user = await sessionUser(sql, request.cookies.get(name)?.value);
  return user ? { user, sql } : null;
}

/** For state-changing requests: the Origin (or Sec-Fetch-Site) must be this app. */
export function sameOrigin(request: NextRequest): boolean {
  const cfg = authConfig();
  if (!cfg) return false;
  const origin = appOrigin(cfg, request.url);
  const given = request.headers.get('origin');
  if (given) return given === origin;
  return request.headers.get('sec-fetch-site') === 'same-origin';
}

type Handler = (ctx: { user: SessionUser; sql: Sql }) => Promise<Response>;

/** Runs `fn` for a signed-in user; maps access and input errors to responses. */
export async function withUser(request: NextRequest, fn: Handler, opts: { mutating?: boolean } = {}): Promise<Response> {
  if (!authConfig()) return NextResponse.json({ error: 'Accounts are not set up on this server.' }, { status: 501, headers: NO_STORE });
  if (opts.mutating && !sameOrigin(request)) return NextResponse.json({ error: 'Cross-site request refused.' }, { status: 403, headers: NO_STORE });
  const ctx = await currentUser(request);
  if (!ctx) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: NO_STORE });
  try {
    return await fn(ctx);
  } catch (e) {
    if (e instanceof AccessError) return NextResponse.json({ error: 'Not found.' }, { status: 404, headers: NO_STORE });
    if (e instanceof InputError) return NextResponse.json({ error: e.message }, { status: 400, headers: NO_STORE });
    console.error('[account api]', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'Something went wrong.' }, { status: 500, headers: NO_STORE });
  }
}
