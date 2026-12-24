// app/api/indexnow/route.ts — IndexNow key-file diagnostics (public data; nothing is submitted).
import { NextRequest, NextResponse } from 'next/server';
import { checkIndexNowKey } from '@/lib/integrations/bing/indexnow';
import { validateUrl } from '@/lib/fetch/fetchHtml';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { rateLimit } from '@/lib/security/rateLimit';
import { withRequestBudget } from '@/lib/security/requestBudget';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, 'indexnow', 10);
  if (limited) return limited;
  let body: { url?: unknown; key?: unknown; keyLocation?: unknown };
  try { body = await readJsonBody(request, 4096); } catch (e) { if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status }); throw e; }
  const url = String(body.url ?? ''), key = String(body.key ?? '').trim();
  const v = validateUrl(url);
  if (!v.valid) return NextResponse.json({ error: v.error }, { status: 400 });
  if (!key) return NextResponse.json({ error: 'Enter the IndexNow key.' }, { status: 400 });
  const result = await withRequestBudget(3, 15_000, () => checkIndexNowKey(url, key, typeof body.keyLocation === 'string' && body.keyLocation ? body.keyLocation : null));
  return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
}
