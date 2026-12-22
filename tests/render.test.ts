// Browser-rendered audit: the parts that run without a browser.
import { describe, it, expect, afterEach } from 'vitest';
import http from 'http';
import net from 'net';
import { snapshotFromHtml, compareSnapshots } from '../lib/render/snapshot';
import { startSafeProxy, type SafeProxy } from '../lib/render/safeProxy';
import { effectiveChecks, effectiveSummary } from '../lib/audit/attachments';
import type { AuditResult } from '../lib/audit/types';

const URL_ = 'https://example.org/page/';

describe('snapshot', () => {
  it('reads head tags, headings, words, links and schema types the way a crawler sees them', () => {
    const s = snapshotFromHtml(`<html lang="de"><head><title> Seite </title><meta name="description" content="Desc"><meta name="ROBOTS" content="NoIndex"><link rel="canonical" href="/c/"><link rel="alternate" hreflang="en" href="/en/">
      <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Article","author":{"@type":"Person"}}]}</script></head>
      <body><h1>Eins</h1><p>Ein zwei drei — vier.</p><script>var x = "not counted";</script><a href="/a">A</a><a href="/a#x">A again</a><a href="https://other.org/">Out</a></body></html>`, URL_);
    expect(s).toMatchObject({ title: 'Seite', metaDescription: 'Desc', canonical: 'https://example.org/c/', robots: 'noindex', lang: 'de', h1: ['Eins'], internalLinks: 1, hreflangs: 1, schemaTypes: ['Article', 'Person'] });
    expect(s.wordCount).toBe(9);
  });

  it('flags what only exists after JavaScript, and how much it matters', () => {
    const raw = snapshotFromHtml('<html><head><title></title><meta name="robots" content="noindex"></head><body><div id="app"></div></body></html>', URL_);
    const rendered = snapshotFromHtml(`<html><head><title>App</title><link rel="canonical" href="${URL_}"></head><body><h1>App</h1><p>${'word '.repeat(400)}</p>${Array.from({ length: 30 }, (_, i) => `<a href="/p${i}">p</a>`).join('')}</body></html>`, URL_);
    const diffs = Object.fromEntries(compareSnapshots(raw, rendered).map((d) => [d.id, d.impact]));
    expect(diffs).toEqual({ robots: 'high', canonical: 'medium', title: 'high', h1: 'medium', content: 'high', links: 'medium' });
  });

  it('reports nothing for a server-rendered page', () => {
    const html = '<html><head><title>T</title></head><body><h1>H</h1><p>Some text here.</p></body></html>';
    expect(compareSnapshots(snapshotFromHtml(html, URL_), snapshotFromHtml(html, URL_))).toEqual([]);
  });
});

describe('safe proxy for the browser', () => {
  let proxy: SafeProxy | null = null;
  afterEach(async () => { await proxy?.close(); proxy = null; });

  const connect = (port: number, target: string) => new Promise<string>((resolve) => {
    const sock = net.connect(port, '127.0.0.1', () => sock.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    sock.once('data', (d) => { resolve(d.toString().split('\r\n')[0]); sock.destroy(); });
    sock.on('error', () => resolve('error'));
  });
  const get = (port: number, target: string) => new Promise<number>((resolve) => {
    http.get({ host: '127.0.0.1', port, path: target, headers: { host: new URL(target).host } }, (res) => { resolve(res.statusCode || 0); res.resume(); }).on('error', () => resolve(0));
  });

  it('refuses tunnels and requests to private addresses and unusual ports', async () => {
    proxy = await startSafeProxy();
    expect(await connect(proxy.port, '127.0.0.1:443')).toMatch(/403/);
    expect(await connect(proxy.port, '[::1]:443')).toMatch(/403/);
    expect(await connect(proxy.port, '169.254.169.254:80')).toMatch(/403/);
    expect(await connect(proxy.port, 'metadata.google.internal:443')).toMatch(/403/);
    expect(await connect(proxy.port, 'example.org:25')).toMatch(/403/);
    expect(await get(proxy.port, 'http://10.0.0.1/')).toBe(403);
    expect(await get(proxy.port, 'ftp://example.org/')).toBe(403);
    expect(proxy.stats.refused).toBe(7);
  });

  it('stops after the connection limit', async () => {
    proxy = await startSafeProxy({ maxConnections: 0 });
    expect(await connect(proxy.port, 'example.org:443')).toMatch(/403/);
  });
});

describe('attached results in the verification view', () => {
  const base = {
    checks: [{ id: 'field-performance', label: 'CWV', status: 'not-tested' }, { id: 'mobile-render', label: 'Render', status: 'not-tested' }, { id: 'title', label: 'Title', status: 'passed' }],
    summary: { totalChecks: 3, passedChecks: 1, warnings: 0, failedChecks: 0, notTestedChecks: 2, notApplicableChecks: 0 },
  } as unknown as AuditResult;

  it('replaces the not-tested checks once PageSpeed and rendering have run, without touching the signed audit', () => {
    const r = {
      ...base,
      pageSpeed: { mobile: { url: '', strategy: 'mobile', fetchedAt: '', result: { score: 95, metrics: {}, fieldData: { scope: 'page', overall: 'poor' }, opportunities: [], diagnostics: [] } } },
      rendered: { url: '', fetchedAt: '', check: { id: 'mobile-render', label: 'Render', status: 'passed', evidence: 'ok' } },
    } as unknown as AuditResult;
    expect(effectiveChecks(r).map((c) => c.status)).toEqual(['failed', 'passed', 'passed']);
    expect(effectiveSummary(r)).toMatchObject({ passedChecks: 2, failedChecks: 1, notTestedChecks: 0 });
    expect(r.summary.notTestedChecks).toBe(2);
  });
});
