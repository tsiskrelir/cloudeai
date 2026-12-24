// Background crawl jobs: settings, the queue (leases, pause, cancel, retry)
// and slices of a real crawl engine against a fake site. Needs
// TEST_DATABASE_URL for the database parts.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import postgres from 'postgres';
import { migrate } from '../db/migrate.mjs';
import type { Sql } from '../lib/db/client';
import { createWorkspace, createProject, addMember, InputError } from '../lib/db/projects';
import { enqueueJob, controlJob, claimJob, heartbeat, getJob, listJobs, MAX_ACTIVE_JOBS } from '../lib/jobs/queue';
import { backgroundSettings, runCrawlSlice, crawlSnapshot, CRAWL_JOB } from '../lib/jobs/crawlJob';
import { workerAuthorised, workerConfig } from '../lib/jobs/runner';
import { listCrawls, getHistoricCrawl, deleteCrawl } from '../lib/db/crawls';
import { AccessError } from '../lib/db/authz';

describe('background crawl settings', () => {
  it('refuses credentials and raw regular expressions, clamps limits', () => {
    expect(() => backgroundSettings({ fetch: { authorised: true, auth: { kind: 'basic' } } }, 'https://a.example/')).toThrow(/credentials/);
    expect(() => backgroundSettings({ exclude: ['re:(a+)+$'] }, 'https://a.example/')).toThrow(/Regular-expression/);
    expect(() => backgroundSettings({ startUrl: 'ftp://a.example/' }, 'https://a.example/')).toThrow(/http/);
    const s = backgroundSettings({ maxUrls: 999_999, speed: 'warp', mode: 'nope', exclude: ['/tag/*'] }, 'https://a.example/', { BACKGROUND_MAX_URLS: '300' });
    expect(s).toMatchObject({ startUrl: 'https://a.example/', maxUrls: 300, speed: 'normal', mode: 'spider', exclude: ['/tag/*'] });
    expect(s.fetch.auth).toBeUndefined();
    expect(backgroundSettings({ fetch: { render: 'js' } }, 'https://a.example/', { RENDERING_DISABLED: '1' }).fetch.render).toBe('html');
  });
  it('accepts the worker secret only in constant-time comparison of the full value', () => {
    const env = { WORKER_SECRET: 's'.repeat(40) };
    expect(workerAuthorised(`Bearer ${'s'.repeat(40)}`, env)).toBe(true);
    expect(workerAuthorised(`Bearer ${'s'.repeat(39)}`, env)).toBe(false);
    expect(workerAuthorised(null, env)).toBe(false);
    expect(workerAuthorised(`Bearer short`, { WORKER_SECRET: 'short' })).toBe(false);
    expect(workerConfig({ BACKGROUND_WORKER: 'external', WORKER_SLICE_SECONDS: '2' })).toMatchObject({ mode: 'external', sliceMs: 10_000 });
  });
});

/* A fake site of N pages in a chain, each linking to the next and home. */
const ORIGIN = 'https://bg.example';
function fakeSite(n: number, opts: { delayMs?: number; failStart?: number } = {}) {
  let starts = 0;
  const pageOf = (url: string) => {
    const m = /\/p(\d+)$/.exec(new URL(url).pathname);
    const i = url === `${ORIGIN}/` ? 0 : m ? Number(m[1]) : -1;
    const exists = i >= 0 && i < n;
    const links = exists && i + 1 < n ? [{ url: `${ORIGIN}/p${i + 1}`, anchor: `Page ${i + 1}`, rel: '', follow: true, position: 'content' }, { url: `${ORIGIN}/`, anchor: 'Home', rel: '', follow: true, position: 'nav' }] : [];
    const words = `page ${i} ` + 'unique words about topic number '.repeat(20) + i;
    return {
      url, finalUrl: url, status: exists ? 200 : 404, redirects: [], contentType: 'text/html', bytes: 2000, ms: 40, isHtml: true,
      noindex: false, nofollowPage: false, canonical: exists ? url : null, title: exists ? `Title ${i}` : 'Not found', metaDescription: exists ? `Description ${i}` : null,
      h1: exists ? [`Heading ${i}`] : ['404'], h2Count: 1, lang: 'en', hreflangCount: 0, wordCount: exists ? 300 : 5, contentHash: `h${i}`, minhash: null,
      blocks: [], passages: [{ t: words }], links, resources: [],
    };
  };
  const post = async (path: string, body: unknown): Promise<Response> => {
    const b = body as Record<string, unknown>;
    if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
    if (path === '/api/crawl/start') {
      starts++;
      if (opts.failStart && starts <= opts.failStart) return Response.json({ error: 'Start failed' }, { status: 400 });
      return Response.json({ start: `${ORIGIN}/`, robots: { state: 'missing', status: 404, content: null, token: 'googlebot', sitemaps: [] }, sitemap: null });
    }
    if (path === '/api/crawl/probe') return Response.json({ probes: (b.bases as string[]).map((base) => ({ base, url: `${ORIGIN}${base}x-missing`, status: 404, finalUrl: `${ORIGIN}${base}x-missing`, redirects: 0, title: 'Not found', wordCount: 5, contentHash: 'nf', verdict: 'ok' })) });
    if (path === '/api/crawl/pages') return Response.json({ pages: ((b.urls as string[]) ?? []).map(pageOf), resources: [] });
    return Response.json({ error: 'unknown' }, { status: 404 });
  };
  return { post, starts: () => starts };
}

const url = process.env.TEST_DATABASE_URL;
const schema = `j_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
let admin: ReturnType<typeof postgres>;
let sql: Sql;
let owner: string, viewer: string, project: string, ws: string;

describe.skipIf(!url)('background crawl jobs', () => {
  beforeAll(async () => {
    admin = postgres(url!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    sql = postgres(url!, { max: 4, prepare: false, onnotice: () => {}, connection: { search_path: schema } }) as unknown as Sql;
    await migrate(sql);
    owner = (await sql`INSERT INTO users (email) VALUES ('o@x.example') RETURNING id`)[0].id as string;
    viewer = (await sql`INSERT INTO users (email) VALUES ('v@x.example') RETURNING id`)[0].id as string;
    ws = (await createWorkspace(sql, owner, 'W')).id;
    await addMember(sql, owner, ws, 'v@x.example', 'viewer');
    project = (await createProject(sql, owner, ws, { startUrl: `${ORIGIN}/` })).id;
  });
  afterAll(async () => {
    await sql?.end();
    await admin?.unsafe(`DROP SCHEMA ${schema} CASCADE`);
    await admin?.end();
  });

  const settings = () => backgroundSettings({ maxUrls: 60, maxDepth: 30, speed: 'fast', useSitemaps: false, resources: {} }, `${ORIGIN}/`);

  it('enqueues idempotently, checks roles and limits unfinished jobs', async () => {
    const a = await enqueueJob(sql, owner, project, CRAWL_JOB, { settings: settings() }, 'k1');
    expect((await enqueueJob(sql, owner, project, CRAWL_JOB, { settings: settings() }, 'k1')).id).toBe(a.id);
    await expect(enqueueJob(sql, viewer, project, CRAWL_JOB, {}, 'k2')).rejects.toBeInstanceOf(AccessError);
    await expect(controlJob(sql, viewer, a.id, 'pause')).rejects.toBeInstanceOf(AccessError);
    for (let i = 2; i <= MAX_ACTIVE_JOBS; i++) await enqueueJob(sql, owner, project, CRAWL_JOB, { settings: settings() }, `k${i}`);
    await expect(enqueueJob(sql, owner, project, CRAWL_JOB, { settings: settings() }, 'k-extra')).rejects.toBeInstanceOf(InputError);
    for (const j of await listJobs(sql, owner, project)) await controlJob(sql, owner, j.id, 'cancel');
    expect((await getJob(sql, owner, a.id)).state).toBe('cancelled');
    await expect(controlJob(sql, owner, a.id, 'resume')).rejects.toBeInstanceOf(InputError);
  });

  it('crawls in slices with checkpoints, then saves the crawl and its snapshot', async () => {
    const site = fakeSite(12, { delayMs: 120 });
    const job = await enqueueJob(sql, owner, project, CRAWL_JOB, { settings: settings(), label: 'Background' }, 'slices');
    // Short slices: the crawl needs several, each continuing from the checkpoint.
    const outcomes: string[] = [];
    for (let i = 0; i < 40; i++) {
      const r = await runCrawlSlice(sql, { sliceMs: 400, heartbeatMs: 100, post: site.post });
      outcomes.push(r.outcome);
      if (r.outcome === 'succeeded' || r.outcome === 'idle') break;
    }
    expect(outcomes.filter((o) => o === 'continue').length).toBeGreaterThan(0);
    expect(outcomes).toContain('succeeded');
    expect(site.starts()).toBe(1); // robots.txt and setup ran once, not per slice
    const done = await getJob(sql, owner, job.id);
    expect(done).toMatchObject({ state: 'succeeded', hasCheckpoint: false });
    const [saved] = await listCrawls(sql, owner, project);
    expect(saved.id).toBe(done.resultId);
    expect(saved).toMatchObject({ label: 'Background', urls: 12, state: 'complete' });
    const historic = await getHistoricCrawl(sql, owner, done.resultId!);
    expect(historic.score?.overall).toBeGreaterThan(0);
    expect(historic.urls.filter((u) => u.observed)).toHaveLength(12);
    const snap = await crawlSnapshot(sql, owner, done.resultId!);
    expect(snap?.records).toHaveLength(12);
    expect(snap?.settings.fetch.auth).toBeUndefined();
    await deleteCrawl(sql, owner, done.resultId!);
    expect((await sql`SELECT count(*)::int AS n FROM artifacts`)[0].n).toBe(0);
  });

  it('pauses, resumes and cancels a running crawl through its worker', async () => {
    const site = fakeSite(40, { delayMs: 150 });
    const job = await enqueueJob(sql, owner, project, CRAWL_JOB, { settings: settings() }, 'pause');
    const running = runCrawlSlice(sql, { sliceMs: 20_000, heartbeatMs: 100, post: site.post });
    await new Promise((r) => setTimeout(r, 500));
    expect((await controlJob(sql, owner, job.id, 'pause')).control).toBe('pause');
    expect((await running).outcome).toBe('paused');
    const paused = await getJob(sql, owner, job.id);
    expect(paused).toMatchObject({ state: 'paused', hasCheckpoint: true });
    expect(await runCrawlSlice(sql, { post: site.post })).toEqual({ outcome: 'idle' });
    await controlJob(sql, owner, job.id, 'resume');
    const again = runCrawlSlice(sql, { sliceMs: 20_000, heartbeatMs: 100, post: site.post });
    await new Promise((r) => setTimeout(r, 400));
    await controlJob(sql, owner, job.id, 'cancel');
    expect((await again).outcome).toBe('cancelled');
    expect(await getJob(sql, owner, job.id)).toMatchObject({ state: 'cancelled', hasCheckpoint: false, resultId: null });
  });

  it('retries failed slices with back-off, then fails and can be retried by the user', async () => {
    const site = fakeSite(3, { failStart: 10 });
    const job = await enqueueJob(sql, owner, project, CRAWL_JOB, { settings: settings() }, 'fail');
    expect((await runCrawlSlice(sql, { post: site.post })).outcome).toBe('retry');
    let j = await getJob(sql, owner, job.id);
    expect(j).toMatchObject({ state: 'queued', attempts: 1, error: 'Start failed' });
    expect((await runCrawlSlice(sql, { post: site.post })).outcome).toBe('idle'); // waiting for run_after
    await sql`UPDATE background_jobs SET run_after = now() WHERE id = ${job.id}`;
    expect((await runCrawlSlice(sql, { post: site.post })).outcome).toBe('retry');
    await sql`UPDATE background_jobs SET run_after = now() WHERE id = ${job.id}`;
    expect((await runCrawlSlice(sql, { post: site.post })).outcome).toBe('failed');
    j = await getJob(sql, owner, job.id);
    expect(j).toMatchObject({ state: 'failed', attempts: 3 });
    await controlJob(sql, owner, job.id, 'retry');
    const ok = fakeSite(3);
    let out = '';
    for (let i = 0; i < 5 && out !== 'succeeded'; i++) out = (await runCrawlSlice(sql, { post: ok.post })).outcome;
    expect(out).toBe('succeeded');
  });

  it('takes over a job whose worker died, counting the attempt', async () => {
    const site = fakeSite(3);
    const job = await enqueueJob(sql, owner, project, CRAWL_JOB, { settings: settings() }, 'crash');
    const claimed = await claimJob(sql, 'dead-worker', 60_000, [CRAWL_JOB]);
    expect(claimed?.id).toBe(job.id);
    expect(await runCrawlSlice(sql, { post: site.post })).toEqual({ outcome: 'idle' }); // lease still valid
    await sql`UPDATE background_jobs SET lease_until = now() - interval '1 second' WHERE id = ${job.id}`;
    expect(await heartbeat(sql, job.id, 'other', 1000, {})).toBe('lost');
    let out = '';
    for (let i = 0; i < 5 && out !== 'succeeded'; i++) out = (await runCrawlSlice(sql, { post: site.post })).outcome;
    expect(out).toBe('succeeded');
    expect((await getJob(sql, owner, job.id)).attempts).toBe(1);
  });
});
