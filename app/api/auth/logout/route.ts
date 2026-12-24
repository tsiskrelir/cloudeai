// app/api/auth/logout/route.ts — ends the session (POST, same origin only).
import { NextRequest, NextResponse } from 'next/server';
import { getSql } from '@/lib/db/client';
import { revokeSession } from '@/lib/auth/session';
import { sameOrigin, sessionCookieName, NO_STORE } from '@/lib/auth/request';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const name = sessionCookieName(request);
  const sql = getSql();
  if (!name || !sql) return NextResponse.json({ ok: true }, { headers: NO_STORE });
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Cross-site request refused.' }, { status: 403, headers: NO_STORE });
  const token = request.cookies.get(name)?.value;
  if (token) await revokeSession(sql, token);
  const res = NextResponse.json({ ok: true }, { headers: NO_STORE });
  res.cookies.delete(name);
  return res;
}
