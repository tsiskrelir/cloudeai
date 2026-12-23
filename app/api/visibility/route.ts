// app/api/visibility/route.ts
//
// GET: whether an optional search-results provider is configured (never the key).
// POST: one visibility search through it, budgeted, cached and rate limited.
import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { providerSearch, providerStatus, ProviderError } from '@/lib/visibility/provider';
import type { VisibilityEngine } from '@/lib/visibility/search';

export const runtime = 'nodejs';
export const maxDuration = 30;

export async function GET() {
  return NextResponse.json(providerStatus());
}

export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, 'visibility', 20);
  if (limited) return limited;
  let body: { url?: unknown; engine?: unknown; query?: unknown };
  try {
    body = await readJsonBody(request, 8 * 1024);
  } catch (e) {
    if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }
  const engine = body.engine === 'bing' ? 'bing' : body.engine === 'google' ? 'google' : null;
  const query = typeof body.query === 'string' ? body.query.trim().slice(0, 300) : '';
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  if (!engine || !query || !/^https?:\/\//i.test(url)) return NextResponse.json({ error: 'engine, query and url are required' }, { status: 400 });
  try {
    const answer = await providerSearch(engine as VisibilityEngine, query, url);
    return NextResponse.json({ ...answer, at: new Date().toISOString() });
  } catch (e) {
    if (e instanceof ProviderError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: 'The search failed' }, { status: 500 });
  }
}
