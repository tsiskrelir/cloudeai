// Connections, imports and the unified URL model against a real PostgreSQL,
// with fake Google and Bing HTTP. Run with TEST_DATABASE_URL set.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import postgres from 'postgres';
import { randomBytes } from 'node:crypto';
import { migrate } from '../db/migrate.mjs';
import type { Sql } from '../lib/db/client';
import { createWorkspace, createProject, addMember, updateProject } from '../lib/db/projects';
import { saveCrawl, configurationHash, getHistoricCrawl } from '../lib/db/crawls';
import { contentOpportunities } from '../lib/integrations/opportunities';
import { AccessError } from '../lib/db/authz';
import { saveConnection, listConnections, ownConnection, linkProperty, projectProperties, removeConnection, connectionSecret } from '../lib/integrations/connections';
import { importSearchConsole, importAnalytics, importBing, performanceSummary, analyticsSummary, inspectUrls, importSearchConsoleCsv, GSC_NO_DATA } from '../lib/integrations/service';
import { deleteAccount } from '../lib/auth/account';
import { unifiedModel } from '../lib/integrations/urlModel';
import { GSC_UNAVAILABLE } from '../lib/integrations/providerTypes';
import type { HistoricCrawl } from '../lib/crawl/history';

const url = process.env.TEST_DATABASE_URL;
const schema = `ti_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
let admin: ReturnType<typeof postgres>;
let sql: Sql;
const saved: Record<string, string | undefined> = {};
const ENV = { DATABASE_URL: 'postgres://unused', GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', SESSION_SECRET: 's'.repeat(40), INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString('base64') };

const H = 'https://site.example';
async function user(email: string) { const [u] = await sql`INSERT INTO users (email, name) VALUES (${email}, ${email}) RETURNING id`; return u.id as string; }

/** Fake Google: token refresh, Search Analytics, URL Inspection, GA4 reports. */
function google(opts: { denySearch?: boolean; invalidGrant?: boolean; empty?: boolean; apiDisabled?: boolean; noScope?: boolean } = {}) {
  const calls: string[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = String(input); calls.push(u);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
    if (u.includes('oauth2.googleapis.com/token')) return opts.invalidGrant ? json({ error: 'invalid_grant' }, 400) : json({ access_token: 'at', expires_in: 3600 });
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (u.includes('searchAnalytics')) {
      if (opts.denySearch) return json({ error: { message: 'User does not have sufficient permission' } }, 403);
      if (opts.apiDisabled) return json({ error: { code: 403, status: 'PERMISSION_DENIED', message: 'Google Search Console API has not been used in project 123 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/searchconsole.googleapis.com/overview?project=123 then retry.', details: [{ reason: 'SERVICE_DISABLED' }] } }, 403);
      if (opts.noScope) return json({ error: { code: 403, status: 'PERMISSION_DENIED', message: 'Request had insufficient authentication scopes.', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } }, 403);
      if (opts.empty) return json({});
      const dims: string[] = body.dimensions;
      if (dims.length === 1) return json({ rows: [{ keys: ['2026-12-01'], clicks: 30, impressions: 900, ctr: 0, position: 5 }] });
      if (dims[0] === 'query' && dims[1] === 'page') return json({ rows: [{ keys: ['site example', `${H}/a`], clicks: 10, impressions: 400, ctr: 0, position: 8 }, { keys: ['site example', `${H}/`], clicks: 15, impressions: 300, ctr: 0, position: 2 }] });
      if (dims[1] === 'page') return json({ rows: [{ keys: ['2026-12-01', `${H}/`], clicks: 20, impressions: 500, ctr: 0, position: 3 }, { keys: ['2026-12-01', `${H}/a?utm_source=x`], clicks: 10, impressions: 400, ctr: 0, position: 8 }] });
      return json({ rows: [{ keys: ['2026-12-01', 'site example'], clicks: 25, impressions: 700, ctr: 0, position: 4 }] });
    }
    if (u.includes('urlInspection')) return json({ inspectionResult: { inspectionResultLink: 'https://search.google.com/x', indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed', googleCanonical: body.inspectionUrl, lastCrawlTime: '2026-12-01T00:00:00Z' } } });
    if (u.includes(':runReport')) {
      const d = body.dimensions.map((x: { name: string }) => x.name);
      const mv = (s: number) => [{ value: String(s) }, { value: String(s - 1) }, { value: '1' }, { value: '0' }];
      if (d[1] === 'landingPage') return json({ rowCount: 2, rows: [{ dimensionValues: [{ value: '20261201' }, { value: '/a' }], metricValues: mv(40) }, { dimensionValues: [{ value: '20261201' }, { value: '/a?utm_source=news' }], metricValues: mv(2) }] });
      return json({ rowCount: 1, rows: [{ dimensionValues: [{ value: '20261201' }, { value: 'Organic Search' }], metricValues: mv(42) }] });
    }
    return json({ error: { message: 'unexpected ' + u } }, 500);
  }) as typeof fetch;
  return Object.assign(f, { calls });
}

describe.skipIf(!url)('integrations with a database', () => {
  let alice: string, bob: string, ws: string, project: string;
  beforeAll(async () => {
    for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
    admin = postgres(url!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    sql = postgres(url!, { max: 3, prepare: false, onnotice: () => {}, connection: { search_path: schema } }) as unknown as Sql;
    await migrate(sql);
    alice = await user('alice@example.com'); bob = await user('bob@example.com');
    ws = (await createWorkspace(sql, alice, 'Agency')).id;
    await addMember(sql, alice, ws, 'bob@example.com', 'editor');
    project = (await createProject(sql, alice, ws, { startUrl: `${H}/` })).id;
    await updateProject(sql, alice, project, { priorityPages: [`${H}/a`] });
    const historic: HistoricCrawl = {
      version: 1, appVersion: '2.0.0', id: 'c1', date: '2026-12-10T00:00:00.000Z', scope: 's', host: 'site.example', state: 'complete',
      urls: [
        { url: `${H}/`, status: 200, observed: true, indexable: true, canonical: `${H}/`, title: 'Home', description: 'd', h1: 'h', hash: 'a', inlinks: 5, hreflang: null, soft404: null },
        { url: `${H}/a`, status: 200, observed: true, indexable: true, canonical: null, title: null, description: null, h1: '', hash: 'b', inlinks: 1, hreflang: null, soft404: null },
        { url: `${H}/b`, status: 200, observed: true, indexable: true, canonical: null, title: 'B', description: null, h1: '', hash: 'c', inlinks: 1, hreflang: null, soft404: null },
      ],
      findings: {}, score: null, checks: {},
      issues: { 'missing-title': { severity: 'high', check: 'titles', title: 'Missing title', urls: [`${H}/a`] }, 'missing-description': { severity: 'medium', check: 'descriptions', title: 'Missing description', urls: [`${H}/a`, `${H}/b`] } },
    } as unknown as HistoricCrawl;
    await saveCrawl(sql, alice, project, { historic, score: null, crawlerVersion: '2.0.0', configurationHash: configurationHash('s'), idempotencyKey: 'k1' });
  });
  afterAll(async () => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await sql?.end(); await admin?.unsafe(`DROP SCHEMA ${schema} CASCADE`); await admin?.end();
  });

  it('says not connected, then no access, never an error of the site', async () => {
    const r = await importSearchConsole(sql, alice, project, 90, google());
    expect(r.state).toBe('not_connected');
    await saveConnection(sql, alice, ws, { provider: 'google-search-console', authKind: 'oauth', accountLabel: 'alice@example.com', scopes: [], secret: 'refresh-token-alice' });
    const r2 = await importSearchConsole(sql, alice, project, 90, google());
    expect(r2).toMatchObject({ state: 'not_authorised', message: GSC_UNAVAILABLE });
  });

  it('stores secrets encrypted and only the owner can use a connection', async () => {
    const [row] = await sql`SELECT secret_ciphertext FROM integration_connections WHERE provider = 'google-search-console'`;
    expect(Buffer.from(row.secret_ciphertext as Buffer).toString('latin1')).not.toContain('refresh-token-alice');
    const list = await listConnections(sql, bob, ws);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ mine: false, ownerEmail: 'alice@example.com' });
    expect(JSON.stringify(list)).not.toContain('refresh-token');
    await expect(ownConnection(sql, bob, list[0].id)).rejects.toBeInstanceOf(AccessError);
    await expect(linkProperty(sql, bob, project, list[0].id, { property: 'sc-domain:site.example' })).rejects.toBeInstanceOf(AccessError);
    const outsider = await user('eve@example.com');
    await expect(listConnections(sql, outsider, ws)).rejects.toBeInstanceOf(AccessError);
  });

  it('imports Search Console data that members can read and joins it per URL', async () => {
    const [c] = await listConnections(sql, alice, ws);
    await linkProperty(sql, alice, project, c.id, { property: 'sc-domain:site.example', permissionLevel: 'siteOwner' });
    const f = google();
    const r = await importSearchConsole(sql, alice, project, 90, f);
    expect(r.state).toBe('success');
    expect(r.data!.rows).toBe(4);
    expect((await sql`SELECT query, page, impressions FROM search_query_pages WHERE project_id = ${project} ORDER BY page`).map((x) => [x.query, x.page, x.impressions])).toEqual([['site example', `${H}/`, 300], ['site example', `${H}/a`, 400]]);
    // The access token is cached (encrypted) after one refresh.
    await importSearchConsole(sql, alice, project, 90, f);
    expect(f.calls.filter((u) => u.includes('oauth2')).length).toBe(1);
    const perf = await performanceSummary(sql, bob, project, 'google-search-console');
    expect(perf.daily).toEqual([{ day: '2026-12-01', clicks: 30, impressions: 900, position: 5 }]);
    expect(perf.pages.map((p) => p.page)).toEqual([`${H}/`, `${H}/a`]);
    const m = await unifiedModel(sql, bob, project);
    const a = m.urls.find((u) => u.url === `${H}/a`)!;
    expect(a.google).toEqual({ clicks: 10, impressions: 400, position: 8 });
    expect(a.priorityPage).toBe(true);
    expect(a.issues.sort()).toEqual(['missing-description', 'missing-title']);
    expect(m.urls.find((u) => u.url === `${H}/b`)!.google).toBeNull();
    expect(m.priorities[0].id).toBe('missing-title');
    expect(m.priorities[0].why.join(' ')).toMatch(/1 priority page/);
  });

  it('inspects URLs inside the property and keeps the result', async () => {
    const r = await inspectUrls(sql, alice, project, [`${H}/a`, 'https://other.example/x'], google());
    expect(r.state).toBe('success');
    expect(r.data!.map((x) => x.url)).toEqual([`${H}/a`]);
    expect(r.data![0].verdict).toBe('indexed');
    const m = await unifiedModel(sql, alice, project);
    expect(m.urls.find((u) => u.url === `${H}/a`)!.inspection?.verdict).toBe('indexed');
  });

  it('reports lost property access with the required wording and keeps the data', async () => {
    const r = await importSearchConsole(sql, alice, project, 90, google({ denySearch: true }));
    expect(r).toMatchObject({ state: 'not_authorised', message: GSC_UNAVAILABLE });
    expect((await performanceSummary(sql, alice, project, 'google-search-console')).pages).toHaveLength(2);
  });

  it('marks a revoked grant for re-authorisation', async () => {
    await sql`UPDATE integration_connections SET access_ciphertext = NULL, access_expires_at = NULL`;
    const r = await importSearchConsole(sql, alice, project, 90, google({ invalidGrant: true }));
    expect(r.state).toBe('not_authorised');
    const [c] = await listConnections(sql, alice, ws);
    expect(c.status).toBe('needs-reauth');
    const again = await importSearchConsole(sql, alice, project, 90, google());
    expect(again).toMatchObject({ state: 'not_authorised', reason: 'grant_revoked' });
    expect(again.message).toMatch(/expired or was revoked/);
  });

  it('imports Analytics per landing page and merges URL variants', async () => {
    const id = await saveConnection(sql, alice, ws, { provider: 'google-analytics', authKind: 'oauth', accountLabel: 'alice@example.com', scopes: [], secret: 'ga-refresh' });
    await linkProperty(sql, alice, project, id, { property: 'properties/123' });
    const r = await importAnalytics(sql, alice, project, 90, google());
    expect(r.state).toBe('success');
    const s = await analyticsSummary(sql, alice, project);
    expect(s.pages).toEqual([{ page: `${H}/a`, sessions: 42, engaged: 40, keyEvents: 2, revenue: 0 }]);
    expect(s.channels[0]).toMatchObject({ channel: 'Organic Search', sessions: 42 });
    expect((await unifiedModel(sql, alice, project)).urls.find((u) => u.url === `${H}/a`)!.analytics?.sessions).toBe(42);
  });

  it('imports Bing statistics with a stored API key', async () => {
    const id = await saveConnection(sql, alice, ws, { provider: 'bing-webmaster', authKind: 'api-key', accountLabel: 'key …abcd', scopes: [], secret: 'BINGKEY1234567890abcd' });
    expect((await connectionSecret(sql, id)).secret).toBe('BINGKEY1234567890abcd');
    await linkProperty(sql, alice, project, id, { property: `${H}/` });
    const bing = (async (input: RequestInfo | URL) => {
      const u = String(input);
      const d = u.includes('GetRankAndTrafficStats') ? [{ Date: '/Date(1796083200000)/', Clicks: 4, Impressions: 80 }]
        : u.includes('GetQueryStats') ? [{ Date: '/Date(1796083200000)/', Query: 'site', Clicks: 3, Impressions: 60, AvgImpressionPosition: 2 }]
          : [{ Date: '/Date(1796083200000)/', Query: `${H}/b`, Clicks: 2, Impressions: 30, AvgImpressionPosition: 6 }];
      return new Response(JSON.stringify({ d }), { status: 200 });
    }) as typeof fetch;
    const r = await importBing(sql, alice, project, bing);
    expect(r.state).toBe('success');
    expect(r.data!.note).toMatch(/do not prove/);
    const m = await unifiedModel(sql, alice, project);
    expect(m.urls.find((u) => u.url === `${H}/b`)!.bing).toEqual({ clicks: 2, impressions: 30, position: 6 });
    expect((await projectProperties(sql, alice, project)).map((p) => p.provider).sort()).toEqual(['bing-webmaster', 'google-analytics', 'google-search-console']);
  });

  it('imports a Search Console CSV as totals', async () => {
    const r = await importSearchConsoleCsv(sql, alice, project, 'Top pages,Clicks,Impressions,CTR,Position\nhttps://site.example/b,7,70,10%,2.5\n', { startDate: '2026-09-01', endDate: '2026-11-30' });
    expect(r.rows).toBe(1);
    const csv = await performanceSummary(sql, alice, project, 'google-search-console-csv', 480);
    expect(csv.pages).toEqual([{ page: `${H}/b`, clicks: 7, impressions: 70, position: 2.5 }]);
  });

  it('keeps page facts with a saved crawl and joins them with query and page data', async () => {
    const pg = (lang: string, contentInlinks: number) => ({ kind: 'service', lang, intent: null, topic: 0, terms: ['site'], contentInlinks, published: null, modified: '2026-01-01' });
    const historic = {
      version: 1, appVersion: '2.0.0', id: 'c2', date: '2026-12-12T00:00:00.000Z', scope: 's', host: 'site.example', state: 'complete', findings: {}, issues: {}, checks: {},
      urls: [
        { url: `${H}/`, status: 200, observed: true, indexable: true, canonical: null, title: 'Home', description: null, h1: 'Site', hash: 'a', inlinks: 5, hreflang: null, soft404: null, depth: 0, linkScore: 100, words: 400, inSitemap: true, page: pg('en', 4) },
        { url: `${H}/a`, status: 200, observed: true, indexable: true, canonical: null, title: 'A', description: null, h1: 'A', hash: 'b', inlinks: 1, hreflang: null, soft404: null, depth: 3, linkScore: 5, words: 300, inSitemap: true, page: pg('en', 0) },
      ],
    } as unknown as HistoricCrawl;
    const id = await saveCrawl(sql, alice, project, { historic, score: null, crawlerVersion: '2.0.0', configurationHash: configurationHash('s'), idempotencyKey: 'k2' });
    const back = await getHistoricCrawl(sql, bob, id);
    expect(back.urls.find((u) => u.url === `${H}/a`)).toMatchObject({ depth: 3, linkScore: 5, words: 300, page: { lang: 'en', contentInlinks: 0, modified: '2026-01-01' } });
    const o = await contentOpportunities(sql, bob, project);
    expect(o.cannibalisation[0]).toMatchObject({ query: 'site example', lang: 'en', impressions: 700 });
    expect(o.weakLinks.map((w) => [w.url, w.why])).toEqual([[`${H}/a`, 'impressions']]);
    expect(o.sources.find((x) => x.name === 'Search Console queries by page')!.kind).toBe('search_engine_reported');
    await expect(contentOpportunities(sql, await user('mallory@example.com'), project)).rejects.toBeInstanceOf(AccessError);
  });

  it('removes a connection with its secrets and links', async () => {
    const [c] = (await listConnections(sql, alice, ws)).filter((x) => x.provider === 'google-analytics');
    await expect(removeConnection(sql, bob, c.id)).rejects.toBeInstanceOf(AccessError);
    const { secret } = await removeConnection(sql, alice, c.id);
    expect(secret).toBe('ga-refresh');
    const [row] = await sql`SELECT status, secret_ciphertext, access_ciphertext FROM integration_connections WHERE id = ${c.id}`;
    expect(row).toMatchObject({ status: 'revoked', secret_ciphertext: null, access_ciphertext: null });
    expect((await projectProperties(sql, alice, project)).map((p) => p.provider)).not.toContain('google-analytics');
    expect((await importAnalytics(sql, alice, project, 90, google())).state).toBe('not_connected');
  });

  it('tells a disabled API, a missing scope and an empty property apart from no access', async () => {
    const [c] = (await listConnections(sql, alice, ws)).filter((x) => x.provider === 'google-search-console');
    await saveConnection(sql, alice, ws, { provider: 'google-search-console', authKind: 'oauth', accountLabel: 'alice@example.com', scopes: [], secret: 'refresh-token-alice-2' });
    await linkProperty(sql, alice, project, c.id, { property: 'sc-domain:site.example', permissionLevel: 'siteOwner' });
    const off = await importSearchConsole(sql, alice, project, 90, google({ apiDisabled: true }));
    expect(off).toMatchObject({ state: 'error', reason: 'api_disabled' });
    expect(off.message).toMatch(/not enabled in this tool's Google Cloud project/);
    const scope = await importSearchConsole(sql, alice, project, 90, google({ noScope: true }));
    expect(scope).toMatchObject({ state: 'not_authorised', reason: 'permission_denied' });
    expect(scope.message).not.toBe(GSC_UNAVAILABLE);
    const lost = await importSearchConsole(sql, alice, project, 90, google({ denySearch: true }));
    expect(lost).toMatchObject({ state: 'not_authorised', reason: 'property_inaccessible', message: GSC_UNAVAILABLE });
    const empty = await importSearchConsole(sql, alice, project, 90, google({ empty: true }));
    expect(empty).toMatchObject({ state: 'success', reason: 'no_data', message: GSC_NO_DATA });
  });

  it('keeps only the linked property after switching from a domain to a URL-prefix property', async () => {
    const [c] = (await listConnections(sql, alice, ws)).filter((x) => x.provider === 'google-search-console');
    await importSearchConsole(sql, alice, project, 90, google());
    expect((await performanceSummary(sql, alice, project, 'google-search-console')).property).toBe('sc-domain:site.example');
    // An earlier, longer import of the domain property left days outside the next import's range.
    await sql`INSERT INTO search_performance_daily (project_id, source, property, day, query, page, clicks, impressions, position)
      VALUES (${project}, 'google-search-console', 'sc-domain:site.example', '2025-10-01', '', '', 99, 999, 9)`;
    await linkProperty(sql, alice, project, c.id, { property: `${H}/`, permissionLevel: 'siteFullUser' });
    const r = await importSearchConsole(sql, alice, project, 90, google());
    expect(r.state).toBe('success');
    const perf = await performanceSummary(sql, bob, project, 'google-search-console', 480);
    expect(perf.property).toBe(`${H}/`);
    expect(perf.daily).toEqual([{ day: '2026-12-01', clicks: 30, impressions: 900, position: 5 }]); // once, not once per property
    expect(perf.pages.find((p) => p.page === `${H}/`)!.clicks).toBe(20);
    expect((await sql`SELECT DISTINCT property FROM search_performance_daily WHERE project_id = ${project} AND source = 'google-search-console'`).map((x) => x.property)).toEqual([`${H}/`]);
  });

  it('deletes an account: its own workspaces, its grants everywhere, and hands over ownership', async () => {
    const carol = await user('carol@example.com');
    const own = (await createWorkspace(sql, carol, 'Carol')).id;
    const ownProject = (await createProject(sql, carol, own, { startUrl: 'https://carol.example/' })).id;
    await saveConnection(sql, carol, own, { provider: 'google-search-console', authKind: 'oauth', accountLabel: 'carol@example.com', scopes: [], secret: 'carol-own-token' });
    await addMember(sql, alice, ws, 'carol@example.com', 'editor');
    const inShared = await saveConnection(sql, carol, ws, { provider: 'google-analytics', authKind: 'oauth', accountLabel: 'carol@example.com', scopes: [], secret: 'carol-shared-token' });
    await linkProperty(sql, carol, project, inShared, { property: 'properties/999' });
    const dave = await user('dave@example.com'); await user('erin@example.com');
    const team = (await createWorkspace(sql, dave, 'Team')).id;
    await addMember(sql, dave, team, 'erin@example.com', 'editor');

    const r = await deleteAccount(sql, carol);
    expect(r).toMatchObject({ workspacesDeleted: 1, workspacesLeft: 1, connectionsRemoved: 2 });
    expect(r.googleTokens.sort()).toEqual(['carol-own-token', 'carol-shared-token']);
    expect(await sql`SELECT 1 FROM users WHERE id = ${carol}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM workspaces WHERE id = ${own}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM projects WHERE id = ${ownProject}`).toHaveLength(0);
    const [left] = await sql`SELECT status, secret_ciphertext FROM integration_connections WHERE id = ${inShared}`;
    expect(left).toMatchObject({ status: 'revoked', secret_ciphertext: null });
    expect((await projectProperties(sql, alice, project)).map((p) => p.property)).not.toContain('properties/999');
    expect(await sql`SELECT 1 FROM projects WHERE id = ${project}`).toHaveLength(1); // the shared project stays

    await deleteAccount(sql, dave);
    const [erin] = await sql`SELECT m.role FROM workspace_members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ${team} AND u.email = 'erin@example.com'`;
    expect(erin.role).toBe('owner');
  });
});
