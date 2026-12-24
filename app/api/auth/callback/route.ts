// app/api/auth/callback/route.ts — finishes Google sign-in and starts a session.
import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { authConfig, appOrigin, cookieName, secureCookies } from '@/lib/auth/config';
import { exchangeCode, identityFromIdToken } from '@/lib/auth/google';
import { openFlow, upsertGoogleUser, createSession } from '@/lib/auth/session';
import { getSql } from '@/lib/db/client';
import { rateLimit } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function GET(request: NextRequest) {
  const limited = await rateLimit(request, 'auth-callback', 20);
  if (limited) return limited;
  const cfg = authConfig();
  const sql = getSql();
  const origin = cfg && appOrigin(cfg, request.url);
  if (!cfg || !sql || !origin) return NextResponse.json({ error: 'Accounts are not set up on this server.' }, { status: 501 });
  const flowCookie = cookieName('seo_oauth', origin);
  const fail = (why: string) => {
    const r = NextResponse.redirect(`${origin}/?signin=failed&reason=${encodeURIComponent(why)}`);
    r.cookies.delete(flowCookie);
    return r;
  };
  const q = request.nextUrl.searchParams;
  if (q.get('error')) return fail(q.get('error') === 'access_denied' ? 'cancelled' : 'google');
  const flow = openFlow(request.cookies.get(flowCookie)?.value, cfg.sessionSecret);
  const state = q.get('state') || '', code = q.get('code') || '';
  if (!flow || flow.purpose !== 'sign-in' || !same(state, flow.state) || !code) return fail('state');
  try {
    const tokens = await exchangeCode({ clientId: cfg.clientId, clientSecret: cfg.clientSecret, redirectUri: `${origin}/api/auth/callback`, code, verifier: flow.verifier });
    if (!tokens.id_token) return fail('token');
    const identity = identityFromIdToken(tokens.id_token, { clientId: cfg.clientId, nonce: flow.nonce });
    const { userId } = await upsertGoogleUser(sql, identity);
    const session = await createSession(sql, userId);
    const res = NextResponse.redirect(`${origin}${flow.returnTo}`);
    res.cookies.delete(flowCookie);
    res.cookies.set(cookieName('seo_session', origin), session.token, { httpOnly: true, secure: secureCookies(origin), sameSite: 'lax', path: '/', expires: session.expires });
    res.headers.set('Cache-Control', 'no-store');
    return res;
  } catch (e) {
    console.error('[auth callback]', e instanceof Error ? e.message : e);
    return fail('verify');
  }
}
