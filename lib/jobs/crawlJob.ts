// lib/jobs/crawlJob.ts
//
// A site crawl run by the background worker. Each slice restores the crawl
// engine from the last checkpoint, crawls until its time is up (or a pause or
// cancel arrives), and saves a new checkpoint. When the engine is done, the
// crawl is analysed exactly like a browser crawl (shared summariseCrawl), the
// duplicate-content analysis runs in process, and the result is saved to the
// project's history together with the snapshot for reopening the full report.
import { randomUUID } from 'node:crypto';
import type { Sql } from '../db/client';
import { CrawlEngine, DEFAULT_SETTINGS, LIMITS, type CrawlSettings, type CrawlSnapshot, type CrawlProgress } from '../crawl/engine';
import { inProcessPost } from '../crawl/serverApi';
import { summariseCrawl, historicOf, duplicateInput } from '../crawl/summary';
import { analyseDuplicates } from '../crawl/duplicates';
import { saveCrawl, configurationHash } from '../db/crawls';
import { InputError } from '../db/projects';
import { APP_VERSION } from '../audit/version';
import { claimJob, heartbeat, saveCheckpoint, releaseJob, finishJob, failAttempt, packCheckpoint, unpackCheckpoint, type Claimed } from './queue';

export const CRAWL_JOB = 'site-crawl';
const DUP_THRESHOLD = 0.85;

type Env = Record<string, string | undefined>;
export const backgroundMaxUrls = (env: Env = process.env) => Math.max(10, Math.min(LIMITS.maxUrls, Number(env.BACKGROUND_MAX_URLS) || LIMITS.maxUrls));

const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const strings = (v: unknown, max: number, len: number) => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, len)).filter(Boolean).slice(0, max);

/**
 * Settings for a background crawl, from what the user sent. Background crawls
 * are public: credentials are refused (they are never stored), and raw
 * regular expressions are refused (they could stall the shared worker);
 * `*` wildcards work as in the browser.
 */
export function backgroundSettings(raw: unknown, projectStartUrl: string, env: Env = process.env): CrawlSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const f = (r.fetch && typeof r.fetch === 'object' ? r.fetch : {}) as Record<string, unknown>;
  if (f.auth || f.authorised) throw new InputError('Background crawls cannot use credentials. Crawl protected sites in the browser.');
  const include = strings(r.include, 30, 200), exclude = strings(r.exclude, 30, 200);
  if ([...include, ...exclude].some((p) => /^re:/i.test(p))) throw new InputError('Regular-expression patterns (re:) only work in browser crawls. Use * wildcards for background crawls.');
  if ([...include, ...exclude].some((p) => (p.match(/\*/g) || []).length > 6)) throw new InputError('Use at most 6 wildcards per pattern.');
  const startUrl = typeof r.startUrl === 'string' && r.startUrl.trim() ? r.startUrl.trim() : projectStartUrl;
  try { if (!/^https?:$/.test(new URL(startUrl).protocol)) throw new Error(); } catch { throw new InputError('The start URL must be an http(s) address.'); }
  const mode = oneOf(r.mode, ['spider', 'sitemap', 'list'] as const, 'spider');
  const urlList = mode === 'list' ? strings(r.urlList, backgroundMaxUrls(env), 4096).filter((u) => /^https?:\/\//i.test(u)) : [];
  if (mode === 'list' && !urlList.length) throw new InputError('Add the URLs to crawl.');
  const resources = (r.resources && typeof r.resources === 'object' ? r.resources : DEFAULT_SETTINGS.resources) as Record<string, unknown>;
  const render = f.render === 'js' && env.RENDERING_DISABLED !== '1' ? 'js' : 'html';
  return {
    ...DEFAULT_SETTINGS,
    mode, startUrl, urlList,
    sitemapUrl: typeof r.sitemapUrl === 'string' ? r.sitemapUrl.trim().slice(0, 2000) : '',
    maxUrls: Math.max(1, Math.min(backgroundMaxUrls(env), Math.floor(Number(r.maxUrls)) || DEFAULT_SETTINGS.maxUrls)),
    maxDepth: Math.max(0, Math.min(LIMITS.maxDepth, Math.floor(Number(r.maxDepth ?? DEFAULT_SETTINGS.maxDepth)))),
    speed: oneOf(r.speed, ['gentle', 'normal', 'fast'] as const, 'normal'),
    subdomains: oneOf(r.subdomains, ['same-host', 'subdomains'] as const, 'same-host'),
    params: oneOf(r.params, ['keep', 'strip-tracking', 'strip-all', 'skip'] as const, 'strip-tracking'),
    stripParams: strings(r.stripParams, 30, 60),
    include, exclude,
    respectRobots: r.respectRobots !== false,
    followNofollow: r.followNofollow === true,
    useSitemaps: r.useSitemaps !== false,
    resources: Object.fromEntries(['image', 'pdf', 'css', 'js', 'media', 'other'].map((k) => [k, resources[k] === true])),
    fetch: {
      userAgent: oneOf(f.userAgent, ['chrome-mobile', 'chrome-desktop', 'googlebot-smartphone', 'googlebot-desktop', 'bingbot-desktop', 'bingbot-smartphone', 'custom'] as const, 'chrome-mobile'),
      customUserAgent: typeof f.customUserAgent === 'string' ? f.customUserAgent.slice(0, 300) : undefined,
      render,
    },
  };
}

export interface SliceOptions { workerId?: string; sliceMs?: number; leaseMs?: number; heartbeatMs?: number; checkpointMs?: number; post?: (path: string, body: unknown) => Promise<Response>; now?: () => number }
export type SliceOutcome = 'idle' | 'continue' | 'paused' | 'cancelled' | 'succeeded' | 'retry' | 'failed';

const progressOf = (p: CrawlProgress, e: CrawlEngine) => ({ phase: p.phase, crawled: p.crawled, queued: p.queued, errors: p.errors, resourcesChecked: p.resourcesChecked, discovered: e.records.size, message: p.message ?? null, at: new Date().toISOString() });

/** Claims one crawl job and runs one slice of it. */
export async function runCrawlSlice(sql: Sql, opts: SliceOptions = {}): Promise<{ outcome: SliceOutcome; jobId?: string }> {
  const workerId = opts.workerId ?? `w-${randomUUID().slice(0, 8)}`;
  const leaseMs = opts.leaseMs ?? 90_000;
  const job = await claimJob(sql, workerId, leaseMs, [CRAWL_JOB]);
  if (!job) return { outcome: 'idle' };
  try {
    return { outcome: await slice(sql, job, workerId, leaseMs, opts), jobId: job.id };
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Background crawl failed';
    console.error('[crawl job]', job.id, message);
    return { outcome: await failAttempt(sql, job, workerId, message.slice(0, 500)), jobId: job.id };
  }
}

async function slice(sql: Sql, job: Claimed, workerId: string, leaseMs: number, opts: SliceOptions): Promise<SliceOutcome> {
  const now = opts.now ?? Date.now;
  const deadline = now() + (opts.sliceMs ?? 45_000);
  const post = opts.post ?? inProcessPost;
  let engine: CrawlEngine;
  let lastProgress: CrawlProgress | null = null;
  const onProgress = (p: CrawlProgress) => { lastProgress = p; };
  if (job.checkpoint) {
    const snap = unpackCheckpoint<CrawlSnapshot>(job.checkpoint);
    engine = CrawlEngine.restore(snap, { post, onProgress });
  } else {
    const settings = job.payload.settings as CrawlSettings;
    if (!settings || typeof settings !== 'object') throw new Error('The job has no crawl settings');
    engine = new CrawlEngine(settings, { post, onProgress });
  }
  engine.runId = job.id;

  const finished = engine.progress.phase === 'done';
  if (!finished) {
    const run = engine.info ? engine.resume() : engine.run();
    let control: 'ok' | 'pause' | 'cancel' | 'lost' = 'ok';
    let lastBeat = now(), lastSave = now();
    let done = false;
    void run.finally(() => { done = true; });
    while (!done) {
      await Promise.race([run, new Promise((r) => setTimeout(r, 1000))]);
      if (done) break;
      if (now() - lastBeat >= (opts.heartbeatMs ?? 10_000)) {
        lastBeat = now();
        control = await heartbeat(sql, job.id, workerId, leaseMs, progressOf(lastProgress ?? engine.progress, engine));
        if (control !== 'ok') { engine.stop(); break; }
      }
      if (now() >= deadline) { engine.stop(); break; }
      if (now() - lastSave >= (opts.checkpointMs ?? 30_000)) {
        lastSave = now();
        await saveCheckpoint(sql, job.id, workerId, packCheckpoint(engine.snapshot()));
      }
    }
    await run;
    if (control === 'lost') return 'continue';
    if (control === 'cancel') { await finishJob(sql, job.id, workerId, 'cancelled'); return 'cancelled'; }
    const phase = engine.progress.phase;
    if (phase === 'error') throw new Error(engine.progress.message || 'The crawl stopped with an error');
    if (phase !== 'done') {
      await saveCheckpoint(sql, job.id, workerId, packCheckpoint(engine.snapshot()));
      await heartbeat(sql, job.id, workerId, leaseMs, progressOf(engine.progress, engine));
      await releaseJob(sql, job.id, workerId, control === 'pause' ? 'paused' : 'queued');
      return control === 'pause' ? 'paused' : 'continue';
    }
    // Keep the finished crawl, so a failure while saving does not crawl again.
    await saveCheckpoint(sql, job.id, workerId, packCheckpoint(engine.snapshot()));
  }

  // Finished: analyse like the browser does, then save to the project.
  await heartbeat(sql, job.id, workerId, leaseMs, { ...progressOf(engine.progress, engine), message: 'Analysing the crawl' });
  const dupPages = duplicateInput(engine);
  const dup = dupPages.length >= 2 ? { result: analyseDuplicates(dupPages), threshold: DUP_THRESHOLD } : null;
  const summary = summariseCrawl(engine, { dup });
  const historic = historicOf(engine, summary, false);
  if (!historic || !job.projectId || !job.createdBy) throw new Error('The crawl found no pages to save');
  const snapshot = packCheckpoint(engine.snapshot());
  const resultId = await saveCrawl(sql, job.createdBy, job.projectId, {
    historic, score: summary.score, crawlerVersion: APP_VERSION, configurationHash: configurationHash(historic.scope),
    coverage: summary.coverage ? { origin: 'background', state: summary.coverage.state, counts: summary.coverage.counts, skippedTotal: summary.coverage.skippedTotal } : { origin: 'background' },
    idempotencyKey: `job:${job.id}`, startedAt: job.startedAt, label: typeof job.payload.label === 'string' ? job.payload.label : null,
  });
  // The full crawl, to open its report again (kept like the crawl, until deleted).
  const key = `crawl:${resultId}`;
  await sql`INSERT INTO artifacts (key, workspace_id, content_type, body, size) VALUES (${key}, ${job.workspaceId}, 'application/json+gzip', ${snapshot}, ${snapshot.length})
    ON CONFLICT (key) DO UPDATE SET body = EXCLUDED.body, size = EXCLUDED.size, created_at = now()`;
  await sql`UPDATE crawl_runs SET artifact_key = ${key} WHERE id = ${resultId}`;
  await heartbeat(sql, job.id, workerId, leaseMs, { ...progressOf(engine.progress, engine), message: null });
  await finishJob(sql, job.id, workerId, 'succeeded', { resultId });
  return 'succeeded';
}

/** The saved snapshot of a crawl (background crawls), for reopening its report. */
export async function crawlSnapshot(sql: Sql, userId: string, crawlId: string): Promise<CrawlSnapshot | null> {
  const { requireCrawl } = await import('../db/authz');
  await requireCrawl(sql, userId, crawlId);
  const [a] = await sql`SELECT a.body FROM crawl_runs c JOIN artifacts a ON a.key = c.artifact_key WHERE c.id = ${crawlId}`;
  return a ? unpackCheckpoint<CrawlSnapshot>(a.body as Buffer) : null;
}
