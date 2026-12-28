// The full link check of a single-page audit: every link's HTTP answer.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { NextRequest } from 'next/server';
import { checkLinkStatus, checkLinkBatch } from '../lib/fetch/linkStatus';
import { clearPageLinkCache } from '../lib/fetch/pageLinks';
import { buildLinkView, linkCheckIssues, linkCheckView, manifestTargets, uniqueTargets, LINK_BATCH_SIZE, type LinkStatus, type LinkCheckAttachment } from '../lib/audit/linkCheck';
import { signResult, verifyAttachments } from '../lib/security/signature';
import { effectiveIssues } from '../lib/audit/renderIssues';
import { effectiveChecks, effectiveScore } from '../lib/audit/attachments';
import { runAudit } from '../lib/audit/runAudit';
import type { requestUrl } from '../lib/fetch/request';

type Fetch = typeof requestUrl;
type Answer = number | [number, string] | Error;
/** A fake requestUrl: answers per URL, HEAD and GET alike unless `head` overrides. */
function fake(map: Record<string, Answer | Answer[]>, head: Record<string, number> = {}): Fetch & { calls: string[] } {
  const calls: string[] = [];
  const seen: Record<string, number> = {};
  const f = (async (o: { url: string; method?: string }) => {
    calls.push(`${o.method} ${o.url}`);
    if (o.method === 'HEAD' && head[o.url]) return { status: head[o.url], headers: {} };
    const entry = map[o.url];
    const a = Array.isArray(entry) && !(typeof entry[0] === 'number' && typeof entry[1] === 'string') ? (entry as Answer[])[Math.min((seen[o.url] = (seen[o.url] ?? -1) + 1), (entry as Answer[]).length - 1)] : entry as Answer;
    if (a instanceof Error) throw a;
    if (a === undefined) throw new Error('Request timeout');
    const [status, location] = Array.isArray(a) ? a : [a, undefined];
    return { status, headers: location ? { location } : {} };
  }) as unknown as Fetch & { calls: string[] };
  f.calls = calls;
  return f;
}
const S = 'https://site.example';

describe('one link', () => {
  it('classifies answers through every redirect', async () => {
    const f = fake({
      [`${S}/ok`]: 200, [`${S}/gone`]: 404, [`${S}/410`]: 410,
      [`${S}/old`]: [301, '/moved'], [`${S}/moved`]: 404,
      [`${S}/r`]: [301, `${S}/final`], [`${S}/final`]: 200,
      [`${S}/loop-a`]: [302, '/loop-b'], [`${S}/loop-b`]: [302, '/loop-a'],
      [`${S}/503`]: 503, [`${S}/403`]: 403,
      [`${S}/500`]: [500, 500], [`${S}/blip`]: [500, 200],
      'https://dead-domain.example/': new Error('getaddrinfo ENOTFOUND dead-domain.example'),
      [`${S}/to-dead`]: [301, 'https://dead-domain.example/'],
      [`${S}/slow`]: new Error('Request timeout'),
      [`${S}/private`]: new Error('Blocked: x resolves to a private or reserved address'),
    });
    const s = async (path: string) => checkLinkStatus(path.startsWith('http') ? path : S + path, 'internal', f);
    expect((await s('/ok')).state).toBe('ok');
    expect((await s('/gone')).state).toBe('broken');
    expect((await s('/410')).finalStatus).toBe(410);
    const chain = await s('/old');
    expect(chain).toMatchObject({ state: 'broken', status: 301, finalStatus: 404, finalUrl: `${S}/moved` });
    expect(chain.chain.map((h) => h.status)).toEqual([301, 404]);
    expect(await s('/r')).toMatchObject({ state: 'redirect', finalUrl: `${S}/final`, finalStatus: 200 });
    expect(await s('/loop-a')).toMatchObject({ state: 'broken', error: 'Redirect loop' });
    expect((await s('/503')).state).toBe('unverified');
    expect((await s('/403')).state).toBe('unverified');
    expect((await s('/500')).state).toBe('server-error');
    expect((await s('/blip')).state).toBe('ok');
    expect((await s('https://dead-domain.example/')).state).toBe('unreachable');
    expect(await s('/to-dead')).toMatchObject({ state: 'broken', status: 301 });
    expect((await s('/slow')).state).toBe('unverified');
    expect((await s('/private')).state).toBe('unverified');
  });

  it('confirms a failing HEAD with GET', async () => {
    const f = fake({ [`${S}/spa`]: 200 }, { [`${S}/spa`]: 405 });
    expect((await checkLinkStatus(`${S}/spa`, 'internal', f)).state).toBe('ok');
    expect(f.calls).toEqual([`HEAD ${S}/spa`, `GET ${S}/spa`]);
  });
});

describe('batches', () => {
  it('keeps the order and never sends more than two requests at a time to one host', async () => {
    let active = 0, peak = 0;
    const f = (async (o: { url: string }) => {
      if (o.url.startsWith('https://a.example')) { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 5)); active--; }
      return { status: o.url.endsWith('/9') ? 404 : 200, headers: {} };
    }) as unknown as Fetch;
    const targets = Array.from({ length: 12 }, (_, i) => ({ href: `https://${i % 2 ? 'b' : 'a'}.example/${i}`, kind: 'external' as const }));
    const out = await checkLinkBatch(targets, { concurrency: 8, perHost: 2, fetcher: f });
    expect(out.map((r) => r.href)).toEqual(targets.map((t) => t.href));
    expect(out[9].state).toBe('broken');
    expect(peak).toBeLessThanOrEqual(2);
  });
});

const status = (href: string, kind: 'internal' | 'external', state: LinkStatus['state'], finalStatus: number, chain?: number[]): LinkStatus =>
  ({ href, kind, state, status: chain?.[0] ?? finalStatus, finalStatus, finalUrl: href, chain: (chain ?? [finalStatus]).map((s) => ({ url: href, status: s })) });

describe('issues from the full check', () => {
  it('uses the audit ids and severities and lists every affected URL', () => {
    const rows = [
      status(`${S}/a`, 'internal', 'broken', 404), status(`${S}/b`, 'internal', 'redirect', 200, [301, 200]), status(`${S}/c`, 'internal', 'server-error', 500),
      status('https://x.example/', 'external', 'unreachable', 0), status('https://y.example/p', 'external', 'broken', 410), status('https://z.example/', 'external', 'server-error', 502),
      status('https://w.example/', 'external', 'unverified', 403), status(`${S}/d`, 'internal', 'ok', 200),
    ];
    const view = buildLinkView(rows, { internalUrls: [{ href: `${S}/a`, text: 'Tours' }], paginationUrls: [{ href: `${S}/a`, text: '2' }] }, { total: 8, onPage: 8, fetchedAt: 'now' });
    expect(view.complete).toBe(true);
    const issues = linkCheckIssues(view);
    const by = Object.fromEntries(issues.map((i) => [i.id, i]));
    expect(by['broken-internal-links']).toMatchObject({ severity: 'high', issue: '1 internal link(s) are broken' });
    expect(by['broken-internal-links'].details).toContain(`${S}/a ("Tours"): HTTP 404`);
    expect(by['broken-pagination-links'].severity).toBe('high');
    expect(by['internal-link-server-errors'].severity).toBe('high');
    expect(by['broken-external-links']).toMatchObject({ severity: 'medium', issue: '2 external link(s) are broken' });
    expect(by['broken-external-links'].details).toContain('domain not found');
    expect(by['external-link-server-errors']).toMatchObject({ severity: 'low', status: 'warning' });
    expect(by['redirect-links'].details).toContain('301 → 200');
    // Not verified is never an issue.
    expect(issues.some((i) => i.details?.includes('w.example'))).toBe(false);
  });

  it('says when it saw only a sample, and lists more than 60 problems in the table', () => {
    const many = Array.from({ length: 70 }, (_, i) => status(`${S}/x${i}`, 'internal', 'broken', 404));
    const sample = linkCheckIssues(buildLinkView(many.slice(0, 20), {}, { total: 20, onPage: 70, fetchedAt: null, sample: true }));
    expect(sample[0].details).toContain('Sample: 20 of 70');
    const full = linkCheckIssues(buildLinkView(many, {}, { total: 70, onPage: 70, fetchedAt: 'now' }));
    expect(full[0].issue).toBe('70 internal link(s) are broken');
    expect(full[0].details).toContain('… and 10 more in the link status table');
  });
});

describe('the attachment', () => {
  const url = `${S}/page`;
  const html = '<html lang="en"><head><title>Page title for links test</title></head><body><h1>Links</h1>'
    + Array.from({ length: 30 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join('') + '</body></html>';

  it('replaces the sampled findings in issues, checks and score, and survives a share only when signed', async () => {
    const audit = await runAudit(html, url);
    // The audit saw no problem (as with a sample that missed the broken link).
    expect(effectiveIssues(audit).some((i) => i.id === 'broken-internal-links')).toBe(false);
    const before = effectiveScore(audit);
    const links = Array.from({ length: 30 }, (_, i) => status(`${S}/p${i}`, 'internal', i === 25 ? 'broken' : 'ok', i === 25 ? 404 : 200));
    const batch = signResult({ kind: 'link-batch' as const, url, from: 0, to: 30, fetchedAt: new Date().toISOString(), links });
    const withCheck = { ...audit, linkCheck: { url, total: 30, batches: [batch] } as LinkCheckAttachment };
    const broken = effectiveIssues(withCheck).find((i) => i.id === 'broken-internal-links');
    expect(broken?.details).toContain(`${S}/p25 ("Page 25"): HTTP 404`);
    expect(effectiveScore(withCheck)).toBeLessThan(before);
    expect(effectiveChecks(withCheck).find((c) => c.id === 'internal-http')?.status).toBe('failed');
    expect(linkCheckView(withCheck)?.complete).toBe(true);

    const shared = JSON.parse(JSON.stringify(withCheck)) as Record<string, unknown>;
    verifyAttachments(shared);
    expect((shared.linkCheck as LinkCheckAttachment).batches).toHaveLength(1);
    const forged = JSON.parse(JSON.stringify(withCheck));
    forged.linkCheck.batches[0].links[25].state = 'ok';
    verifyAttachments(forged);
    expect(forged.linkCheck).toBeUndefined();
  });

  it('collects every unique target, beyond the 300 kept for display', async () => {
    const big = '<html><body>' + Array.from({ length: 450 }, (_, i) => `<a href="/q${i}#x">q</a><a href="/q${i}">again</a>`).join('') + '<a href="https://other.example/">o</a></body></html>';
    const audit = await runAudit(big, url);
    expect(audit.links.internalUrls).toHaveLength(300);
    expect(audit.links.allTargets?.internal).toHaveLength(450);
    expect(JSON.stringify(audit.links)).not.toContain('allTargets');
    expect(uniqueTargets([audit.links.allTargets!.internal]).list).toHaveLength(450);
    expect(manifestTargets({ internal: ['a'], external: ['b'] })).toEqual([{ href: 'a', kind: 'internal' }, { href: 'b', kind: 'external' }]);
  });
});

describe('POST /api/audit/links', () => {
  let server: http.Server;
  let base = '';
  beforeAll(async () => {
    vi.stubEnv('SEO_AUDIT_ALLOW_PRIVATE_HOSTS', '1');
    server = http.createServer((req, res) => {
      if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }).end('<html><body>' + Array.from({ length: 45 }, (_, i) => `<a href="/p${i}">p${i}</a>`).join('') + '</body></html>'); return; }
      if (req.url === '/p25') { res.writeHead(404).end('missing'); return; }
      if (req.url === '/p3') { res.writeHead(301, { location: '/p4' }).end(); return; }
      res.writeHead(200, { 'content-type': 'text/html' }).end('<p>ok</p>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server.close(); vi.unstubAllEnvs(); });

  const call = async (body: unknown) => {
    const { POST } = await import('../app/api/audit/links/route');
    const res = await POST(new NextRequest('http://localhost/api/audit/links', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${Math.floor(Math.random() * 200)}` }, body: JSON.stringify(body) }));
    return { status: res.status, data: await res.json() };
  };
  const manifest = (over: Record<string, unknown> = {}) => signResult({ kind: 'link-manifest' as const, url: `${base}/`, issuedAt: new Date().toISOString(), internal: Array.from({ length: 45 }, (_, i) => `${base}/p${i}`), external: [], internalTotal: 45, externalTotal: 0, ...over });

  it('finds the broken link deep in the page, in batches of 40', async () => {
    const m = manifest();
    const first = await call({ manifest: m, from: 0 });
    expect(first.status).toBe(200);
    expect(first.data.links).toHaveLength(LINK_BATCH_SIZE);
    const p25 = first.data.links.find((l: LinkStatus) => l.href === `${base}/p25`);
    expect(p25).toMatchObject({ state: 'broken', finalStatus: 404 });
    expect(first.data.links.find((l: LinkStatus) => l.href === `${base}/p3`)).toMatchObject({ state: 'redirect', finalUrl: `${base}/p4` });
    const second = await call({ manifest: m, from: 40 });
    expect(second.data).toMatchObject({ from: 40, to: 45 });
    expect(second.data.links).toHaveLength(5);
    expect(typeof second.data.signature).toBe('string');
  });

  it('works when another function signed the list with another key (production without SHARE_SECRET)', async () => {
    vi.stubEnv('SHARE_SECRET', 'key-of-the-audit-function-0123456789');
    const m = manifest();
    vi.stubEnv('SHARE_SECRET', 'key-of-the-links-function-9876543210');
    clearPageLinkCache();
    const first = await call({ manifest: m, from: 0 });
    expect(first.status).toBe(200);
    expect(first.data.links.find((l: LinkStatus) => l.href === `${base}/p25`)).toMatchObject({ state: 'broken', finalStatus: 404 });
    expect((await call({ manifest: m, from: 40 })).data.links).toHaveLength(5);
    vi.stubEnv('SHARE_SECRET', '');
  });

  it('never requests a URL the page does not link to', async () => {
    const m = manifest();
    clearPageLinkCache();
    const forged = await call({ manifest: { ...m, internal: ['http://169.254.169.254/latest/meta-data/', 'https://victim.example/', ...m.internal] }, from: 0 });
    expect(forged.status).toBe(200);
    expect(forged.data.links.slice(0, 2).map((l: LinkStatus) => [l.state, l.status, l.error])).toEqual([
      ['unverified', 0, 'Not found on the page when it was loaded again'], ['unverified', 0, 'Not found on the page when it was loaded again']]);
    expect((await call({ manifest: { ...m, signature: undefined }, from: 0 })).status).toBe(200);
    clearPageLinkCache();
    const gone = await call({ manifest: { ...m, url: `${base}/p25`, signature: undefined }, from: 0 });
    expect(gone.status).toBe(502);
    expect(gone.data.error).toContain('HTTP 404');
  });

  it('refuses malformed and stale signed lists', async () => {
    const m = manifest();
    expect((await call({ manifest: { ...m, url: 'file:///etc/passwd', signature: undefined }, from: 0 })).status).toBe(400);
    expect((await call({ manifest: manifest({ issuedAt: new Date(Date.now() - 31 * 60_000).toISOString() }), from: 0 })).status).toBe(410);
    expect((await call({ manifest: m, from: 45 })).status).toBe(400);
    expect((await call({ manifest: m, from: 1.5 })).status).toBe(400);
  });
});
