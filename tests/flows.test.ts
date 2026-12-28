// Redirect path and canonical cluster diagrams, and project reports as PDF.
import { describe, expect, it } from 'vitest';
import { redirectPaths, canonicalFlows, flowUrlsFromHistoric, historicUrlKey, type FlowUrl } from '../lib/crawl/flows';
import { redirectGroupsHtml, canonicalFlowsHtml } from '../lib/report/flowsHtml';
import { crawlScope, type HistoricUrl } from '../lib/crawl/history';
import { DEFAULT_SETTINGS } from '../lib/crawl/engine';
import type { ParamHandling } from '../lib/crawl/url';

const H = 'https://site.example';
const page = (url: string, over: Partial<FlowUrl> = {}): FlowUrl => ({ url, status: 200, observed: true, canonical: null, ...over });
const redirect = (url: string, hops: [string, number][], finalUrl: string, over: Partial<FlowUrl> = {}): FlowUrl =>
  ({ url, status: hops[0][1], observed: true, redirects: hops.map(([u, s]) => ({ url: u, status: s })), finalUrl, ...over });

describe('redirect paths', () => {
  const urls: FlowUrl[] = [
    page(`${H}/new`), page(`${H}/gone`, { status: 404 }),
    redirect(`${H}/a`, [[`${H}/a`, 301]], `${H}/new`),
    redirect(`${H}/b`, [[`${H}/b`, 301], [`${H}/b2`, 302]], `${H}/new`),
    redirect(`${H}/c`, [[`${H}/c`, 308]], `${H}/gone`),
    redirect(`${H}/d`, [[`${H}/d`, 301], [`http://site.example/d`, 301]], `http://site.example/d2`),
    redirect(`${H}/e`, [[`${H}/e`, 301], [`${H}/f`, 301]], `${H}/e`, { loop: true }),
    redirect(`${H}/x`, [[`${H}/x`, 301]], 'https://other.example/'),
  ];
  const groups = redirectPaths(urls);

  it('groups paths by destination, with every hop and the destination status', () => {
    const toNew = groups.find((g) => g.target === `${H}/new`)!;
    expect(toNew.paths.map((p) => p.from).sort()).toEqual([`${H}/a`, `${H}/b`]);
    expect(toNew.targetStatus).toBe(200);
    const chain = toNew.paths.find((p) => p.from === `${H}/b`)!;
    expect(chain.nodes).toEqual([{ url: `${H}/b`, status: 301 }, { url: `${H}/b2`, status: 302 }, { url: `${H}/new`, status: 200 }]);
    expect(chain.problems).toEqual(['chain']); // the 302 is not the first hop
    expect(toNew.paths[0].from).toBe(`${H}/b`); // problems first
  });

  it('names loops, error destinations, downgrades and other hosts, worst first', () => {
    expect(groups[0]).toMatchObject({ loop: true, target: `${H}/e`, problems: ['loop'] });
    expect(groups.find((g) => g.target === `${H}/gone`)?.problems).toEqual(['broken-target']);
    expect(groups.find((g) => g.target === 'http://site.example/d2')?.problems).toContain('downgrade');
    expect(groups.find((g) => g.target === 'https://other.example/')).toMatchObject({ targetStatus: 0, problems: ['cross-host'] });
    expect(groups.findIndex((g) => g.target === `${H}/gone`)).toBeLessThan(groups.findIndex((g) => g.target === `${H}/new`));
  });

  it('draws boxes and arrows with status words, escaping URLs', () => {
    const evil = redirectPaths([page(`${H}/t`), redirect(`${H}/<script>alert(1)</script>`, [[`${H}/<script>alert(1)</script>`, 302]], `${H}/t`)]);
    const html = redirectGroupsHtml(evil, 10, 10);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('302 →');
    expect(html).toContain('temporary');
    expect(html).toContain('200 OK');
    expect(redirectGroupsHtml(groups, 2, 1)).toContain('more destinations are listed');
  });
});

describe('canonical clusters', () => {
  const urls: FlowUrl[] = [
    page(`${H}/p?a=1`, { canonical: `${H}/p` }), page(`${H}/p?a=2`, { canonical: `${H}/p` }), page(`${H}/p`, { canonical: `${H}/p` }),
    page(`${H}/q?x`, { canonical: `${H}/q` }), redirect(`${H}/q`, [[`${H}/q`, 301]], `${H}/q2`), page(`${H}/q2`),
    page(`${H}/r?x`, { canonical: `${H}/r` }), page(`${H}/r`, { canonical: `${H}/s` }), page(`${H}/s`),
    page(`${H}/n?x`, { canonical: `${H}/n` }), page(`${H}/n`, { noindex: true }),
    page(`${H}/m?x`, { canonical: `${H}/missing` }),
  ];
  const flows = canonicalFlows(urls);
  const of = (t: string) => flows.find((f) => f.target === `${H}/${t}`)!;

  it('shows the target state and where a bad target sends search engines next', () => {
    expect(of('p')).toMatchObject({ targetState: 'indexable', members: [`${H}/p?a=1`, `${H}/p?a=2`], next: null });
    expect(of('q')).toMatchObject({ targetState: 'redirect', next: { url: `${H}/q2`, via: 'redirect', status: 200 } });
    expect(of('r')).toMatchObject({ targetState: 'canonicalised', next: { url: `${H}/s`, via: 'canonical' } });
    expect(of('n').targetState).toBe('noindex');
    expect(of('missing').targetState).toBe('not-crawled');
    expect(flows.slice(-2).map((f) => f.target)).toEqual([`${H}/p`, `${H}/s`]); // problem targets first, then by size
    const html = canonicalFlowsHtml(flows, 10, 1);
    expect(html).toContain('Target: Redirects');
    expect(html).toContain('and 1 more pages');
  });

  it('matches canonicals of a saved crawl with its own URL rules', () => {
    const scope = (params: ParamHandling, stripParams: string[]) => crawlScope({ ...DEFAULT_SETTINGS, params, stripParams }, `${H}/`);
    const saved: FlowUrl[] = [page(`${H}/a`, { canonical: `${H}/a?utm_source=test` }), page(`${H}/b?x=1&y=2`, { canonical: `${H}/b?y=2&x=1` }), page(`${H}/c`, { canonical: `${H}/c?sid=9` })];
    const byTracking = canonicalFlows(saved, historicUrlKey(scope('strip-tracking', ['sid'])));
    expect(byTracking).toEqual([]); // every page names itself once the rules apply
    const raw = canonicalFlows(saved, historicUrlKey(scope('keep', [])));
    expect(raw.map((f) => [f.target, f.targetState])).toEqual([[`${H}/a?utm_source=test`, 'not-crawled'], [`${H}/c?sid=9`, 'not-crawled']]);
    expect(historicUrlKey('not json')(`${H}/x?b=1&a=2`)).toBe(`${H}/x?a=2&b=1`);
  });

  it('works on a saved crawl', () => {
    const u = (url: string, over: Partial<HistoricUrl> = {}): HistoricUrl => ({ url, status: 200, observed: true, indexable: true, canonical: url, title: null, description: null, h1: '', hash: null, inlinks: 0, hreflang: null, soft404: null, ...over });
    const saved = flowUrlsFromHistoric([u(`${H}/a?x`, { canonical: `${H}/a`, indexable: false }), u(`${H}/a`, { status: 301, canonical: null, indexable: false, redirects: [{ url: `${H}/a`, status: 301 }], finalUrl: `${H}/b` }), u(`${H}/b`)]);
    expect(canonicalFlows(saved)[0]).toMatchObject({ target: `${H}/a`, targetState: 'redirect', next: { url: `${H}/b`, status: 200 } });
    expect(redirectPaths(saved)[0]).toMatchObject({ target: `${H}/b`, targetStatus: 200 });
  });
});

describe.skipIf(!process.env.CHROMIUM_EXECUTABLE_PATH)('project report as PDF', () => {
  it('prints the report HTML without fetching anything', async () => {
    const { reportPdf } = await import('../lib/report/pdf');
    const http = await import('node:http');
    let hits = 0;
    const server = http.createServer((_q, r) => { hits++; r.end('x'); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as { port: number }).port;
    try {
      const html = `<!DOCTYPE html><html><body><h1>Report</h1><img src="http://127.0.0.1:${port}/pixel.png"><link rel="stylesheet" href="http://127.0.0.1:${port}/a.css"><script>document.body.innerHTML='changed'</script>${redirectGroupsHtml(redirectPaths([page(`${H}/t`), redirect(`${H}/o`, [[`${H}/o`, 301]], `${H}/t`)]), 5, 5)}</body></html>`;
      const pdf = await reportPdf(html, 'site.example – SEO report – 2026-12-28');
      expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.length).toBeGreaterThan(5_000);
      expect(hits).toBe(0);
    } finally { server.close(); }
  }, 60_000);
});
