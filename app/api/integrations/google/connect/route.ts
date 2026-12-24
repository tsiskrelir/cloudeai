// app/api/integrations/google/connect/route.ts — starts a Google grant for
// Search Console or Analytics (offline, PKCE, state, nonce) for a workspace.
import { NextRequest, NextResponse } from 'next/server';
import { authConfig, appOrigin, cookieName, secureCookies } from '@/lib/auth/config';
import { randomToken } from '@/lib/auth/google';
import { sealFlow, safeReturnTo } from '@/lib/auth/session';
import { currentUser } from '@/lib/auth/request';
import { connectUrl, type GoogleProduct } from '@/lib/integrations/oauth/google';
import { requireWorkspace, isUuid } from '@/lib/db/authz';
import { encryptionConfigured } from '@/lib/security/crypto';
import { rateLimit } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const limited = await rateLimit(request, 'connect', 20);
  if (limited) return limited;
  const cfg = authConfig();
  const origin = cfg && appOrigin(cfg, request.url);
  if (!cfg || !origin) return NextResponse.json({ error: 'Accounts are not set up on this server.' }, { status: 501 });
  if (!encryptionConfigured()) return NextResponse.json({ error: 'INTEGRATION_ENCRYPTION_KEY is not set: connections cannot be stored safely.' }, { status: 501 });
  const ctx = await currentUser(request);
  if (!ctx) return NextResponse.redirect(`${origin}/api/auth/login?returnTo=/projects`);
  const q = request.nextUrl.searchParams;
  const product = q.get('product') as GoogleProduct;
  const workspaceId = q.get('workspace') || '';
  if (!['google-search-console', 'google-analytics'].includes(product) || !isUuid(workspaceId)) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  try { await requireWorkspace(ctx.sql, ctx.user.id, workspaceId, 'editor'); } catch { return NextResponse.json({ error: 'Not found.' }, { status: 404 }); }
  const flow = { state: randomToken(), verifier: randomToken(48), nonce: randomToken(), returnTo: safeReturnTo(q.get('returnTo')), purpose: 'connect', exp: Date.now() + 10 * 60_000, extra: { product, workspaceId, userId: ctx.user.id } };
  const res = NextResponse.redirect(connectUrl({ clientId: cfg.clientId, redirectUri: `${origin}/api/integrations/google/callback`, product, state: flow.state, nonce: flow.nonce, verifier: flow.verifier, loginHint: ctx.user.email }));
  res.cookies.set(cookieName('seo_connect', origin), sealFlow(flow, cfg.sessionSecret), { httpOnly: true, secure: secureCookies(origin), sameSite: 'lax', path: '/', maxAge: 600 });
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
