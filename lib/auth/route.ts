// lib/auth/route.ts — shared wrapper for signed-in API routes with an id in
// the path: rate limit, id check, session, same-origin check for changes,
// JSON body with a size limit, and error mapping.
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { withUser, NO_STORE } from './request';
import { isUuid } from '../db/authz';
import { readJsonBody, BodyError } from '../security/body';
import { rateLimit } from '../security/rateLimit';
import type { Sql } from '../db/client';
import type { SessionUser } from './session';

type Ctx = { params: Promise<{ id: string }> };
type Handler = (a: { id: string; user: SessionUser; sql: Sql; body: Record<string, unknown>; request: NextRequest }) => Promise<unknown>;

export function idRoute(name: string, limit: number, fn: Handler, opts: { mutating?: boolean; maxBody?: number } = {}) {
  return async (request: NextRequest, { params }: Ctx): Promise<Response> => {
    const limited = await rateLimit(request, name, limit);
    if (limited) return limited;
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
    return withUser(request, async ({ user, sql }) => {
      let body: Record<string, unknown> = {};
      if (opts.mutating && request.method !== 'DELETE') {
        try { body = await readJsonBody(request, opts.maxBody ?? 16 * 1024); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
      }
      const out = await fn({ id, user, sql, body, request });
      return out instanceof Response ? out : NextResponse.json(out ?? { ok: true }, { headers: NO_STORE });
    }, { mutating: opts.mutating });
  };
}
