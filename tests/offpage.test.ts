// Phase 5: provider clients (fake HTTP), backlink CSV import, backlink
// analysis, rank finding and competitor visibility; then the service layer
// against a real PostgreSQL when TEST_DATABASE_URL is set.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import postgres from 'postgres';
import { randomBytes } from 'node:crypto';
import { migrate } from '../db/migrate.mjs';
import type { Sql } from '../lib/db/client';
import { mapDfsStatus, dfsCall, parseCredentials, backlinkList, dfsSerp } from '../lib/integrations/dataforseo/client';
import { serpapiSearch, serpapiAccount } from '../lib/integrations/serp/serpapi';
import { rankOf, hostMatches, compactResults } from '../lib/integrations/serp/rank';
import { parseBacklinkCsv, parseDelimited } from '../lib/integrations/backlinks/csv';
import { analyseBacklinks, anchorCategory } from '../lib/integrations/backlinks/analysis';
import { ProviderError } from '../lib/integrations/providerTypes';
import { competitorTable, guessTool, cleanDomain } from '../lib/integrations/offpage';

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
const dfsOk = (result: unknown[], cost = 0.02) => json({ status_code: 20000, status_message: 'Ok.', cost, tasks: [{ status_code: 20000, status_message: 'Ok.', cost, result }] });
const creds = { login: 'me@example.com', password: 'pw:with:colons' };

describe('DataForSEO client', () => {
  it('maps status codes to provider states', () => {
    expect(mapDfsStatus(20000, 'Ok.')).toBeNull();
    expect(mapDfsStatus(40100, 'not authorized')?.state).toBe('not_authorised');
    expect(mapDfsStatus(40210, 'Insufficient Funds')?.state).toBe('quota_exhausted');
    expect(mapDfsStatus(40200, 'Payment Required')?.state).toBe('quota_exhausted');
    expect(mapDfsStatus(40202, 'Rate limit')?.state).toBe('temporarily_unavailable');
    expect(mapDfsStatus(50000, 'Internal error')?.state).toBe('temporarily_unavailable');
    expect(mapDfsStatus(40501, 'Invalid field')?.state).toBe('error');
    expect(mapDfsStatus(40102, 'No Search Results')?.state).toBe('partial');
  });

  it('keeps colons in the password and sends Basic auth', async () => {
    expect(parseCredentials('me@example.com:pw:with:colons')).toEqual(creds);
    let auth = '', body = '';
    const f = (async (_u: RequestInfo | URL, init?: RequestInit) => { auth = String((init?.headers as Record<string, string>).Authorization); body = String(init?.body); return dfsOk([{ x: 1 }]); }) as typeof fetch;
    const r = await dfsCall<{ x: number }>(f, creds, 'backlinks/summary/live', { target: 'a.example' });
    expect(Buffer.from(auth.replace('Basic ', ''), 'base64').toString()).toBe('me@example.com:pw:with:colons');
    expect(JSON.parse(body)).toEqual([{ target: 'a.example' }]);
    expect(r).toEqual({ result: [{ x: 1 }], cost: 0.02 });
  });

  it('throws task-level errors with the right state, also inside HTTP 200', async () => {
    const f = (async () => json({ status_code: 20000, tasks: [{ status_code: 40210, status_message: 'Insufficient Funds.', result: null }] })) as typeof fetch;
    await expect(dfsCall(f, creds, 'x', {})).rejects.toMatchObject({ state: 'quota_exhausted' });
    const g = (async () => json({ status_code: 40100, status_message: 'You are not authorized.' }, 401)) as typeof fetch;
    await expect(dfsCall(g, creds, 'x', {})).rejects.toMatchObject({ state: 'not_authorised' });
  });

  it('pages backlinks by 1,000 and counts every request', async () => {
    const offsets: number[] = [];
    const f = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      const t = JSON.parse(String(init?.body))[0];
      offsets.push(t.offset);
      const n = t.offset === 0 ? 1000 : 300;
      return dfsOk([{ total_count: 1300, items: Array.from({ length: n }, (_, i) => ({ url_from: `https://s${t.offset + i}.example/`, url_to: 'https://site.example/' })) }]);
    }) as typeof fetch;
    let spent = 0;
    const r = await backlinkList(f, creds, 'site.example', 5000, async () => { spent++; });
    expect(offsets).toEqual([0, 1000]);
    expect(spent).toBe(2);
    expect(r.items).toHaveLength(1300);
    expect(r.total).toBe(1300);
  });

  it('reads organic SERP items and features', async () => {
    let task: Record<string, unknown> = {};
    const f = (async (_u: RequestInfo | URL, init?: RequestInit) => { task = JSON.parse(String(init?.body))[0]; return dfsOk([{ item_types: ['featured_snippet', 'organic', 'people_also_ask'], items: [{ type: 'featured_snippet', rank_group: 1, url: 'https://x.example/' }, { type: 'organic', rank_group: 1, url: 'https://www.a.example/p', domain: 'www.a.example', title: 'A' }, { type: 'organic', rank_group: 2, url: 'https://site.example/', domain: 'site.example', title: 'S' }] }], 0.002); }) as typeof fetch;
    const r = await dfsSerp(f, creds, { keyword: 'tours georgia', country: 'de', language: 'de', location: '', device: 'mobile' });
    expect(task).toMatchObject({ keyword: 'tours georgia', location_name: 'Germany', language_code: 'de', device: 'mobile' });
    expect(r.items.map((i) => i.position)).toEqual([1, 2]);
    expect(r.features).toEqual(['featured_snippet', 'people_also_ask']);
    expect(rankOf(r.items, 'site.example')).toEqual({ position: 2, url: 'https://site.example/' });
  });
});

describe('SerpApi client', () => {
  it('maps errors: invalid key, out of searches, hourly limit', async () => {
    const f = (status: number, error: string) => (async () => json({ error }, status)) as typeof fetch;
    await expect(serpapiAccount(f(401, 'Invalid API key.'), 'k')).rejects.toMatchObject({ state: 'not_authorised' });
    const q = { keyword: 'k', country: 'us', language: 'en', location: '', device: 'desktop' as const };
    await expect(serpapiSearch(f(429, 'Your account has run out of searches.'), 'k', q, { pages: 1, beforeEach: async () => {} })).rejects.toMatchObject({ state: 'quota_exhausted' });
    await expect(serpapiSearch(f(429, 'Hourly rate limit exceeded.'), 'k', q, { pages: 1, beforeEach: async () => {} })).rejects.toMatchObject({ state: 'temporarily_unavailable' });
  });

  it('treats an empty result page as "not found", not as an error', async () => {
    const f = (async () => json({ error: "Google hasn't returned any results for this query.", search_information: { organic_results_state: 'Fully empty' } })) as typeof fetch;
    const r = await serpapiSearch(f, 'k', { keyword: 'zzz', country: 'us', language: 'en', location: '', device: 'desktop' }, { pages: 3, beforeEach: async () => {} });
    expect(r.items).toEqual([]);
  });

  it('pages until the site is found and numbers results in order', async () => {
    const urls: string[] = [];
    let spent = 0;
    const f = (async (u: RequestInfo | URL) => {
      urls.push(String(u));
      const start = Number(new URL(String(u)).searchParams.get('start'));
      const organic = Array.from({ length: 10 }, (_, i) => ({ position: i + 1, link: start === 10 && i === 3 ? 'https://www.site.example/x' : `https://o${start + i}.example/` }));
      return json({ organic_results: organic, ...(start === 0 ? { related_questions: [{}], ai_overview: {} } : {}) });
    }) as typeof fetch;
    const r = await serpapiSearch(f, 'key', { keyword: 'k', country: 'DE', language: 'de', location: 'Berlin,Germany', device: 'mobile' }, { pages: 5, beforeEach: async () => { spent++; }, stopWhen: (items) => !!rankOf(items, 'site.example') });
    expect(spent).toBe(2);
    expect(new URL(urls[0]).searchParams.get('gl')).toBe('de');
    expect(new URL(urls[0]).searchParams.get('location')).toBe('Berlin,Germany');
    expect(rankOf(r.items, 'site.example')?.position).toBe(14);
    expect(r.features.sort()).toEqual(['ai_overview', 'related_questions']);
  });

  it('matches subdomains but not look-alike domains', () => {
    expect(hostMatches('blog.site.example', 'site.example')).toBe(true);
    expect(hostMatches('www.site.example', 'site.example')).toBe(true);
    expect(hostMatches('notsite.example', 'site.example')).toBe(false);
    expect(compactResults([{ position: 1, url: 'https://www.a.example/', domain: 'www.a.example', title: 't' }])).toEqual([{ position: 1, domain: 'a.example', url: 'https://www.a.example/' }]);
  });
});

describe('backlink CSV import', () => {
  it('reads an Ahrefs-style tab export (after UTF-16 decoding)', () => {
    const csv = '\uFEFFReferring page title\tReferring page URL\tDomain rating\tTarget URL\tAnchor\tType\tNofollow\tUGC\tFirst seen\tLast seen\tLost\n' +
      'T\thttps://blog.a.example/post\t54\thttps://site.example/\tSite Example\ttext\tfalse\tfalse\t2026-01-02 10:00:00\t2026-12-01\t\n' +
      'T\thttps://forum.b.example/t/1\t20\thttps://site.example/tours\tbest tours\ttext\ttrue\ttrue\t2026-03-01\t2026-12-01\t2026-11-20\n';
    const r = parseBacklinkCsv(csv);
    expect(r.metricName).toBe('Domain rating');
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ sourceUrl: 'https://blog.a.example/post', targetUrl: 'https://site.example/', anchor: 'Site Example', rel: '', linkType: 'text', firstSeen: '2026-01-02', sourceMetric: 54, lost: false });
    expect(r.rows[1].rel).toBe('nofollow ugc');
    expect(guessTool(r.columns)).toBe('ahrefs-csv');
  });

  it('reads Semrush, Majestic and Search Console exports', () => {
    const sem = parseBacklinkCsv('Page ascore,Source title,Source url,Target url,Anchor,External links,Internal links,Nofollow,Sponsored,Ugc,Text,Frame,Form,Image,Sitewide,First seen,Last seen,New link,Lost link\n12,T,https://c.example/,https://site.example/,"click here, now",1,1,false,true,false,true,false,false,false,false,2026-02-02,2026-12-01,false,false\n');
    expect(sem.rows[0]).toMatchObject({ anchor: 'click here, now', rel: 'sponsored', sourceMetric: 12 });
    expect(guessTool(sem.columns)).toBe('semrush-csv');
    const maj = parseBacklinkCsv('TargetURL,SourceURL,AnchorText,SourceCrawlDate,FlagNoFollow,FlagImageLink,FlagRedirect,SourceTrustFlow,SourceCitationFlow,FirstIndexedDate,LastSeenDate\nhttps://site.example/,https://d.example/x,,2026-11-01,+,+,-,31,40,01/02/2025,2026-12-01\n');
    expect(maj.rows[0]).toMatchObject({ sourceUrl: 'https://d.example/x', linkType: 'image', sourceMetric: 31 });
    const gsc = parseBacklinkCsv('Linking page,Last crawled\nhttps://e.example/a,2026-12-01\nnot a url,2026-12-01\n');
    expect(gsc.rows).toHaveLength(1);
    expect(gsc.skipped).toBe(1);
    expect(gsc.rows[0].lastSeen).toBe('2026-12-01');
  });

  it('handles semicolons, quoted line breaks and files without a known header', () => {
    expect(parseDelimited('a;b\n"x\ny";z\n')).toEqual([['a', 'b'], ['x\ny', 'z']]);
    const r = parseBacklinkCsv('foo,bar\nhttps://f.example/,x\n');
    expect(r.rows[0].sourceUrl).toBe('https://f.example/');
    expect(() => parseBacklinkCsv('a,b\n1,2\n')).toThrow(/linking page URL/);
  });
});

describe('backlink analysis', () => {
  const row = (src: string, o: Partial<{ target: string; anchor: string; rel: string; lost: boolean; firstSeen: string; linkType: 'text' | 'image' }> = {}) => ({ sourceUrl: src, targetUrl: o.target ?? 'https://site.example/', anchor: o.anchor ?? 'Site Example', rel: o.rel ?? '', linkType: o.linkType ?? 'text', firstSeen: o.firstSeen ?? '2025-01-01', lastSeen: null, lost: o.lost ?? false, sourceMetric: null });

  it('categorises anchors without judging them', () => {
    const ctx = { brand: ['Georgia Tours'], domain: 'site.example', keywords: ['wine tours georgia'] };
    expect(anchorCategory('Georgia Tours', ctx)).toBe('brand');
    expect(anchorCategory('Site', ctx)).toBe('brand');
    expect(anchorCategory('https://site.example/x', ctx)).toBe('url');
    expect(anchorCategory('click here', ctx)).toBe('generic');
    expect(anchorCategory('Wine tours Georgia', ctx)).toBe('exact');
    expect(anchorCategory('best wine trips', ctx)).toBe('partial');
    expect(anchorCategory('', ctx)).toBe('empty');
  });

  it('counts domains, follow share, broken targets and changes between snapshots', () => {
    const prev = [row('https://a.example/1'), row('https://gone.example/1')];
    const now = [row('https://a.example/1'), row('https://a.example/2', { rel: 'nofollow' }), row('https://b.example/1', { target: 'https://site.example/old' }), row('https://c.example/', { lost: true })];
    const crawl = new Map([['https://site.example/old', { status: 404, indexable: false, reason: 'not found', redirectTo: null }], ['https://site.example/', { status: 200, indexable: true, reason: null, redirectTo: null }]]);
    const a = analyseBacklinks(now, { domain: 'site.example', brand: [], keywords: [], crawl, previous: prev });
    expect(a.totals).toMatchObject({ links: 4, live: 3, lost: 1, referringDomains: 2, followLinks: 2 });
    expect(a.domains[0]).toMatchObject({ domain: 'a.example', links: 2, follow: 1 });
    expect(a.targets.find((t) => t.url === 'https://site.example/old')?.problem).toBe('error');
    expect(a.changes.newDomains).toEqual(['b.example']);
    expect(a.changes.lostDomains).toEqual(['gone.example']);
    expect(a.changes.newLinks.map((l) => l.sourceUrl).sort()).toEqual(['https://a.example/2', 'https://b.example/1']);
    expect(a.observations.map((o) => o.id)).toContain('links-to-errors');
  });

  it('never labels links toxic, only patterns to review', () => {
    const links = Array.from({ length: 30 }, (_, i) => row(`https://farm.example/${i}`, { anchor: 'wine tours georgia', firstSeen: '2026-12-10' }));
    const a = analyseBacklinks(links, { domain: 'site.example', brand: [], keywords: ['wine tours georgia'], now: new Date('2026-12-20') });
    expect(a.observations.map((o) => o.id).sort()).toEqual(['exact-anchors', 'one-domain']);
    expect(JSON.stringify(a)).not.toMatch(/toxic|spam|disavow/i);
  });
});

describe('competitor visibility', () => {
  it('reads positions of the site and competitors from stored results and suggests frequent domains', () => {
    const res = (doms: string[]) => ({ results: doms.map((d, i) => ({ position: i + 1, domain: d, url: `https://${d}/` })) });
    const latest = [res(['big.example', 'site.example', 'rival.example']), res(['big.example', 'rival.example', 'x.example']), res(['other.example', 'big.example'])];
    const t = competitorTable(latest, 'site.example', [{ domain: 'rival.example', label: null }]);
    expect(t.rows[0]).toMatchObject({ domain: 'site.example', own: true, ranked: 1, top3: 1, avgPosition: 2 });
    expect(t.rows[1]).toMatchObject({ domain: 'rival.example', ranked: 2, avgPosition: 2.5 });
    expect(t.rows[0].visibility).toBeGreaterThan(0);
    expect(t.suggestions[0]).toMatchObject({ domain: 'big.example', keywords: 3 });
    expect(t.suggestions.map((s) => s.domain)).not.toContain('site.example');
  });

  it('accepts domains and URLs, rejects garbage', () => {
    expect(cleanDomain('https://www.Rival.example/path')).toBe('rival.example');
    expect(cleanDomain('shop.rival.example')).toBe('shop.rival.example');
    expect(() => cleanDomain('not a domain')).toThrow();
  });
});

/* ---------------------------------------------------------------- database */

const url = process.env.TEST_DATABASE_URL;
const schema = `to_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

describe.skipIf(!url)('off-page data with a database', () => {
  let admin: ReturnType<typeof postgres>;
  let sql: Sql;
  const saved: Record<string, string | undefined> = {};
  const ENV = { DATABASE_URL: 'postgres://unused', SESSION_SECRET: 's'.repeat(40), INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString('base64'), QUOTA_SERPAPI_DAILY: '5' };
  let alice: string, viewer: string, ws: string, project: string;
  let svc: typeof import('../lib/integrations/offpage');
  let conns: typeof import('../lib/integrations/connections');

  beforeAll(async () => {
    for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
    admin = postgres(url!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    sql = postgres(url!, { max: 3, prepare: false, onnotice: () => {}, connection: { search_path: schema } }) as unknown as Sql;
    await migrate(sql);
    svc = await import('../lib/integrations/offpage');
    conns = await import('../lib/integrations/connections');
    const p = await import('../lib/db/projects');
    const [a] = await sql`INSERT INTO users (email, name) VALUES ('alice@example.com', 'A') RETURNING id`; alice = a.id as string;
    const [v] = await sql`INSERT INTO users (email, name) VALUES ('vic@example.com', 'V') RETURNING id`; viewer = v.id as string;
    ws = (await p.createWorkspace(sql, alice, 'Agency')).id;
    await p.addMember(sql, alice, ws, 'vic@example.com', 'viewer');
    project = (await p.createProject(sql, alice, ws, { startUrl: 'https://www.site.example/' })).id;
    await p.updateProject(sql, alice, project, { brandedTerms: ['Site Example'] });
  });
  afterAll(async () => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await sql?.end(); await admin?.unsafe(`DROP SCHEMA ${schema} CASCADE`); await admin?.end();
  });

  it('imports CSV snapshots, compares them and keeps viewers read-only', async () => {
    const csv1 = 'Source URL,Target URL,Anchor\nhttps://a.example/1,https://site.example/,Site Example\nhttps://gone.example/,https://site.example/,here\n';
    const csv2 = 'Source URL,Target URL,Anchor\nhttps://a.example/1,https://site.example/,Site Example\nhttps://new.example/,https://site.example/,=HYPERLINK("x")\n';
    await svc.importBacklinksCsv(sql, alice, project, csv1, 'January');
    await new Promise((r) => setTimeout(r, 10));
    const r = await svc.importBacklinksCsv(sql, alice, project, csv2, null);
    expect(r.links).toBe(2);
    await expect(svc.importBacklinksCsv(sql, viewer, project, csv1, null)).rejects.toThrow();
    const rep = await svc.backlinkReport(sql, viewer, project);
    expect(rep.snapshot?.id).toBe(r.snapshotId);
    expect(rep.previous?.label).toBe('January');
    expect(rep.analysis?.changes).toMatchObject({ compared: true, newDomains: ['new.example'], lostDomains: ['gone.example'] });
    expect(rep.analysis?.anchorMix.brand).toBe(1);
  });

  it('says not connected without a linked provider and never calls out', async () => {
    let calls = 0;
    const f = (async () => { calls++; return json({}); }) as typeof fetch;
    expect((await svc.importBacklinksApi(sql, alice, project, 1000, f)).state).toBe('not_connected');
    await svc.addKeywords(sql, alice, project, ['site example tours', { keyword: 'wine tours', country: 'GE', language: 'en', device: 'mobile' }]);
    expect((await svc.checkRankings(sql, alice, project, {}, f)).state).toBe('not_connected');
    expect(calls).toBe(0);
  });

  it('checks rankings with SerpApi, stores results and reads competitor positions', async () => {
    const id = await conns.saveConnection(sql, alice, ws, { provider: 'serpapi', authKind: 'api-key', accountLabel: 'test', scopes: [], secret: 'k'.repeat(64) });
    await conns.linkProperty(sql, alice, project, id, { property: 'google' });
    await svc.addCompetitor(sql, alice, project, 'rival.example', 'Rival');
    await expect(svc.addCompetitor(sql, alice, project, 'blog.site.example', null)).rejects.toThrow(/own domain/);
    const f = (async (u: RequestInfo | URL) => {
      const q = new URL(String(u)).searchParams.get('q');
      return json({ organic_results: q === 'wine tours' ? [{ position: 1, link: 'https://rival.example/' }, { position: 2, link: 'https://www.site.example/wine' }] : [{ position: 1, link: 'https://rival.example/' }] });
    }) as typeof fetch;
    const r = await svc.checkRankings(sql, alice, project, { pages: 1 }, f);
    expect(r).toMatchObject({ state: 'success', data: { checked: 2, failed: 0, provider: 'serpapi' } });
    const list = await svc.listKeywords(sql, viewer, project);
    const wine = list.keywords.find((k) => k.keyword === 'wine tours')!;
    expect(wine).toMatchObject({ country: 'ge', device: 'mobile', latest: { position: 2, url: 'https://www.site.example/wine' }, competitors: { 'rival.example': 1 } });
    expect(list.keywords.find((k) => k.keyword === 'site example tours')).toMatchObject({ branded: true, latest: { position: null } });
    const view = await svc.competitorView(sql, viewer, project);
    expect(view.rows.find((x) => x.domain === 'rival.example')).toMatchObject({ ranked: 2, top3: 2 });
    // The daily budget of 5 SerpApi searches: 2 used, 3 more checks fit, then quota_exhausted.
    await svc.checkRankings(sql, alice, project, { pages: 1 }, f);
    const last = await svc.checkRankings(sql, alice, project, { pages: 1 }, f);
    expect(last.state).toBe('quota_exhausted');
  });
});
