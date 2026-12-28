// app/api/audit/links/route.ts
//
// Checks one batch of a page's links (HTTP status through every redirect).
// The browser sends the signed link manifest the audit returned and the index
// to start from; only URLs from a valid, recent manifest are requested, so the
// endpoint cannot be used to fetch arbitrary URLs. Each answer is signed and
// attached to the audit in the browser (see lib/audit/linkCheck.ts).
import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { signResult, verifyResult } from '@/lib/security/signature';
import { withRequestBudget } from '@/lib/security/requestBudget';
import { checkLinkBatch } from '@/lib/fetch/linkStatus';
import { LINK_BATCH_SIZE, LINK_MANIFEST_TTL_MS, MAX_MANIFEST_LINKS, manifestTargets, type LinkBatch, type LinkManifest } from '@/lib/audit/linkCheck';

export const runtime = 'nodejs';
export const maxDuration = 60;

const strings = (v: unknown, max: number): v is string[] => Array.isArray(v) && v.length <= max && v.every((x) => typeof x === 'string' && x.length <= 4096);

export async function POST(request: NextRequest) {
  try {
    const limited = await rateLimit(request, 'auditlinks', 60);
    if (limited) return limited;
    let body: { manifest?: unknown; from?: unknown };
    try {
      body = await readJsonBody(request, 512 * 1024);
    } catch (e) {
      if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }
    const m = body?.manifest as LinkManifest | undefined;
    if (!m || typeof m !== 'object' || m.kind !== 'link-manifest' || typeof m.url !== 'string' || typeof m.issuedAt !== 'string'
      || !strings(m.internal, MAX_MANIFEST_LINKS) || !strings(m.external, MAX_MANIFEST_LINKS) || !verifyResult(m)) {
      return NextResponse.json({ error: 'Invalid link list: run the audit again.' }, { status: 400 });
    }
    const age = Date.now() - Date.parse(m.issuedAt);
    if (!(age >= -60_000 && age <= LINK_MANIFEST_TTL_MS)) {
      return NextResponse.json({ error: 'This audit is older than 30 minutes: run it again to check its links.' }, { status: 410 });
    }
    const targets = manifestTargets(m);
    const from = typeof body.from === 'number' && Number.isInteger(body.from) ? body.from : -1;
    if (from < 0 || from >= targets.length) return NextResponse.json({ error: 'Invalid batch start.' }, { status: 400 });
    const to = Math.min(targets.length, from + LINK_BATCH_SIZE);

    // Up to 5 hops and one retry per link; the budget ends a batch on time on slow sites.
    const links = await withRequestBudget(LINK_BATCH_SIZE * 8, 50_000, () => checkLinkBatch(targets.slice(from, to), { concurrency: 8, perHost: 2 }));
    const batch: LinkBatch = { kind: 'link-batch', url: m.url, from, to, fetchedAt: new Date().toISOString(), links };
    return NextResponse.json(signResult(batch), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[AuditLinks]', error instanceof Error ? error.message : 'error');
    return NextResponse.json({ error: 'Link check failed' }, { status: 500 });
  }
}
