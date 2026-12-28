// app/api/audit/links/route.ts
//
// Checks one batch of a page's links (HTTP status through every redirect).
// The browser sends the link list the audit returned and the index to start
// from. Only URLs the audited page really links to are requested, so the
// endpoint cannot be used to fetch arbitrary URLs: a list signed by this
// server (recent, valid signature) is trusted as it is; otherwise (no
// SHARE_SECRET, so another function signed it with another key) the server
// loads the page again and checks only links that are on it
// (lib/fetch/pageLinks.ts). Each answer is signed and attached to the audit in
// the browser (see lib/audit/linkCheck.ts).
import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { signResult, verifyResult } from '@/lib/security/signature';
import { withRequestBudget } from '@/lib/security/requestBudget';
import { checkLinkBatch } from '@/lib/fetch/linkStatus';
import { pageLinkTargets, PageLinksError } from '@/lib/fetch/pageLinks';
import { LINK_BATCH_SIZE, LINK_MANIFEST_TTL_MS, MAX_MANIFEST_LINKS, manifestTargets, type LinkBatch, type LinkManifest, type LinkStatus } from '@/lib/audit/linkCheck';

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
    if (!m || typeof m !== 'object' || m.kind !== 'link-manifest' || typeof m.url !== 'string' || !/^https?:\/\//i.test(m.url) || typeof m.issuedAt !== 'string'
      || !strings(m.internal, MAX_MANIFEST_LINKS) || !strings(m.external, MAX_MANIFEST_LINKS)) {
      return NextResponse.json({ error: 'Invalid link list: run the audit again.' }, { status: 400 });
    }
    const signed = verifyResult(m);
    const age = Date.now() - Date.parse(m.issuedAt);
    if (signed && !(age >= -60_000 && age <= LINK_MANIFEST_TTL_MS)) {
      return NextResponse.json({ error: 'This audit is older than 30 minutes: run it again to check its links.' }, { status: 410 });
    }
    const targets = manifestTargets(m);
    const from = typeof body.from === 'number' && Number.isInteger(body.from) ? body.from : -1;
    if (from < 0 || from >= targets.length) return NextResponse.json({ error: 'Invalid batch start.' }, { status: 400 });
    const to = Math.min(targets.length, from + LINK_BATCH_SIZE);

    // Up to 5 hops and one retry per link; the budget ends a batch on time on slow sites.
    let links: LinkStatus[];
    try {
      links = await withRequestBudget(LINK_BATCH_SIZE * 8 + 10, 50_000, async () => {
        const slice = targets.slice(from, to);
        // Unverifiable list: request only what the page really links to.
        const onPage = signed ? null : await pageLinkTargets(m.url);
        const allowed = onPage ? slice.filter((t) => onPage.has(t.href)) : slice;
        const checked = await checkLinkBatch(allowed, { concurrency: 8, perHost: 2 });
        const byHref = new Map(checked.map((l) => [l.href, l]));
        return slice.map((t) => byHref.get(t.href) ?? { href: t.href, kind: t.kind, status: 0, chain: [], finalUrl: null, finalStatus: 0, state: 'unverified' as const, error: 'Not found on the page when it was loaded again' });
      });
    } catch (e) {
      if (e instanceof PageLinksError) return NextResponse.json({ error: e.message }, { status: 502 });
      throw e;
    }
    const batch: LinkBatch = { kind: 'link-batch', url: m.url, from, to, fetchedAt: new Date().toISOString(), links };
    return NextResponse.json(signResult(batch), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[AuditLinks]', error instanceof Error ? error.message : 'error');
    return NextResponse.json({ error: 'Link check failed' }, { status: 500 });
  }
}
