// app/api/projects/[id]/issues/route.ts — accepted exceptions of a project.
import { NextRequest, NextResponse } from 'next/server';
import { withUser, NO_STORE } from '@/lib/auth/request';
import { acceptedIssues, setIssueDecision } from '@/lib/db/crawls';
import { isUuid } from '@/lib/db/authz';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { rateLimit } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';
type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'projects', 120);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => NextResponse.json({ accepted: Object.fromEntries(await acceptedIssues(sql, user.id, id)) }, { headers: NO_STORE }));
}

export async function POST(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'projects-write', 60);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => {
    let body: { issueId?: unknown; accepted?: unknown; note?: unknown };
    try { body = await readJsonBody(request, 8 * 1024); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
    await setIssueDecision(sql, user.id, id, String(body.issueId ?? ''), body.accepted === true, typeof body.note === 'string' ? body.note : null);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }, { mutating: true });
}
