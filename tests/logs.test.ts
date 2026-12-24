// Server logs: parsing, crawler identification and verification, privacy of
// what is stored, retention, and the report joined with a crawl.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import postgres from 'postgres';
import { migrate } from '../db/migrate.mjs';
import type { Sql } from '../lib/db/client';
import { parseCombined, parseCloudflare, parseW3c, w3cFields, detectFormat, identifyBot, redactPath, LogAggregator, linesOf, lineParser, clfTime } from '../lib/logs/parse';
import { ipToBig, parseCidr, inCidr, verifyIps, clearRangeCache, type Resolver } from '../lib/logs/verify';
import { createWorkspace, createProject, addMember } from '../lib/db/projects';
import { saveCrawl, configurationHash } from '../lib/db/crawls';
import { storeLogUpload, logReport, listLogUploads, deleteLogUpload, setLogRetention } from '../lib/logs/store';
import { AccessError } from '../lib/db/authz';
import type { HistoricCrawl } from '../lib/crawl/history';

const GOOGLE_UA = 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const line = (ip: string, path: string, status: number, ua: string, extra = '') => `${ip} - - [10/Dec/2026:13:55:36 +0100] "GET ${path} HTTP/1.1" ${status} 512 "-" "${ua}"${extra}`;

describe('log parsing', () => {
  it('reads Apache and Nginx combined lines with response times', () => {
    const e = parseCombined(line('66.249.66.1', '/a?id=5', 200, GOOGLE_UA, ' 0.250'))!;
    expect(e).toMatchObject({ ip: '66.249.66.1', method: 'GET', path: '/a?id=5', status: 200, bytes: 512, ms: 250 });
    expect(new Date(e.time).toISOString()).toBe('2026-12-10T12:55:36.000Z');
    expect(parseCombined(line('1.2.3.4', '/', 404, 'x', ' 15000'))!.ms).toBe(15); // Apache %D in microseconds
    expect(parseCombined('1.2.3.4 - - [10/Dec/2026:13:55:36 +0000] "GET / HTTP/1.1" 200 -')).toMatchObject({ bytes: 0, ua: '' });
    expect(parseCombined('garbage')).toBeNull();
    expect(clfTime('01/Feb/2026:00:00:00 -0500')).toBe(Date.UTC(2026, 1, 1, 5));
  });
  it('reads Cloudflare Logpush and W3C lines and detects the format', () => {
    const cf = JSON.stringify({ ClientIP: '40.77.167.1', ClientRequestHost: 'site.example', ClientRequestMethod: 'GET', ClientRequestURI: '/b', EdgeResponseStatus: 301, EdgeResponseBytes: 10, ClientRequestUserAgent: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)', EdgeStartTimestamp: 1765371336000000000, OriginResponseDurationMs: 42 });
    expect(parseCloudflare(cf)).toMatchObject({ ip: '40.77.167.1', path: '/b', status: 301, ms: 42, host: 'site.example', time: 1765371336000 });
    expect(parseCloudflare(JSON.stringify({ ClientRequestURI: '/', EdgeResponseStatus: 200, EdgeStartTimestamp: '2026-12-10T10:00:00Z' }))!.time).toBe(Date.parse('2026-12-10T10:00:00Z'));
    const fields = w3cFields('#Fields: date time c-ip cs-method cs-uri-stem cs-uri-query sc-status sc-bytes time-taken cs(User-Agent)')!;
    expect(parseW3c('2026-12-10 10:00:00 66.249.66.1 GET /c q=1 200 900 31 Mozilla/5.0+(compatible;+Googlebot/2.1)', fields)).toMatchObject({ path: '/c?q=1', status: 200, ms: 31, ua: 'Mozilla/5.0 (compatible; Googlebot/2.1)' });
    expect(detectFormat(['', cf])).toBe('cloudflare');
    expect(detectFormat(['#Software: Microsoft IIS'])).toBe('w3c');
    expect(detectFormat([line('1.1.1.1', '/', 200, 'x')])).toBe('combined');
  });
  it('identifies crawlers by user agent and removes query values', () => {
    expect(identifyBot(GOOGLE_UA)!.id).toBe('googlebot-smartphone');
    expect(identifyBot('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')!.id).toBe('googlebot-desktop');
    expect(identifyBot('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot')!.id).toBe('oai-searchbot');
    expect(identifyBot('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/141.0')).toBeNull();
    expect(redactPath('/search?q=john+doe&email=a@b.c&page=2#top')).toBe('/search?email=&page=&q=');
    expect(redactPath('https://site.example/x?token=abc')).toBe('/x?token=');
  });
  it('aggregates without IPs, user agents or query values, and splits verified from fake crawlers', async () => {
    const text = [line('66.249.66.1', '/a?session=secret', 200, GOOGLE_UA), line('66.249.66.1', '/a?session=other', 200, GOOGLE_UA), line('6.6.6.6', '/a', 200, GOOGLE_UA), line('9.9.9.9', '/a', 200, 'Mozilla/5.0 Chrome'), 'not a log line', ''].join('\r\n');
    async function* chunks() { yield text.slice(0, 50); yield text.slice(50); }
    const parse = lineParser('combined');
    const agg = new LogAggregator((bot, ip) => (bot.verify ? (ip.startsWith('66.249.') ? 'verified' : 'failed') : 'unverified'));
    for await (const l of linesOf(chunks())) { const e = parse(l); if (e !== 'meta') agg.add(e); }
    const { hits, summary } = agg.result();
    expect(summary).toMatchObject({ lines: 5, parsed: 4, skipped: 1, humans: 1, bots: { 'googlebot-smartphone': 3 } });
    expect(hits.sort((a, b) => a.verified.localeCompare(b.verified))).toEqual([
      { day: '2026-12-10', bot: 'googlebot-smartphone', verified: 'failed', path: '/a', status: 200, hits: 1, bytes: 512, msTotal: 0, msCount: 0 },
      { day: '2026-12-10', bot: 'googlebot-smartphone', verified: 'verified', path: '/a?session=', status: 200, hits: 2, bytes: 1024, msTotal: 0, msCount: 0 },
    ]);
    expect(JSON.stringify({ hits, summary })).not.toMatch(/66\.249|6\.6\.6\.6|secret|Googlebot\/2\.1/);
  });
  it('honours a date range', () => {
    const agg = new LogAggregator(() => 'unverified', { from: Date.UTC(2026, 11, 11), to: null });
    agg.add(parseCombined(line('1.1.1.1', '/', 200, 'bingbot')));
    expect(agg.result().summary).toMatchObject({ parsed: 0, outOfRange: 1 });
  });
});

describe('crawler verification', () => {
  it('matches IPv4 and IPv6 ranges', () => {
    expect(inCidr(ipToBig('66.249.66.1')!, parseCidr('66.249.64.0/19')!)).toBe(true);
    expect(inCidr(ipToBig('66.249.96.1')!, parseCidr('66.249.64.0/19')!)).toBe(false);
    expect(inCidr(ipToBig('2001:4860:4801:10::1')!, parseCidr('2001:4860:4801:10::/64')!)).toBe(true);
    expect(inCidr(ipToBig('::ffff:66.249.66.1')!, parseCidr('66.249.64.0/19')!)).toBe(true);
    expect(ipToBig('300.1.1.1')).toBeNull();
    expect(ipToBig('1::2::3')).toBeNull();
  });
  it('uses published ranges first, then reverse and forward DNS', async () => {
    clearRangeCache();
    const fetcher = (async (u: string | URL | Request) => String(u).includes('common-crawlers')
      ? new Response(JSON.stringify({ creationTime: '2026-12-01T00:00:00', prefixes: [{ ipv4Prefix: '66.249.64.0/19' }, { ipv6Prefix: '2001:4860:4801:10::/64' }] }))
      : new Response('not found', { status: 404 })) as typeof fetch;
    const resolver: Resolver = {
      reverse: async (ip) => { if (ip === '34.1.1.1') return ['rate-limited-proxy-34-1-1-1.google.com.']; if (ip === '5.5.5.5') return ['crawl-5-5-5-5.googlebot.com.evil.example']; if (ip === '7.7.7.7') return ['crawl-7.googlebot.com']; throw Object.assign(new Error('x'), { code: 'ENOTFOUND' }); },
      lookup: async (host) => (host.startsWith('rate-limited') ? ['34.1.1.1'] : ['8.8.8.8']),
    };
    const r = await verifyIps('google', ['66.249.66.1', '2001:4860:4801:10::5', '34.1.1.1', '5.5.5.5', '7.7.7.7', '1.2.3.4', 'nonsense', '10.0.0.5', '::1'], { fetcher, resolver });
    expect(r.results).toEqual({
      '66.249.66.1': { status: 'verified', method: 'ip-range' }, '2001:4860:4801:10::5': { status: 'verified', method: 'ip-range' },
      '34.1.1.1': { status: 'verified', method: 'dns' }, '5.5.5.5': { status: 'failed', method: 'dns' }, '7.7.7.7': { status: 'failed', method: 'dns' },
      '1.2.3.4': { status: 'failed', method: 'dns' }, nonsense: { status: 'failed', method: null }, '10.0.0.5': { status: 'failed', method: null }, '::1': { status: 'failed', method: null },
    });
    expect(r.rangesFrom).toBe('2026-12-01T00:00:00');
  });
  it('leaves addresses unverified when DNS does not answer', async () => {
    clearRangeCache();
    const r = await verifyIps('bing', ['40.77.1.1'], { fetcher: (async () => new Response('', { status: 503 })) as unknown as typeof fetch, resolver: { reverse: async () => { throw Object.assign(new Error('t'), { code: 'ETIMEOUT' }); }, lookup: async () => [] } });
    expect(r.results['40.77.1.1']).toEqual({ status: 'unverified', method: 'dns' });
  });
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('log storage', () => {
  const schema = `tl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  let admin: ReturnType<typeof postgres>; let sql: Sql; let alice: string; let bob: string; let project: string;
  const H = 'https://site.example';
  beforeAll(async () => {
    admin = postgres(url!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    sql = postgres(url!, { max: 3, prepare: false, onnotice: () => {}, connection: { search_path: schema } }) as unknown as Sql;
    await migrate(sql);
    const u = async (e: string) => (await sql`INSERT INTO users (email) VALUES (${e}) RETURNING id`)[0].id as string;
    alice = await u('alice@example.com'); bob = await u('bob@example.com');
    const ws = (await createWorkspace(sql, alice, 'W')).id;
    await addMember(sql, alice, ws, 'bob@example.com', 'viewer');
    project = (await createProject(sql, alice, ws, { startUrl: `${H}/` })).id;
    const urls = ['/', '/a', '/b', '/old'].map((p, i) => ({ url: H + p, status: p === '/old' ? 404 : 200, observed: true, indexable: p !== '/old', canonical: null, title: 't', description: null, h1: '', hash: String(i), inlinks: 2, hreflang: null, soft404: null, depth: 1, linkScore: 50 - i, words: 300, inSitemap: true }));
    await saveCrawl(sql, alice, project, { historic: { version: 1, appVersion: '2.0.0', id: 'c', date: '2026-12-01T00:00:00Z', scope: 's', host: 'site.example', state: 'complete', urls, findings: {}, issues: {}, checks: {} } as unknown as HistoricCrawl, score: null, crawlerVersion: '2.0.0', configurationHash: configurationHash('s'), idempotencyKey: 'k' });
  });
  afterAll(async () => { await sql?.end(); await admin?.unsafe(`DROP SCHEMA ${schema} CASCADE`); await admin?.end(); });

  const hit = (day: string, path: string, status: number, hits: number, verified: 'verified' | 'failed' = 'verified', bot = 'googlebot-smartphone') => ({ day, bot, verified, path, status, hits, bytes: 100, msTotal: hits * 100, msCount: hits });
  const summary = { lines: 100, parsed: 98, skipped: 2, humans: 50, bots: { 'googlebot-smartphone': 48 }, hosts: {}, outOfRange: 0, truncatedPaths: 0, firstAt: '2026-12-01T00:00:00Z', lastAt: '2026-12-08T00:00:00Z' };

  it('stores aggregates for editors only and refuses query values', async () => {
    const hits = [hit('2026-12-01', '/', 200, 10), hit('2026-12-02', '/a', 200, 5), hit('2026-12-07', '/a', 200, 9), hit('2026-12-08', '/old', 404, 4), hit('2026-12-08', '/x?sort=', 200, 3), hit('2026-12-08', '/a', 200, 7, 'failed')];
    await expect(storeLogUpload(sql, bob, project, { fileName: 'a.log', format: 'combined', summary, hits })).rejects.toBeInstanceOf(AccessError);
    await expect(storeLogUpload(sql, alice, project, { fileName: 'a.log', format: 'combined', summary, hits: [hit('2026-12-01', '/x?email=a@b.c', 200, 1)] })).rejects.toThrow(/query values/);
    await expect(storeLogUpload(sql, alice, project, { fileName: 'a.log', format: 'combined', summary, hits: [{ ...hit('2026-12-01', '/', 200, 1), bot: 'made-up' }] })).rejects.toThrow(/Invalid log row/);
    const u = await storeLogUpload(sql, alice, project, { fileName: '../access.log', format: 'combined', summary, hits, retentionDays: 30 });
    expect(u.fileName).toBe('.._access.log');
    expect(Math.round((Date.parse(u.expiresAt) - Date.parse(u.createdAt)) / 86_400_000)).toBe(30);
    expect((await listLogUploads(sql, bob, project)).map((x) => x.id)).toEqual([u.id]);
  });

  it('reports crawlers, waste and pages not requested, joined with the crawl', async () => {
    const r = await logReport(sql, bob, project);
    expect(r.bots[0]).toMatchObject({ bot: 'googlebot-smartphone', verified: 31, failed: 7 });
    expect(r.fake).toEqual([{ bot: 'googlebot-smartphone', hits: 7, paths: 1 }]);
    expect(r.topUrls[0]).toMatchObject({ path: '/a', hits: 14, inCrawl: 'indexable' });
    expect(r.errors).toEqual([{ path: '/old', status: 404, hits: 4 }]);
    expect(r.parameters).toMatchObject({ hits: 3 });
    expect(r.notCrawled.map((x) => x.url)).toEqual([`${H}/b`]);
    expect(r.waste.find((w) => w.label.startsWith('Client errors'))).toMatchObject({ hits: 4 });
    expect(r.changes[0]).toMatchObject({ bot: 'googlebot-smartphone' });
    const ranged = await logReport(sql, bob, project, { from: '2026-12-07', to: '2026-12-07' });
    expect(ranged.bots[0].verified).toBe(9);
  });

  it('deletes expired uploads and on request', async () => {
    const [u] = await listLogUploads(sql, alice, project);
    await setLogRetention(sql, alice, project, u.id, 1);
    await sql`UPDATE log_uploads SET created_at = now() - interval '3 days', expires_at = now() - interval '2 days' WHERE id = ${u.id}`;
    expect(await listLogUploads(sql, alice, project)).toEqual([]);
    expect((await sql`SELECT count(*)::int AS n FROM log_hits`)[0].n).toBe(0);
    const v = await storeLogUpload(sql, alice, project, { fileName: 'b.log', format: 'w3c', summary, hits: [hit('2026-12-01', '/', 200, 1)] });
    await expect(deleteLogUpload(sql, bob, project, v.id)).rejects.toBeInstanceOf(AccessError);
    await deleteLogUpload(sql, alice, project, v.id);
    expect(await listLogUploads(sql, alice, project)).toEqual([]);
  });
});
