// app/api/me/route.ts — whether accounts are available, and who is signed in.
import { NextRequest, NextResponse } from 'next/server';
import { accountsStatus } from '@/lib/auth/config';
import { currentUser, NO_STORE } from '@/lib/auth/request';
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
