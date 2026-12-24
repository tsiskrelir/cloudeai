// AI search visibility (AI Overviews through SERP providers, manual
// observations) and the Ranking Signals overview.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import postgres from 'postgres';
import { randomBytes } from 'node:crypto';
import { migrate } from '../db/migrate.mjs';
import type { Sql } from '../lib/db/client';
import { aiFromDfs, aiFromSerpapi } from '../lib/integrations/serp/aiOverview';
import { judgeOverview } from '../lib/integrations/aiVisibility';
import { serpapiAiOverview } from '../lib/integrations/serp/serpapi';
import { insightsOf, cwvOf, validateHistoricCrawl, type HistoricCrawl } from '../lib/crawl/history';

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

describe('AI Overview parsing', () => {
  it('reads DataForSEO ai_overview items with nested references', () => {
    const ai = aiFromDfs([{ type: 'organic' }, { type: 'ai_overview', items: [{ type: 'ai_overview_element', text: 'Site Example runs wine tours in Kakheti.', references: [{ url: 'https://www.site.example/wine', domain: 'www.site.example', title: 'Wine tours' }] }, { type: 'ai_overview_element', text: 'Rival also does.', references: [{ url: 'https://rival.example/', title: 'Rival' }, { url: 'https://www.site.example/wine' }] }] }]);
    expect(ai.present).toBe(true);
    expect(ai.text).toBe('Site Example runs wine tours in Kakheti. Rival also does.');
    expect(ai.references).toEqual([{ url: 'https://www.site.example/wine', domain: 'site.example', title: 'Wine tours' }, { url: 'https://rival.example/', domain: 'rival.example', title: 'Rival' }]);
    expect(aiFromDfs([{ type: 'organic' }])).toEqual({ present: false, text: '', references: [] });
    expect(aiFromDfs([{ type: 'ai_overview', asynchronous_ai_overview: true }]).present).toBeNull();
  });
  it('reads SerpApi ai_overview and follows the page token', async () => {
    expect(aiFromSerpapi({ text_blocks: [{ snippet: 'Answer.', list: [{ title: 'One', snippet: 'two' }] }], references: [{ title: 'S', link: 'https://site.example/a' }] })).toEqual({ present: true, text: 'Answer. One two', references: [{ url: 'https://site.example/a', domain: 'site.example', title: 'S' }], pageToken: null });
    const urls: string[] = []; let spent = 0;
    const f = (async (u: RequestInfo | URL) => { urls.push(String(u)); const p = new URL(String(u)).searchParams;
      return json(p.get('engine') === 'google_ai_overview' ? { ai_overview: { text_blocks: [{ snippet: 'Later answer' }], references: [] } } : { ai_overview: { page_token: 'tok' } }); }) as typeof fetch;
    const r = await serpapiAiOverview(f, 'key', { keyword: 'wine tours', country: 'GE', language: 'en', location: '', device: 'mobile' }, async () => { spent++; });
    expect(r).toMatchObject({ searches: 2, ai: { present: true, text: 'Later answer' } });
    expect(spent).toBe(2);
    expect(new URL(urls[1]).searchParams.get('page_token')).toBe('tok');
    expect(new URL(urls[0]).searchParams.get('gl')).toBe('ge');
  });
  it('judges mentions by whole words and citations by domain', () => {
    const ai = { present: true as const, text: 'Try Site Example or rival tours. Not siteexamplefoo.', references: [{ url: 'https://blog.site.example/x', domain: 'blog.site.example', title: '' }, { url: 'https://other.example/', domain: 'other.example', title: '' }] };
    expect(judgeOverview(ai, 'site.example', ['Site Example'], ['rival.example', 'other.example', 'none.example'])).toEqual({
      answerPresent: true, websiteMentioned: true, citationPresent: true, citedUrls: ['https://blog.site.example/x'],
      competitorMentions: [{ domain: 'rival.example', mentioned: true, cited: false }, { domain: 'other.example', mentioned: false, cited: true }, { domain: 'none.example', mentioned: false, cited: false }],
    });
    expect(judgeOverview({ present: true, text: 'nothing here', references: [] }, 'site.example', [], []).websiteMentioned).toBe(false);
    expect(judgeOverview({ present: null, text: '', references: [] }, 'site.example', [], ['x.example'])).toMatchObject({ answerPresent: null, websiteMentioned: null, citationPresent: null });
  });
});

describe('saved crawl insights', () => {
  it('keeps trust, readiness, content counts and Core Web Vitals small and validated', () => {
    const sig = (id: string, status: 'ok' | 'missing') => ({ id, label: id, status, observed: 1, eligible: 2, detail: 'long text', examples: ['https://x'] });
    const content = { pages: [{}, {}], thin: [{}], boilerplate: [], freshness: { stale: [{}], dated: 1 }, clusters: [{}] } as never;
    const cwv = cwvOf({ cwv: [{ state: 'ok', fetchedAt: '2026-12-01T00:00:00Z', field: { scope: 'origin', overall: 'good' }, lab: { score: 80 } }, { state: 'ok', fetchedAt: '2026-12-02T00:00:00Z', field: null, lab: { score: 40 } }, { state: 'quota', fetchedAt: '2026-12-02T00:00:00Z', field: null, lab: null }] });
    expect(cwv).toEqual({ sampled: 2, good: 1, needsImprovement: 0, poor: 0, noField: 1, originOnly: 1, labMedian: 80, measuredAt: '2026-12-02T00:00:00Z' });
    expect(cwvOf({ cwv: [] })).toBeUndefined();
    const ins = insightsOf({ content, linking: { opportunities: [{}, {}, {}], buried: [] }, trust: { profile: 'travel', signals: [sig('authors', 'missing')] }, readiness: { established: [sig('canonical', 'ok')], content: [], experimental: [] }, cwv })!;
    expect(ins.trust[0]).toEqual({ id: 'authors', label: 'authors', status: 'missing', observed: 1, eligible: 2 });
    expect(ins.content).toEqual({ pages: 2, thin: 1, boilerplate: 0, stale: 1, dated: 1, clusters: 1, opportunities: 3, buried: 0 });
    const h = { version: 1, appVersion: '2.0.0', id: 'x', date: '2026-12-01T00:00:00Z', scope: 's', host: 'site.example', state: 'complete', urls: [], findings: {}, insights: ins } as HistoricCrawl;
    expect(validateHistoricCrawl(h)).toBeNull();
    expect(validateHistoricCrawl({ ...h, insights: { ...ins, trust: [{ ...ins.trust[0], status: 'great' }] } })).toBe('Invalid insights');
    expect(validateHistoricCrawl({ ...h, insights: { ...ins, cwv: { ...cwv, good: 'many' } } })).toBe('Invalid insights');
  });
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('AI visibility and ranking signals with a database', () => {
  const schema = `ta_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  let admin: ReturnType<typeof postgres>; let sql: Sql;
  const saved: Record<string, string | undefined> = {};
  const ENV = { DATABASE_URL: 'postgres://unused', SESSION_SECRET: 's'.repeat(40), INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString('base64'), QUOTA_SERPAPI_DAILY: '20' };
  let alice: string, viewer: string, ws: string, project: string;
  let vis: typeof import('../lib/integrations/aiVisibility');
  let sig: typeof import('../lib/integrations/rankingSignals');

  beforeAll(async () => {
    for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
    admin = postgres(url!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    sql = postgres(url!, { max: 3, prepare: false, onnotice: () => {}, connection: { search_path: schema } }) as unknown as Sql;
    await migrate(sql);
    vis = await import('../lib/integrations/aiVisibility');
    sig = await import('../lib/integrations/rankingSignals');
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

  it('lists every signal as unavailable without data and never computes a score', async () => {
    const r = await sig.rankingSignals(sql, viewer, project);
    expect(r.signals.length).toBeGreaterThanOrEqual(14);
    expect(r.signals.every((s) => s.kind === 'unavailable' && s.value === null && s.howTo)).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/"score"|overall/i);
    expect(r.note).toMatch(/not a ranking-factor score/);
    await expect(sig.rankingSignals(sql, (await sql`INSERT INTO users (email) VALUES ('eve@example.com') RETURNING id`)[0].id as string, project)).rejects.toThrow();
  });

  it('manages prompts, refuses the API path without a provider and records manual observations', async () => {
    await expect(vis.addPrompts(sql, viewer, project, ['x'])).rejects.toThrow();
    expect(await vis.addPrompts(sql, alice, project, ['best wine tours georgia', { prompt: 'kakheti day trip', language: 'en', location: 'Tbilisi' }, 'best wine tours georgia'])).toEqual({ added: 2 });
    let calls = 0;
    expect((await vis.checkAiOverviews(sql, alice, project, {}, (async () => { calls++; return json({}); }) as typeof fetch)).state).toBe('not_connected');
    expect(calls).toBe(0);
    const [p] = (await vis.aiVisibility(sql, viewer, project)).prompts;
    await expect(vis.addManualObservation(sql, alice, project, { promptId: p.id, surface: 'google-ai-overview', observedAt: '2026-12-01' })).rejects.toThrow(/by hand/);
    await expect(vis.addManualObservation(sql, alice, project, { promptId: p.id, surface: 'chatgpt-search', observedAt: '2020-01-01' })).rejects.toThrow(/date/);
    await expect(vis.addManualObservation(sql, alice, project, { promptId: p.id, surface: 'chatgpt-search', observedAt: '2026-12-01', citedUrls: 'javascript:alert(1)' })).rejects.toThrow(/Not a link/);
    await expect(vis.addManualObservation(sql, alice, project, { promptId: p.id, surface: 'chatgpt-search', observedAt: '2026-12-01', citedUrls: 'https://rival.example/' })).rejects.toThrow(/must be on site\.example/);
    await vis.addManualObservation(sql, alice, project, { promptId: p.id, surface: 'chatgpt-search', observedAt: '2026-12-01', answerPresent: 'yes', websiteMentioned: 'no', citationPresent: 'no', competitorMentions: [{ domain: 'rival.example', mentioned: true, cited: true }, { domain: 'bad domain', mentioned: true }] });
    await vis.addManualObservation(sql, alice, project, { promptId: p.id, surface: 'chatgpt-search', observedAt: '2026-12-10', answerPresent: 'yes', websiteMentioned: 'yes', citedUrls: 'https://www.site.example/wine', responseEvidence: 'Site Example offers…' });
    const v = await vis.aiVisibility(sql, viewer, project);
    const got = v.prompts.find((x) => x.id === p.id)!;
    expect(got.latest['chatgpt-search']).toMatchObject({ method: 'manual', provider: 'OpenAI', websiteMentioned: true, citedUrls: ['https://www.site.example/wine'] });
    expect(got.history[1]).toMatchObject({ citedUrls: [], citationPresent: false, competitorMentions: [{ domain: 'rival.example', mentioned: true, cited: true }] });
    expect(got.history[0].limitations).toMatch(/one observation/);
    expect(v.surfaces[0]).toMatchObject({ surface: 'chatgpt-search', method: 'manual', prompts: 1, mentioned: 1, cited: 1, changes: [{ change: 'not mentioned → cited' }] });
  });

  it('checks AI Overviews through SerpApi and stores evidence with limitations', async () => {
    const conns = await import('../lib/integrations/connections');
    const offpage = await import('../lib/integrations/offpage');
    const id = await conns.saveConnection(sql, alice, ws, { provider: 'serpapi', authKind: 'api-key', accountLabel: 'test', scopes: [], secret: 'k'.repeat(64) });
    await conns.linkProperty(sql, alice, project, id, { property: 'google' });
    await offpage.addCompetitor(sql, alice, project, 'rival.example', null);
    const f = (async (u: RequestInfo | URL) => {
      const q = new URL(String(u)).searchParams.get('q');
      return q === 'kakheti day trip' ? json({ organic_results: [] }) : json({ ai_overview: { text_blocks: [{ snippet: 'Rival and Site Example both run tours.' }], references: [{ title: 'Tours', link: 'https://www.site.example/tours' }] } });
    }) as typeof fetch;
    const r = await vis.checkAiOverviews(sql, alice, project, { country: 'GE' }, f);
    expect(r).toMatchObject({ state: 'success', data: { checked: 2, failed: 0, provider: 'serpapi' } });
    const v = await vis.aiVisibility(sql, viewer, project);
    const best = v.prompts.find((p) => p.prompt === 'best wine tours georgia')!.latest['google-ai-overview'];
    expect(best).toMatchObject({ method: 'api', answerPresent: true, websiteMentioned: true, citationPresent: true, citedUrls: ['https://www.site.example/tours'], competitorMentions: [{ domain: 'rival.example', mentioned: true, cited: false }], location: 'GE' });
    expect(best.limitations).toMatch(/One request made by the provider/);
    expect(best.responseEvidence).toMatch(/References:\n- Tours https:\/\/www\.site\.example\/tours/);
    expect(v.prompts.find((p) => p.prompt === 'kakheti day trip')!.latest['google-ai-overview']).toMatchObject({ answerPresent: false, websiteMentioned: false });

    const s = await sig.rankingSignals(sql, viewer, project);
    const ai = s.signals.find((x) => x.id === 'ai-visibility')!;
    expect(ai).toMatchObject({ confidence: 'low', value: 'cited in 2, mentioned in 2 of 2 AI answers' });
    expect(ai.source).toMatch(/serpapi/);
    expect(s.signals.find((x) => x.id === 'health')!.kind).toBe('unavailable');
  });

  it('labels crawl, search console and backlink signals with their kind, source and coverage', async () => {
    const { saveCrawl, configurationHash } = await import('../lib/db/crawls');
    const H = 'https://www.site.example';
    const urls = ['/', '/a', '/b'].map((p, i) => ({ url: H + p, status: 200, observed: true, indexable: true, canonical: null, title: 't', description: null, h1: '', hash: String(i), inlinks: i ? 1 : 5, hreflang: null, soft404: null, depth: i * 2, linkScore: 60 - i * 20, words: 300, inSitemap: true }));
    const sg = (id: string, status: 'ok' | 'missing') => ({ id, label: id, status, observed: null, eligible: null });
    const insights = { profile: 'travel', trust: [sg('about', 'ok'), sg('authors', 'missing')], readiness: { established: [sg('canonical', 'ok'), sg('robots', 'ok'), sg('html', 'missing')], content: [], experimental: [sg('llms', 'missing')] }, content: { pages: 3, thin: 1, boilerplate: 0, stale: 0, dated: 2, clusters: 1, opportunities: 4, buried: 0 } };
    await saveCrawl(sql, alice, project, { historic: { version: 1, appVersion: '2.0.0', id: 'c', date: new Date().toISOString(), scope: 's', host: 'www.site.example', state: 'complete', urls, findings: {}, insights } as unknown as HistoricCrawl, score: null, crawlerVersion: '2.0.0', configurationHash: configurationHash('s'), idempotencyKey: 'k1' });
    const today = new Date();
    const days = Array.from({ length: 60 }, (_, i) => new Date(today.getTime() - i * 86_400_000).toISOString().slice(0, 10));
    for (const [i, d] of days.entries()) await sql`INSERT INTO search_performance_daily (project_id, source, property, day, clicks, impressions, position) VALUES (${project}, 'google-search-console', 'sc-domain:site.example', ${d}, ${i < 28 ? 10 : 5}, 100, 8)`;
    await sql`INSERT INTO search_query_pages (project_id, source, property, start_date, end_date, query, page, clicks, impressions, position) VALUES
      (${project}, 'google-search-console', 'p', ${days[59]}, ${days[0]}, 'site example', ${H + '/'}, 40, 100, 1.2),
      (${project}, 'google-search-console', 'p', ${days[59]}, ${days[0]}, 'wine tours', ${H + '/a'}, 2, 300, 14),
      (${project}, 'google-search-console', 'p', ${days[59]}, ${days[0]}, 'wine tours', ${H + '/b'}, 1, 80, 18)`;
    await (await import('../lib/integrations/offpage')).importBacklinksCsv(sql, alice, project, 'Source URL,Target URL,Anchor\nhttps://a.example/1,https://www.site.example/,x\nhttps://www.a.example/2,https://www.site.example/a,y\nhttps://b.example/,https://www.site.example/,z\n', null);

    const s = await sig.rankingSignals(sql, viewer, project);
    const by = Object.fromEntries(s.signals.map((x) => [x.id, x]));
    expect(by.indexable).toMatchObject({ kind: 'directly_measured', value: '3 of 3', confidence: 'high', coverage: '3 of 3 URLs observed' });
    expect(by['internal-links']).toMatchObject({ kind: 'heuristic', value: 'median link score 40' });
    expect(by.trust).toMatchObject({ kind: 'heuristic', value: '1 present, 0 partial, 1 missing' });
    expect(by['ai-readiness']).toMatchObject({ value: '2 of 3 established requirements met' });
    expect(by.content.kind).toBe('estimated');
    expect(by.cwv.kind).toBe('unavailable');
    expect(by['search-google-search-console']).toMatchObject({ kind: 'search_engine_reported', value: '280 clicks, 2,800 impressions (28 days)', coverage: '28 of 28 days' });
    expect(by['search-google-search-console'].detail).toMatch(/clicks \+100%/);
    expect(by['search-bing-webmaster-tools'].kind).toBe('unavailable');
    expect(by.brand).toMatchObject({ kind: 'search_engine_reported', value: '40 branded clicks (93% of clicks)' });
    expect(by.backlinks).toMatchObject({ kind: 'third_party_reported', value: '2 referring domains, 3 links' });
    expect(s.opportunities.map((o) => o.id).sort()).toEqual(['cannibalisation', 'link-opportunities', 'striking', 'thin']);
  });
});
