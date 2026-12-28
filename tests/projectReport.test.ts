// Phase 7: project navigation, the shared issue table, project reports
// (executive and technical), file names, and the competitor backlink gap.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { migrate } from '../db/migrate.mjs';
import type { Sql } from '../lib/db/client';
import type { HistoricCrawl } from '../lib/crawl/history';
import { issueTable, issuesCsv, comparableBefore } from '../lib/report/issues';
import { reportFileName, contentDisposition, type ProjectReport } from '../lib/report/projectReport';
import { renderReportHtml, HTML_URL_LIMIT } from '../lib/report/render';
import { REPORT_SECTIONS, PAGE_SECTIONS } from '../app/components/account/ProjectNav';
import { domainIntersection } from '../lib/integrations/dataforseo/client';

const H = 'https://site.example';
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

function crawl(id: string, date: string, issues: HistoricCrawl['issues'], over: Partial<HistoricCrawl> = {}): HistoricCrawl {
  return {
    version: 1, appVersion: '2.0.0', id, date, scope: 'scope-1', host: 'site.example', state: 'complete',
    urls: ['/', '/a', '/b', '/c'].map((p) => ({ url: `${H}${p}`, status: 200, observed: true, indexable: true, canonical: null, title: 'T', description: 'D', h1: 'H', hash: p, inlinks: 1, hreflang: null, soft404: null })),
    findings: Object.fromEntries(Object.entries(issues ?? {}).map(([k, v]) => [k, v.urls.length])),
    score: { overall: 80, scoringVersion: 'site-health-1.0', weightsVersion: 'w', provisional: false, coverage: 0.7, categories: { onpage: 80 } },
    issues, checks: { titles: 'failed', schema: 'failed', hreflang: 'failed', 'http-status': 'passed' }, ...over,
  };
}
const t = (urls: string[]) => ({ severity: 'medium' as const, check: 'titles', title: 'Missing titles', urls });

describe('project navigation', () => {
  const src = (dir: string) => readdirSync(dir).filter((f) => f.endsWith('.tsx')).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  const crawlSrc = src('app/components/crawl');
  const projectSrc = src('app/components/account') + readFileSync('app/projects/page.tsx', 'utf8');
  it('links only to sections that exist in the crawl report and on the project page', () => {
    for (const id of REPORT_SECTIONS) expect(crawlSrc, `report section ${id}`).toMatch(new RegExp(`id="${id}"`));
    for (const id of PAGE_SECTIONS) expect(projectSrc, `project section ${id}`).toMatch(new RegExp(`id="${id}"`));
  });
  it('has the six groups of the plan and no scheduled crawling entry', () => {
    const nav = readFileSync('app/components/account/ProjectNav.tsx', 'utf8');
    for (const g of ['Project', 'Technical SEO', 'Search Performance', 'Off-page SEO', 'Content and AI Search', 'Management']) expect(nav).toContain(`title: '${g}'`);
    for (const l of ['Crawl History', 'Server Logs', 'Custom Search and Extraction', 'Lost and Broken Backlinks', 'Link Opportunities', 'AEO/GEO Readiness', 'Issues and Tasks', 'Reports']) expect(nav).toContain(`label: '${l}'`);
    expect(nav).not.toMatch(/schedul/i);
  });
});

describe('issue table', () => {
  const before = crawl('c1', '2026-01-01T00:00:00Z', { 'missing-title': t([`${H}/a`, `${H}/b`]), 'schema-errors': { severity: 'high', check: 'schema', title: 'Invalid structured data', urls: [`${H}/c`] } });
  const after = crawl('c2', '2026-02-01T00:00:00Z', { 'missing-title': t([`${H}/a`, `${H}/c`]), 'hreflang-x-high': { severity: 'high', check: 'hreflang', title: 'Hreflang: x', urls: [`${H}/`] }, 'site-soft': { severity: 'critical', check: 'soft-404', title: 'Soft 404s', urls: [], siteWide: true } });
  it('orders by severity, keeps exact URLs, states and decisions', () => {
    const tab = issueTable(after, before, new Map([['missing-title', 'CMS limitation']]));
    expect(tab.rows.map((r) => r.id)).toEqual(['site-soft', 'hreflang-x-high', 'missing-title']);
    const mt = tab.rows[2];
    expect(mt).toMatchObject({ count: 2, urls: [`${H}/a`, `${H}/c`], state: 'accepted_exception', accepted: true, note: 'CMS limitation', before: 2, fixed: [`${H}/b`], added: [`${H}/c`] });
    expect(tab.rows[1]).toMatchObject({ state: 'new', count: 1 });
    expect(tab.resolved).toMatchObject([{ id: 'schema-errors', state: 'resolved', count: 0, before: 1 }]);
    expect(tab.rows[0]).toMatchObject({ siteWide: true, count: 0 });
  });
  it('has no states without a comparable crawl and exports every URL', () => {
    const tab = issueTable(after, null, new Map());
    expect(tab.comparable).toBe(false);
    expect(tab.rows.every((r) => r.state === null)).toBe(true);
    const csv = issuesCsv(issueTable(after, before, new Map()));
    expect(csv.split('\r\n')[0]).toContain('"Issue ID","Issue","Severity"');
    expect(csv).toContain(`"missing-title","Missing titles","Medium","2","Worsened"`.slice(0, 40));
    expect(csv).toContain(`"${H}/b","fixed"`);
    expect(csv).toContain(`"${H}/c","affected (new)"`);
    expect(csv).toContain('"site-wide"');
  });
  it('finds the previous crawl with the same settings that finished', () => {
    const list = [{ id: 'n', state: 'complete', configurationHash: 'a' }, { id: 'x', state: 'complete', configurationHash: 'b' }, { id: 'p', state: 'stopped', configurationHash: 'a' }, { id: 'q', state: 'complete', configurationHash: 'a' }];
    expect(comparableBefore(list, 'n')?.id).toBe('q');
    expect(comparableBefore(list, 'q')).toBeNull();
  });
});

describe('report files', () => {
  it('names files as in section 23 and sends the exact name to browsers', () => {
    const d = new Date('2026-12-24T10:00:00Z');
    expect(reportFileName('site.example', 'SEO Report', 'html', d)).toBe('site.example – SEO Report – 2026-12-24.html');
    expect(reportFileName('a/b"c', 'Backlink Report', 'csv', d)).toBe('abc – Backlink Report – 2026-12-24.csv');
    const cd = contentDisposition('site.example – SEO Report – 2026-12-24.html');
    expect(cd).toBe(`attachment; filename="site.example - SEO Report - 2026-12-24.html"; filename*=UTF-8''site.example%20%E2%80%93%20SEO%20Report%20%E2%80%93%202026-12-24.html`);
    expect(contentDisposition('x"\r\ny.csv')).not.toMatch(/[\r\n]/);
  });
});

function report(over: Partial<ProjectReport> = {}): ProjectReport {
  const latest = crawl('c2', '2026-02-01T00:00:00Z', { 'missing-title': t(Array.from({ length: 250 }, (_, i) => `${H}/p${i}<script>`)) });
  return {
    mode: 'technical', generatedAt: '2026-12-24T00:00:00Z', appVersion: '2.0.0',
    project: { id: 'p', name: '<b>Shop</b>', domain: 'site.example', startUrl: `${H}/`, profile: 'general' },
    crawl: { id: 'c2', date: latest.date, state: 'complete', urls: 4, observed: 4, scope: 's', crawlerVersion: '2.0.0', previous: null },
    score: null, history: [], scoreChange: null, issues: issueTable(latest, null, new Map()), severityCounts: { critical: 0, high: 0, medium: 1, low: 0, advice: 0 },
    recommendations: [], structuredData: [], international: [], search: [], analytics: null, backlinks: null, keywords: null, competitors: null, content: null, flows: null, aiVisibility: null, logs: null,
    signals: [], dataNotes: ['Note <i>'], unavailable: [{ area: 'Search', what: 'Search Console', why: 'Not connected' }], ...over,
  };
}

describe('report rendering', () => {
  it('escapes every value and runs no script', () => {
    const html = renderReportHtml(report());
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('&lt;b&gt;Shop&lt;/b&gt;');
    expect(html).toContain('/p0&lt;script&gt;');
    expect(html).toContain('Note &lt;i&gt;');
  });
  it('says how many URLs are left out of the HTML instead of dropping them silently', () => {
    const html = renderReportHtml(report());
    expect((html.match(/<li>https:\/\/site\.example\/p/g) ?? []).length).toBe(HTML_URL_LIMIT);
    expect(html).toContain(`${250 - HTML_URL_LIMIT} more in the issues CSV`);
  });
  it('keeps the executive report short and lists unavailable checks', () => {
    const html = renderReportHtml(report({ mode: 'executive' }));
    expect(html).toContain('Executive report');
    expect(html).not.toContain('<details');
    expect(html).toContain('Unverified and unavailable checks');
    expect(html).toContain('No backlink data. Backlinks are optional and never lower the site health score.');
  });
});

describe('competitor backlink gap (DataForSEO domain intersection)', () => {
  it('reads one item per linking domain and ranks domains linking to several competitors first', async () => {
    let task: Record<string, unknown> = {};
    const f = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      task = (JSON.parse(String(init?.body)) as Record<string, unknown>[])[0];
      return json({ status_code: 20000, cost: 0.02, tasks: [{ status_code: 20000, status_message: 'Ok.', cost: 0.02, result: [{ total_count: 3, items: [
        { domain_intersection: { '1': { type: 'backlinks_domain_intersection', target: 'blog.example', rank: 40, backlinks: 3, first_seen: '2025-01-01 00:00:00 +00:00' } } },
        { domain_intersection: { '1': { target: 'news.example', rank: 70, backlinks: 2 }, '2': { target: 'news.example', rank: 70, backlinks: 5 } } },
        { domain_intersection: null }, { domain_intersection: { '1': { target: 'zero.example', backlinks: 0 } } },
      ] }] }] });
    }) as typeof fetch;
    const r = await domainIntersection(f, { login: 'l', password: 'p' }, ['rival.example', 'other.example'], ['site.example'], 500);
    expect(task).toMatchObject({ targets: { '1': 'rival.example', '2': 'other.example' }, exclude_targets: ['site.example'], intersection_mode: 'partial', limit: 500 });
    expect(r.items.map((i) => i.domain)).toEqual(['news.example', 'blog.example']);
    expect(r.items[0].competitors).toEqual([{ target: 'rival.example', backlinks: 2, firstSeen: null }, { target: 'other.example', backlinks: 5, firstSeen: null }]);
    expect(r).toMatchObject({ total: 3, cost: 0.02 });
  });
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('project report with a database', () => {
  const schema = `tr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  let admin: ReturnType<typeof postgres>; let sql: Sql;
  const saved: Record<string, string | undefined> = {};
  const ENV = { DATABASE_URL: 'postgres://unused', SESSION_SECRET: 's'.repeat(40), INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString('base64'), QUOTA_DATAFORSEO_DAILY: '20' };
  let alice: string, viewer: string, eve: string, ws: string, project: string;

  beforeAll(async () => {
    for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
    admin = postgres(url!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    sql = postgres(url!, { max: 3, prepare: false, onnotice: () => {}, connection: { search_path: schema } }) as unknown as Sql;
    await migrate(sql);
    const p = await import('../lib/db/projects');
    const [a] = await sql`INSERT INTO users (email, name) VALUES ('alice@example.com', 'A') RETURNING id`; alice = a.id as string;
    const [v] = await sql`INSERT INTO users (email, name) VALUES ('vic@example.com', 'V') RETURNING id`; viewer = v.id as string;
    const [e] = await sql`INSERT INTO users (email, name) VALUES ('eve@example.com', 'E') RETURNING id`; eve = e.id as string;
    ws = (await p.createWorkspace(sql, alice, 'Agency')).id;
    await p.addMember(sql, alice, ws, 'vic@example.com', 'viewer');
    project = (await p.createProject(sql, alice, ws, { startUrl: `${H}/` })).id;
  });
  afterAll(async () => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await sql?.end(); await admin?.unsafe(`DROP SCHEMA ${schema} CASCADE`); await admin?.end();
  });

  it('builds both reports from saved crawls with the same issues as the app, for members only', async () => {
    const { saveCrawl, configurationHash, setIssueDecision } = await import('../lib/db/crawls');
    const { buildProjectReport } = await import('../lib/report/projectReport');
    const base = { score: null, crawlerVersion: '2.0.0', configurationHash: configurationHash('scope-1') };
    const c1 = crawl('c1', '2026-01-01T00:00:00.000Z', { 'missing-title': t([`${H}/a`, `${H}/b`]) });
    const c2 = crawl('c2', '2026-02-01T00:00:00.000Z', { 'missing-title': t([`${H}/a`]), 'schema-errors': { severity: 'high', check: 'schema', title: 'Invalid structured data', urls: [`${H}/c`] } });
    await saveCrawl(sql, alice, project, { ...base, historic: c1, idempotencyKey: 'r1' });
    await saveCrawl(sql, alice, project, { ...base, historic: c2, idempotencyKey: 'r2' });
    await setIssueDecision(sql, alice, project, 'schema-errors', true, 'Plugin limitation');
    const tech = await buildProjectReport(sql, viewer, project, 'technical');
    expect(tech.crawl).toMatchObject({ urls: 4, state: 'complete' });
    expect(tech.crawl?.previous).not.toBeNull();
    expect(tech.issues?.rows.map((r) => [r.id, r.count, r.state])).toEqual([['schema-errors', 1, 'accepted_exception'], ['missing-title', 1, 'improved']]);
    expect(tech.structuredData.map((r) => r.id)).toEqual(['schema-errors']);
    expect(tech.search).toEqual([]);
    expect(tech.unavailable.some((u) => /Search Console/.test(u.why))).toBe(true);
    expect(tech.dataNotes.join(' ')).toMatch(/never lowers it/);
    const exec = await buildProjectReport(sql, viewer, project, 'executive');
    expect(exec.issues?.rows).toEqual(tech.issues?.rows);
    expect(renderReportHtml(exec)).toContain('Plugin limitation');
    await expect(buildProjectReport(sql, eve, project, 'executive')).rejects.toThrow();
  });

  it('keeps the full data of a browser crawl only when it belongs to the saved crawl and has no credentials', async () => {
    const { saveCrawl, configurationHash, storeCrawlSnapshot, listCrawls } = await import('../lib/db/crawls');
    const { crawlSnapshot } = await import('../lib/jobs/crawlJob');
    const id = await saveCrawl(sql, alice, project, { score: null, crawlerVersion: '2.0.0', configurationHash: configurationHash('scope-1'), historic: crawl('run-77', '2026-03-01T00:00:00.000Z', {}), idempotencyKey: 'run-77' });
    const snap = (over: Record<string, unknown> = {}) => gzipSync(JSON.stringify({ version: 1, runId: 'run-77', savedAt: '2026-03-01', hadCredentials: false, settings: { fetch: { userAgent: 'x' } }, records: [], resources: [], queue: [], ...over }));
    await expect(storeCrawlSnapshot(sql, alice, id, snap({ runId: 'other' }))).rejects.toThrow(/does not belong/);
    await expect(storeCrawlSnapshot(sql, alice, id, snap({ hadCredentials: true }))).rejects.toThrow(/credentials/);
    await expect(storeCrawlSnapshot(sql, alice, id, snap({ settings: { fetch: { auth: { user: 'u' } } } }))).rejects.toThrow(/credentials/);
    await expect(storeCrawlSnapshot(sql, alice, id, Buffer.from('not gzip'))).rejects.toThrow(/Invalid/);
    await expect(storeCrawlSnapshot(sql, viewer, id, snap())).rejects.toThrow();
    await expect(storeCrawlSnapshot(sql, eve, id, snap())).rejects.toThrow();
    // A small upload that expands beyond the limit is refused without being expanded in full.
    await expect(storeCrawlSnapshot(sql, alice, id, gzipSync(Buffer.alloc(80 * 1024 * 1024, 32)))).rejects.toThrow(/Invalid/);
    expect(await storeCrawlSnapshot(sql, alice, id, snap())).toMatchObject({ bytes: expect.any(Number) });
    expect((await listCrawls(sql, viewer, project)).find((c) => c.id === id)?.hasReport).toBe(true);
    expect(await crawlSnapshot(sql, viewer, id)).toMatchObject({ runId: 'run-77' });
  });

  it('asks DataForSEO for the backlink gap once, then serves it from the private cache', async () => {
    const conns = await import('../lib/integrations/connections');
    const offpage = await import('../lib/integrations/offpage');
    expect(await offpage.linkGap(sql, alice, project, {})).toMatchObject({ state: 'not_connected' });
    const cid = await conns.saveConnection(sql, alice, ws, { provider: 'dataforseo', authKind: 'api-key', accountLabel: 'l', scopes: [], secret: JSON.stringify({ login: 'l', password: 'p' }) });
    await conns.linkProperty(sql, alice, project, cid, { property: 'site.example' });
    let calls = 0;
    const f = (async () => { calls++; return json({ status_code: 20000, cost: 0.02, tasks: [{ status_code: 20000, cost: 0.02, result: [{ total_count: 1, items: [{ domain_intersection: { '1': { target: 'blog.example', backlinks: 4 } } }] }] }] }); }) as typeof fetch;
    expect(await offpage.linkGap(sql, alice, project, {}, f)).toMatchObject({ state: 'unsupported' });
    await offpage.addCompetitor(sql, alice, project, 'rival.example', null);
    expect(await offpage.linkGap(sql, alice, project, { cachedOnly: true }, f)).toMatchObject({ state: 'success', data: null });
    const r = await offpage.linkGap(sql, alice, project, {}, f);
    expect(r).toMatchObject({ state: 'success', data: { domains: [{ domain: 'blog.example' }], competitors: ['rival.example'], site: 'site.example' } });
    expect(await offpage.linkGap(sql, alice, project, { cachedOnly: true }, f)).toMatchObject({ data: { domains: [{ domain: 'blog.example' }] } });
    expect(calls).toBe(1);
    expect(JSON.stringify(r)).not.toContain('"password"');
  });
});

describe('secrets in provider errors', () => {
  it('redacts keys in URLs, authorization headers and Google tokens', async () => {
    const { redactSecrets, ProviderError, toResult } = await import('../lib/integrations/providerTypes');
    const m = 'GET https://serpapi.com/search.json?engine=google&api_key=abc123SECRET&q=x failed; Authorization: Bearer ya29.a0AfH6SMBxyz; refresh 1//0gABCDEFGHIJKLMNOPQRSTUV';
    const r = redactSecrets(m);
    expect(r).not.toMatch(/abc123SECRET|ya29\.a0|1\/\/0gABCD/);
    expect(r).toContain('api_key=[redacted]&q=x');
    expect(new ProviderError('error', m).message).toBe(r);
    expect(toResult('serpapi', new Error(m)).message).not.toContain('abc123SECRET');
  });
});

describe('Google grant revoke on disconnect', () => {
  it('posts the token to the revoke endpoint and never throws', async () => {
    const { revokeGoogleToken } = await import('../lib/integrations/oauth/google');
    const calls: { url: string; body: string; method?: string }[] = [];
    await revokeGoogleToken('1//refresh-token', (async (url: string, init?: RequestInit) => { calls.push({ url, body: String(init?.body), method: init?.method }); return new Response('', { status: 200 }); }) as unknown as typeof fetch);
    expect(calls).toEqual([{ url: 'https://oauth2.googleapis.com/revoke', body: 'token=1%2F%2Frefresh-token', method: 'POST' }]);
    await expect(revokeGoogleToken('x', (async () => { throw new Error('offline'); }) as unknown as typeof fetch)).resolves.toBeUndefined();
  });
});
