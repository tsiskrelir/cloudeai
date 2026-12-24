// app/api/projects/[id]/route.ts — read, change or delete one project.
import { NextRequest, NextResponse } from 'next/server';
import { withUser, NO_STORE } from '@/lib/auth/request';
import { getProject, updateProject, deleteProject } from '@/lib/db/projects';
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
  return withUser(request, async ({ user, sql }) => NextResponse.json({ project: await getProject(sql, user.id, id) }, { headers: NO_STORE }));
}

export async function PATCH(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'projects-write', 60);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => {
    let body: Record<string, unknown>;
    try { body = await readJsonBody(request, 64 * 1024); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
    await updateProject(sql, user.id, id, { name: body.name, profile: body.profile, archived: typeof body.archived === 'boolean' ? body.archived : undefined, priorityPages: body.priorityPages, brandedTerms: body.brandedTerms, crawlSettings: body.crawlSettings });
    return NextResponse.json({ project: await getProject(sql, user.id, id) }, { headers: NO_STORE });
  }, { mutating: true });
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  const limited = await rateLimit(request, 'projects-write', 30);
  if (limited) return limited;
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  return withUser(request, async ({ user, sql }) => { await deleteProject(sql, user.id, id); return NextResponse.json({ ok: true }, { headers: NO_STORE }); }, { mutating: true });
}
