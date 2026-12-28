// app/api/me/route.ts — whether accounts are available, and who is signed in.
import { NextRequest, NextResponse } from 'next/server';
import { accountsStatus } from '@/lib/auth/config';
import { currentUser, sameOrigin, sessionCookieName, NO_STORE } from '@/lib/auth/request';
import { deleteAccount } from '@/lib/auth/account';
import { revokeGoogleToken } from '@/lib/integrations/oauth/google';
import { listWorkspaces } from '@/lib/db/projects';
import { rateLimit } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const limited = await rateLimit(request, 'me', 120);
  if (limited) return limited;
  const status = accountsStatus();
  if (!status.enabled) return NextResponse.json({ accounts: false }, { headers: NO_STORE });
  const ctx = await currentUser(request);
  if (!ctx) return NextResponse.json({ accounts: true, user: null }, { headers: NO_STORE });
  const workspaces = await listWorkspaces(ctx.sql, ctx.user.id);
  return NextResponse.json({ accounts: true, user: { id: ctx.user.id, email: ctx.user.email, name: ctx.user.name }, workspaces }, { headers: NO_STORE });
}

/**
 * Deletes the signed-in user's account. The body must repeat the account's
 * e-mail address. Google grants made by the user are revoked at Google.
 */
export async function DELETE(request: NextRequest) {
  const limited = await rateLimit(request, 'me-delete', 5);
  if (limited) return limited;
  if (!accountsStatus().enabled) return NextResponse.json({ error: 'Accounts are not set up on this server.' }, { status: 501, headers: NO_STORE });
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Cross-site request refused.' }, { status: 403, headers: NO_STORE });
  const ctx = await currentUser(request);
  if (!ctx) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: NO_STORE });
  const body = await request.json().catch(() => ({})) as { confirm?: unknown };
  if (typeof body.confirm !== 'string' || body.confirm.trim().toLowerCase() !== ctx.user.email.toLowerCase()) {
    return NextResponse.json({ error: 'Type your e-mail address to confirm.' }, { status: 400, headers: NO_STORE });
  }
  try {
    const r = await deleteAccount(ctx.sql, ctx.user.id);
    await Promise.all(r.googleTokens.map((t) => revokeGoogleToken(t)));
    const res = NextResponse.json({ ok: true, workspacesDeleted: r.workspacesDeleted, workspacesLeft: r.workspacesLeft, connectionsRemoved: r.connectionsRemoved }, { headers: NO_STORE });
    const name = sessionCookieName(request);
    if (name) res.cookies.delete(name);
    return res;
  } catch (e) {
    console.error('[account delete]', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'The account could not be deleted. Nothing was changed.' }, { status: 500, headers: NO_STORE });
  }
}
