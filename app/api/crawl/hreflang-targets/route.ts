// Checks hreflang targets on other domains (outside the crawl scope), on request.
import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { withRequestBudget } from '@/lib/security/requestBudget';
import { checkTargets, MAX_TARGETS, type TargetPair } from '@/lib/crawl/hreflangTargets';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, 'hreflang-targets', 6);
  if (limited) return limited;
  let body: { pairs?: unknown };
  try { body = await readJsonBody(request, 64 * 1024); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
  const pairs = (Array.isArray(body.pairs) ? body.pairs : []).filter((p): p is TargetPair => !!p && typeof p === 'object' && ['page', 'lang', 'target'].every((k) => typeof (p as Record<string, unknown>)[k] === 'string')).slice(0, MAX_TARGETS);
  if (!pairs.length) return NextResponse.json({ error: 'No targets' }, { status: 400 });
  // Each target is one page fetch with up to 10 redirect hops.
  const results = await withRequestBudget(MAX_TARGETS * 11, 55_000, () => checkTargets(pairs));
  return NextResponse.json({ results }, { headers: { 'Cache-Control': 'no-store' } });
}
