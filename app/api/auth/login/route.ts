// app/api/auth/login/route.ts — starts Google sign-in (PKCE, state, nonce).
import { NextRequest, NextResponse } from 'next/server';
import { authConfig, appOrigin, cookieName, secureCookies } from '@/lib/auth/config';
import { authorizationUrl, randomToken } from '@/lib/auth/google';
import { sealFlow, safeReturnTo } from '@/lib/auth/session';
import { rateLimit } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const limited = await rateLimit(request, 'auth-login', 20);
  if (limited) return limited;
  const cfg = authConfig();
  const origin = cfg && appOrigin(cfg, request.url);
  if (!cfg || !origin) return NextResponse.json({ error: 'Accounts are not set up on this server.' }, { status: 501 });
  const flow = { state: randomToken(), verifier: randomToken(48), nonce: randomToken(), returnTo: safeReturnTo(request.nextUrl.searchParams.get('returnTo')), purpose: 'sign-in', exp: Date.now() + 10 * 60_000 };
  const res = NextResponse.redirect(authorizationUrl({ clientId: cfg.clientId, redirectUri: `${origin}/api/auth/callback`, state: flow.state, nonce: flow.nonce, verifier: flow.verifier }));
  res.cookies.set(cookieName('seo_oauth', origin), sealFlow(flow, cfg.sessionSecret), { httpOnly: true, secure: secureCookies(origin), sameSite: 'lax', path: '/', maxAge: 600 });
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
