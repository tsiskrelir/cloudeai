// app/api/projects/route.ts — list and create projects of the signed-in user.
import { NextRequest, NextResponse } from 'next/server';
import { withUser, NO_STORE } from '@/lib/auth/request';
import { createProject, listProjects } from '@/lib/db/projects';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { rateLimit } from '@/lib/security/rateLimit';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const limited = await rateLimit(request, 'projects', 120);
  if (limited) return limited;
  return withUser(request, async ({ user, sql }) => NextResponse.json({ projects: await listProjects(sql, user.id, { workspaceId: request.nextUrl.searchParams.get('workspace') || undefined, includeArchived: request.nextUrl.searchParams.get('archived') === '1' }) }, { headers: NO_STORE }));
}

export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, 'projects-write', 30);
  if (limited) return limited;
  return withUser(request, async ({ user, sql }) => {
    let body: { workspaceId?: string; name?: string; startUrl?: string; profile?: string };
    try { body = await readJsonBody(request, 8 * 1024); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
    if (!body.workspaceId) return NextResponse.json({ error: 'workspaceId is required' }, { status: 400 });
    const project = await createProject(sql, user.id, body.workspaceId, { name: body.name, startUrl: body.startUrl, profile: body.profile });
    return NextResponse.json({ project }, { status: 201, headers: NO_STORE });
  }, { mutating: true });
}
