// app/api/integrations/google/callback/route.ts — stores a Google grant
// (encrypted refresh token) as a connection of the workspace.
import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { authConfig, appOrigin, cookieName } from '@/lib/auth/config';
import { exchangeCode, identityFromIdToken } from '@/lib/auth/google';
import { openFlow } from '@/lib/auth/session';
import { currentUser } from '@/lib/auth/request';
import { grantedAll, PRODUCT_SCOPES, revokeGoogleToken, type GoogleProduct } from '@/lib/integrations/oauth/google';
import { saveConnection } from '@/lib/integrations/connections';
import { rateLimit } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function GET(request: NextRequest) {
  const limited = await rateLimit(request, 'connect-callback', 20);
  if (limited) return limited;
  const cfg = authConfig();
  const origin = cfg && appOrigin(cfg, request.url);
  if (!cfg || !origin) return NextResponse.json({ error: 'Accounts are not set up on this server.' }, { status: 501 });
  const flowCookie = cookieName('seo_connect', origin);
  const flow = openFlow(request.cookies.get(flowCookie)?.value, cfg.sessionSecret);
  const back = (status: string) => {
    const to = flow?.returnTo && flow.returnTo !== '/' ? flow.returnTo : '/projects';
    const r = NextResponse.redirect(`${origin}${to}${to.includes('?') ? '&' : '?'}connect=${status}`);
    r.cookies.delete(flowCookie);
    return r;
  };
  const q = request.nextUrl.searchParams;
  if (q.get('error')) return back(q.get('error') === 'access_denied' ? 'cancelled' : 'failed');
  const ctx = await currentUser(request);
  if (!flow || flow.purpose !== 'connect' || !ctx || flow.extra?.userId !== ctx.user.id || !same(q.get('state') || '', flow.state) || !q.get('code')) return back('failed');
  const product = flow.extra!.product as GoogleProduct;
  try {
    const tokens = await exchangeCode({ clientId: cfg.clientId, clientSecret: cfg.clientSecret, redirectUri: `${origin}/api/integrations/google/callback`, code: q.get('code')!, verifier: flow.verifier });
    if (!grantedAll(tokens, product)) { if (tokens.refresh_token) await revokeGoogleToken(tokens.refresh_token); return back('scope-missing'); }
    if (!tokens.refresh_token) return back('no-refresh-token');
    const identity = tokens.id_token ? identityFromIdToken(tokens.id_token, { clientId: cfg.clientId, nonce: flow.nonce }) : null;
    await saveConnection(ctx.sql, ctx.user.id, flow.extra!.workspaceId, { provider: product, authKind: 'oauth', accountLabel: identity?.email ?? null, scopes: PRODUCT_SCOPES[product], secret: tokens.refresh_token });
    return back('ok');
  } catch (e) {
    console.error('[connect callback]', e instanceof Error ? e.message : e);
    return back('failed');
  }
}
