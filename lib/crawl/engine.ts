// lib/crawl/engine.ts
// The site crawler. It runs in the browser and keeps the queue there; the
// server only fetches small batches (/api/crawl/pages), so a crawl can run for
// many minutes without hitting a serverless time limit.
import { emptyMeasurements, type Measurements } from './samples';
import { parseRobotsTxt, isAllowed, type ParsedRobots } from '../checks/robots';
import { probeBases, type MissingProbe } from './soft404';
import type { CrawledPage, FetchConfig, ResourceCheck, ResourceKind, SitemapAlternate } from './types';
import { identity as alternateIdentity } from './hreflang';
import { normaliseUrl, makeScope, type Scope, type ScopeSettings } from './url';

export type CrawlMode = 'spider' | 'sitemap' | 'list';
export type CrawlSpeed = 'gentle' | 'normal' | 'fast';

export interface CrawlSettings extends ScopeSettings {
  mode: CrawlMode;
  /** For sitemap mode: a sitemap URL; empty = robots.txt and common locations. */
  sitemapUrl: string;
  /** For list mode. */
  urlList: string[];
  maxUrls: number;
  maxDepth: number;
  speed: CrawlSpeed;
  respectRobots: boolean;
  /** Follow links marked nofollow (Google treats nofollow as a hint). */
  followNofollow: boolean;
  /** In spider mode also read the sitemaps, to find pages no link points to. */
  useSitemaps: boolean;
  /** Linked resources to check with a HEAD request. */
  resources: Partial<Record<Exclude<ResourceKind, 'page'>, boolean>>;
  fetch: FetchConfig;
}

export const DEFAULT_SETTINGS: CrawlSettings = {
  mode: 'spider', startUrl: '', sitemapUrl: '', urlList: [],
  maxUrls: 500, maxDepth: 10, speed: 'normal',
  subdomains: 'same-host', params: 'strip-tracking', stripParams: [], include: [], exclude: [],
  respectRobots: true, followNofollow: false, useSitemaps: true,
  resources: { image: true, pdf: true, css: false, js: false, media: false, other: true },
  fetch: { userAgent: 'chrome-mobile', render: 'html' },
};

export const LIMITS = { maxUrls: 2000, maxDepth: 30, maxResources: 3000 };
/** Pages listed per linked file (the total is kept in usedOn). */
export const RESOURCE_PAGES = 200;

export type PageState = 'queued' | 'done' | 'blocked' | 'skipped';

export interface CrawlRecord extends CrawledPage {
  /** Normalised URL the record is stored under. */
  key: string;
  /** Depth at which the crawler found it (0 = start). */
  foundDepth: number;
  foundFrom: string | null;
  /** Robots.txt disallows it; it was not fetched. */
  blockedByRobots?: boolean;
  inSitemap: boolean;
  inList: boolean;
}

export interface CrawlProgress {
  phase: 'starting' | 'crawling' | 'resources' | 'done' | 'stopped' | 'error';
  crawled: number;
  queued: number;
  errors: number;
  resourcesChecked: number;
  resourcesQueued: number;
  current: string[];
  message?: string;
}

export interface CrawlStartInfo {
  start: string;
  robots: { state: string; status?: number; content: string | null; token: string; sitemaps: string[] };
  sitemap: { urls: string[]; files: string[]; truncated: boolean; errors: string[]; alternates?: SitemapAlternate[]; alternatesTruncated?: boolean } | null;
}

/** How a crawl ended: everything reachable, stopped, cut by limits, or with failed fetches. */
export type CrawlState = 'running' | 'complete' | 'interrupted' | 'truncated' | 'partially-failed';
export const CRAWL_STATE_LABEL: Record<CrawlState, string> = {
  running: 'Running',
  complete: 'Complete: every reachable URL was crawled',
  interrupted: 'Interrupted: stopped before the end',
  truncated: 'Truncated: URL or depth limits left URLs out',
  'partially-failed': 'Partially failed: some URLs could not be fetched',
};
export interface CrawlCounts { discovered: number; fetched: number; failed: number; blocked: number; skipped: number; pending: number }
/** Found but not crawled, and why (limits). */
export interface SkippedUrl { url: string; reason: string; from: string | null }
/** robots.txt per host: each subdomain has its own. */
export interface HostRobots { host: string; state: string; status?: number; error?: string }

const MAX_SKIPPED = 20_000;
const MAX_ATTEMPTS = 2;

/** A crawl saved in the browser (IndexedDB), to survive a reload. No credentials. */
export interface CrawlSnapshot {
  version: 1;
  runId?: string;
  savedAt: string;
  settings: CrawlSettings;
  hadCredentials: boolean;
  info: CrawlStartInfo | null;
  progress: CrawlProgress;
  records: CrawlRecord[];
  resources: (ResourceCheck & { kind: ResourceKind; from: string[]; usedOn?: number })[];
  sitemapKeys: string[];
  probes: MissingProbe[];
  probeState: { tested: string[]; skippedByRobots: string[]; error?: string };
  skipped: SkippedUrl[];
  skippedTotal: number;
  robotsHosts: HostRobots[];
  robotsByHost: [string, ParsedRobots | null][];
  resourcesSkipped: number;
  limitHit: boolean;
  queue: string[];
  resourceQueue: string[];
  verifyOnly: string[];
  /** Sampled measurements (Core Web Vitals, rendering, accessibility); absent before 2.0. */
  measurements?: Measurements;
}

/** URLs that cannot exist, asked in up to this many folders. */
export const PROBE_BUDGET = 5;

type Post = (path: string, body: unknown) => Promise<Response>;

const SPEED: Record<CrawlSpeed, { parallel: number; batch: number; pause: number }> = {
  gentle: { parallel: 1, batch: 2, pause: 1500 },
  normal: { parallel: 2, batch: 6, pause: 250 },
  fast: { parallel: 3, batch: 8, pause: 0 },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class CrawlEngine {
  runId = globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36);
  readonly settings: CrawlSettings;
  readonly scope: Scope;
  readonly records = new Map<string, CrawlRecord>();
  readonly resources = new Map<string, ResourceCheck & { kind: ResourceKind; from: string[]; usedOn?: number }>();
  /** Sitemap URLs (normalised), for orphan detection. */
  readonly sitemapKeys = new Set<string>();
  info: CrawlStartInfo | null = null;
  robots: ParsedRobots | null = null;
  progress: CrawlProgress = { phase: 'starting', crawled: 0, queued: 0, errors: 0, resourcesChecked: 0, resourcesQueued: 0, current: [] };

  /** Answers to URLs that cannot exist (soft 404 test), in up to PROBE_BUDGET folders. */
  probes: MissingProbe[] = [];
  /** Sampled checks the user ran from the report. */
  measurements: Measurements = emptyMeasurements();
  /** Folders probed, and those left out because robots.txt disallows them. */
  probeState: { tested: string[]; skippedByRobots: string[]; error?: string } = { tested: [], skippedByRobots: [] };
  private probing: Promise<void> | null = null;
  /** URLs found but left out by the URL or depth limit (at most MAX_SKIPPED listed; skippedTotal counts all). */
  readonly skipped = new Map<string, SkippedUrl>();
  skippedTotal = 0;
  /** robots.txt per host; the start host is read at the start, others before their first URL. */
  readonly robotsByHost = new Map<string, ParsedRobots | null>();
  readonly robotsHosts: HostRobots[] = [];
  /** Linked files not checked because the file limit was reached. */
  resourcesSkipped = 0;
  private attempts = new Map<string, number>();
  /** Files being checked right now: saved back into the queue by snapshot(). */
  private resourcesInFlight = new Set<string>();
  /** Sitemap URLs fetched only to verify them (their links are not followed). */
  readonly verifyOnly = new Set<string>();

  /** Links were dropped because the URL or depth limit was reached. */
  limitHit = false;
  private queue: string[] = [];
  private resourceQueue: string[] = [];
  private stopped = false;
  private post: Post;
  private onProgress: (p: CrawlProgress) => void;
  private onPage?: (r: CrawlRecord) => void;

  constructor(settings: CrawlSettings, opts: { post?: Post; onProgress?: (p: CrawlProgress) => void; onPage?: (r: CrawlRecord) => void } = {}) {
    this.settings = {
      ...settings,
      maxUrls: Math.max(1, Math.min(LIMITS.maxUrls, Math.floor(settings.maxUrls) || 1)),
      maxDepth: Math.max(0, Math.min(LIMITS.maxDepth, Math.floor(settings.maxDepth) || 0)),
    };
    this.scope = makeScope(this.settings);
    this.post = opts.post ?? ((path, body) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    this.onProgress = opts.onProgress ?? (() => {});
    this.onPage = opts.onPage;
  }

  key(url: string) { return normaliseUrl(url, this.settings); }

  stop() { this.stopped = true; }
  get isStopped() { return this.stopped; }

  private emit(patch: Partial<CrawlProgress>) {
    this.progress = { ...this.progress, ...patch, queued: this.queue.length, resourcesQueued: this.resourceQueue.length };
    this.onProgress(this.progress);
  }

  /** POST with retries on 429 (waiting Retry-After) and on network errors. */
  private async call<T>(path: string, body: unknown): Promise<T> {
    let lastError = '';
    for (let attempt = 0; attempt < 5 && !this.stopped; attempt++) {
      let res: Response;
      try {
        res = await this.post(path, body);
      } catch (e) {
        lastError = e instanceof Error ? e.message : 'Network error';
        await sleep(2000 * (attempt + 1));
        continue;
      }
      if (res.status === 429 || res.status === 503 && attempt < 2) {
        const wait = Math.min(60, Number(res.headers.get('Retry-After')) || 20);
        this.emit({ message: `The server asked to slow down; waiting ${wait} s.` });
        await sleep(wait * 1000);
        continue;
      }
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      this.emit({ message: undefined });
      return data as T;
    }
    throw new Error(this.stopped ? 'Stopped' : lastError || 'The server kept refusing requests');
  }

  private register(url: string, depth: number, from: string | null, flags: { sitemap?: boolean; list?: boolean } = {}): void {
    const key = this.key(url);
    if (!key) return;
    const existing = this.records.get(key);
    if (existing) {
      if (flags.sitemap) existing.inSitemap = true;
      if (flags.list) existing.inList = true;
      return;
    }
    if (this.records.size >= this.settings.maxUrls) { this.limitHit = true; this.skip(key, `URL limit (${this.settings.maxUrls}) reached`, from); return; }
    const rec: CrawlRecord = {
      key, url: key, finalUrl: key, status: 0, redirects: [], contentType: '', bytes: 0, ms: 0, isHtml: false,
      noindex: false, nofollowPage: false, canonical: null, title: null, metaDescription: null, h1: [], h2Count: 0,
      lang: null, hreflangCount: 0, wordCount: 0, contentHash: null, minhash: null, blocks: [], links: [], resources: [],
      foundDepth: depth, foundFrom: from, inSitemap: !!flags.sitemap, inList: !!flags.list,
    };
    this.records.set(key, rec);
    if (this.settings.respectRobots && !this.robotsAllow(key)) {
      rec.blockedByRobots = true;
      return;
    }
    this.queue.push(key);
  }

  /** Allowed by the robots.txt of the URL's own host; true while that file is unknown (checked again before fetching). */
  private robotsAllow(url: string): boolean {
    try {
      const u = new URL(url);
      const robots = this.robotsByHost.get(u.host);
      if (!robots) return true;
      return isAllowed(robots, u.pathname + u.search, this.info?.robots.token === '*' ? '*' : this.info?.robots.token);
    } catch {
      return true;
    }
  }

  private skip(url: string, reason: string, from: string | null) {
    if (this.skipped.has(url)) return;
    this.skippedTotal++;
    if (this.skipped.size < MAX_SKIPPED) this.skipped.set(url, { url, reason, from });
  }

  /** Reads robots.txt of hosts not seen yet (subdomains), then drops disallowed URLs from the batch. */
  private async robotsCheck(batch: string[]): Promise<string[]> {
    if (!this.settings.respectRobots || !this.info) return batch;
    const hosts = [...new Set(batch.map((k) => { try { return new URL(k).host; } catch { return ''; } }).filter((h) => h && !this.robotsByHost.has(h) && !this.robotsHosts.some((x) => x.host === h)))];
    for (const host of hosts) {
      this.robotsByHost.set(host, null);
      try {
        const info = await this.call<CrawlStartInfo>('/api/crawl/start', { url: `${new URL(this.info.start).protocol}//${host}/`, config: this.settings.fetch, sitemaps: false });
        this.robotsByHost.set(host, info.robots.content ? parseRobotsTxt(info.robots.content) : null);
        this.robotsHosts.push({ host, state: info.robots.state, status: info.robots.status });
      } catch (e) {
        // Unknown rules: the URLs are fetched, but per-engine verdicts for this host stay inconclusive about robots.txt.
        this.robotsByHost.delete(host);
        this.robotsHosts.push({ host, state: 'unverified', error: e instanceof Error ? e.message : 'failed' });
      }
    }
    return batch.filter((k) => {
      if (this.robotsAllow(k)) return true;
      const rec = this.records.get(k);
      if (rec) rec.blockedByRobots = true;
      return false;
    });
  }

  async run(): Promise<void> {
    this.stopped = false;
    const s = this.settings;
    try {
      if (!this.info) {
        this.emit({ phase: 'starting', message: 'Reading robots.txt' + (s.mode !== 'list' && (s.mode === 'sitemap' || s.useSitemaps) ? ' and sitemaps' : '') });
        this.info = await this.call<CrawlStartInfo>('/api/crawl/start', {
          url: s.startUrl, config: s.fetch,
          sitemaps: s.mode === 'sitemap' || (s.mode === 'spider' && s.useSitemaps),
          sitemapUrl: s.mode === 'sitemap' ? s.sitemapUrl : '',
        });
        if (this.info.robots.content) this.robots = parseRobotsTxt(this.info.robots.content);
        try {
          const startHost = new URL(this.info.start).host;
          this.robotsByHost.set(startHost, this.robots);
          this.robotsHosts.push({ host: startHost, state: this.info.robots.state, status: this.info.robots.status });
        } catch { /* invalid start */ }
        if (this.info.robots.state === 'server-error' && s.respectRobots) {
          throw new Error(`robots.txt answers HTTP ${this.info.robots.status}. Google stops crawling a site while that lasts, so this crawl stops too.`);
        }
        for (const u of this.info.sitemap?.urls ?? []) { const k = this.key(u); if (k) this.sitemapKeys.add(k); }
        // First round of missing-page probes, next to the crawl: the root and sitemap sections.
        this.probing = this.probeMissing(this.info.sitemap?.urls ?? []);

        if (s.mode === 'spider') {
          this.register(this.info.start, 0, null);
        } else if (s.mode === 'sitemap') {
          if (!this.info.sitemap?.urls.length) throw new Error('No URLs were found in the sitemap.');
          for (const u of this.info.sitemap.urls) if (this.scope.isInternal(u)) this.register(u, 0, null, { sitemap: true });
        } else {
          for (const u of s.urlList) this.register(u, 0, null, { list: true });
        }
      }

      this.emit({ phase: 'crawling' });
      await this.drain();
      if (this.stopped) { this.emit({ phase: 'stopped', current: [] }); return; }
      // Sitemap URLs no link led to: fetch them (without following their links) so orphans are verified, not assumed.
      if (s.mode === 'spider' && this.sitemapKeys.size) {
        for (const k of this.sitemapKeys) {
          if (this.records.has(k) || !this.scope.shouldCrawl(k) || /\.(kml|xml|jpe?g|png|webp|gif|pdf)$/i.test(k)) continue;
          this.register(k, s.maxDepth, null, { sitemap: true });
          // Only URLs the limit let in are fetched; the others are listed as skipped.
          if (this.records.has(k)) this.verifyOnly.add(k);
        }
        if (this.queue.length) { this.emit({ message: 'Checking sitemap URLs that no link led to' }); await this.drain(); this.emit({ message: undefined }); }
      }
      if (this.stopped) { this.emit({ phase: 'stopped', current: [] }); return; }

      await this.checkResources();
      // Second round: sections found while crawling, within the same budget.
      await this.probing;
      if (!this.stopped) await this.probeMissing([...this.records.values()].filter((r) => r.ms > 0 && r.isHtml).map((r) => r.key));
      this.emit({ phase: this.stopped ? 'stopped' : 'done', current: [] });
    } catch (e) {
      this.emit({ phase: 'error', current: [], message: e instanceof Error ? e.message : 'Crawl failed' });
    }
  }

  /** Fetches the queue with parallel workers until it is empty or the crawl stops. */
  private async drain(): Promise<void> {
    const s = this.settings;
    const speed = SPEED[s.speed] ?? SPEED.normal;
    const batchSize = s.fetch.render === 'js' ? Math.min(3, speed.batch) : speed.batch;
    const workers = Array.from({ length: speed.parallel }, async () => {
      while (!this.stopped) {
        const batch = this.queue.splice(0, batchSize);
        if (!batch.length) {
          // Another worker may still add links; wait for it before giving up.
          if (this.progress.current.length === 0) return;
          await sleep(200);
          continue;
        }
        this.emit({ current: [...this.progress.current, ...batch] });
        const allowed = await this.robotsCheck(batch);
        try {
          if (allowed.length) {
            const data = await this.call<{ pages: CrawledPage[] }>('/api/crawl/pages', { urls: allowed, config: { ...s.fetch, includeHtml: !!this.onPage && s.fetch.includeHtml } });
            for (const page of data.pages) this.absorb(page);
          }
        } catch (e) {
          if (this.stopped) { this.queue.unshift(...batch); this.emit({ current: this.progress.current.filter((c) => !batch.includes(c)) }); break; }
          for (const k of allowed) {
            const n = (this.attempts.get(k) ?? 0) + 1;
            this.attempts.set(k, n);
            const rec = this.records.get(k);
            // Try a failed batch once more at the end of the queue before giving up on its URLs.
            if (n < MAX_ATTEMPTS) this.queue.push(k);
            else if (rec) { rec.error = e instanceof Error ? e.message : 'Failed'; rec.ms = -1; }
          }
        }
        this.emit({
          current: this.progress.current.filter((c) => !batch.includes(c)),
          crawled: [...this.records.values()].filter((r) => r.ms !== 0 || r.blockedByRobots).length,
          errors: [...this.records.values()].filter((r) => r.error || r.status >= 400).length,
        });
        if (speed.pause) await sleep(speed.pause);
      }
    });
    await Promise.all(workers);
  }

  /** Asks for URLs that cannot exist in folders not tested yet; never fails the crawl. */
  private async probeMissing(urls: string[]): Promise<void> {
    if (!this.info) return;
    const start = new URL(this.info.start);
    const robotsOn = this.settings.respectRobots && !!this.robots;
    const all = probeBases([this.info.start, ...urls], start.origin, { budget: PROBE_BUDGET + 4 });
    const allowed = all.filter((b) => !robotsOn || this.robotsAllow(start.origin + b + 'x'));
    for (const b of all) if (!allowed.includes(b) && !this.probeState.skippedByRobots.includes(b)) this.probeState.skippedByRobots.push(b);
    const room = PROBE_BUDGET - this.probeState.tested.length;
    const bases = allowed.filter((b) => !this.probeState.tested.includes(b)).slice(0, room);
    if (!bases.length) return;
    this.probeState.tested.push(...bases);
    try {
      const data = await this.call<{ probes?: MissingProbe[] }>('/api/crawl/probe', { start: this.info.start, bases, config: { ...this.settings.fetch, includeHtml: false } });
      this.probes.push(...(data.probes ?? []));
    } catch (e) {
      this.probeState.error = e instanceof Error ? e.message : 'The missing-page test failed';
    }
  }

  /** Stores a fetched page and queues what it links to. */
  private absorb(page: CrawledPage) {
    const key = this.key(page.url) ?? page.url;
    const rec = this.records.get(key);
    if (!rec) return;
    const finalKey = this.key(page.finalUrl);
    const redirected = page.redirects.length > 0 && finalKey && finalKey !== key;
    if (redirected) {
      // The requested URL is a redirect; the content belongs to the target.
      Object.assign(rec, { finalUrl: finalKey, status: page.redirects[0].status, redirects: page.redirects, ms: page.ms || 1, contentType: '', error: undefined });
      if (!this.records.has(finalKey) && this.scope.isInternal(finalKey)) {
        const target: CrawlRecord = { ...page, key: finalKey, url: finalKey, redirects: [], foundDepth: rec.foundDepth, foundFrom: key, inSitemap: this.sitemapKeys.has(finalKey), inList: false };
        if (!target.ms) target.ms = 1;
        this.records.set(finalKey, target);
        this.onPage?.(target);
        this.follow(target);
      }
      return;
    }
    Object.assign(rec, page, { key, url: key, finalUrl: key, ms: page.ms || 1, inSitemap: rec.inSitemap || this.sitemapKeys.has(key) });
    this.onPage?.(rec);
    delete rec.html;
    this.follow(rec);
  }

  private follow(rec: CrawlRecord) {
    const s = this.settings;
    delete rec.html;
    for (const r of rec.resources) {
      if (r.kind === 'page' || !s.resources[r.kind as Exclude<ResourceKind, 'page'>]) continue;
      const existing = this.resources.get(r.url);
      if (existing) { if (!existing.from.includes(rec.key)) { existing.usedOn = (existing.usedOn ?? existing.from.length) + 1; if (existing.from.length < RESOURCE_PAGES) existing.from.push(rec.key); } continue; }
      if (this.resources.size >= LIMITS.maxResources) { this.resourcesSkipped++; continue; }
      this.resources.set(r.url, { url: r.url, status: 0, finalUrl: r.url, redirects: 0, contentType: '', bytes: null, kind: r.kind, from: [rec.key] });
      this.resourceQueue.push(r.url);
    }
    if (s.mode !== 'spider' || this.verifyOnly.has(rec.key)) return;
    const targets = rec.links.filter((l) => (l.follow || s.followNofollow)).map((l) => l.url);
    if (rec.canonical) targets.push(rec.canonical);
    for (const a of rec.hreflangs ?? []) {
      if (!a.inBody && alternateIdentity(a.href)) targets.push(a.href);
    }
    if (rec.foundDepth >= s.maxDepth) {
      // Pages beyond the depth limit were left out, so the crawl cannot confirm orphans.
      for (const u of targets) {
        const k = this.scope.shouldCrawl(u) ? this.key(u) : null;
        if (k && !this.records.has(k) && !/\.(jpe?g|png|gif|webp|avif|svg|ico|pdf|zip|docx?|xlsx?|pptx?|mp4|mp3|css|js)$/i.test(new URL(k).pathname)) { this.limitHit = true; this.skip(k, `Depth limit (${s.maxDepth}) reached`, rec.key); }
      }
      return;
    }
    const depth = rec.foundDepth + 1;
    for (const url of targets) {
      if (!this.scope.shouldCrawl(url)) continue;
      const k = this.key(url);
      if (!k || this.records.has(k)) continue;
      // Documents and images are resources, not pages.
      if (/\.(jpe?g|png|gif|webp|avif|svg|ico|pdf|zip|docx?|xlsx?|pptx?|mp4|mp3|css|js)$/i.test(new URL(k).pathname)) continue;
      this.register(k, depth, rec.key);
    }
  }

  private async checkResources() {
    if (!this.resourceQueue.length) return;
    this.emit({ phase: 'resources' });
    const speed = SPEED[this.settings.speed] ?? SPEED.normal;
    const workers = Array.from({ length: speed.parallel }, async () => {
      while (!this.stopped && this.resourceQueue.length) {
        const batch = this.resourceQueue.splice(0, 25);
        for (const u of batch) this.resourcesInFlight.add(u);
        try {
          const data = await this.call<{ resources: ResourceCheck[] }>('/api/crawl/pages', { resources: batch, config: this.settings.fetch });
          for (const c of data.resources) {
            const r = this.resources.get(c.url);
            if (r) Object.assign(r, c);
          }
        } catch (e) {
          for (const u of batch) { const r = this.resources.get(u); if (r) r.error = e instanceof Error ? e.message : 'Failed'; }
        } finally {
          for (const u of batch) this.resourcesInFlight.delete(u);
        }
        this.emit({ resourcesChecked: this.resources.size - this.resourceQueue.length });
        if (speed.pause) await sleep(speed.pause);
      }
    });
    await Promise.all(workers);
  }

  /** URLs whose fetch failed or that answered with a temporary error, which a retry may fix. */
  failedKeys(): string[] {
    return [...this.records.values()].filter((r) => r.ms === -1 || (r.ms !== 0 && !r.status) || [429, 500, 502, 503, 504].includes(r.status) || (r.status >= 200 && r.status < 300 && !!r.error)).map((r) => r.key);
  }

  get counts(): CrawlCounts {
    const recs = [...this.records.values()];
    const failed = new Set(this.failedKeys());
    const blocked = recs.filter((r) => r.blockedByRobots).length;
    return {
      discovered: this.records.size + this.skippedTotal,
      fetched: recs.filter((r) => r.ms > 0 && !failed.has(r.key)).length,
      failed: failed.size,
      blocked,
      skipped: this.skippedTotal,
      pending: this.queue.length + this.progress.current.length,
    };
  }

  get state(): CrawlState {
    const p = this.progress.phase;
    if (p === 'starting' || p === 'crawling' || p === 'resources') return 'running';
    if (p === 'stopped' || p === 'error' || this.queue.length) return 'interrupted';
    if (this.limitHit || this.skippedTotal) return 'truncated';
    if (this.failedKeys().length) return 'partially-failed';
    return 'complete';
  }

  /** Every reachable URL was crawled and read: no limit hit, nothing pending, nothing failed. */
  get complete() { return this.state === 'complete'; }

  /** Queues failed URLs again and continues the crawl. */
  retryFailed(): Promise<void> {
    const keys = this.failedKeys();
    for (const k of keys) {
      const rec = this.records.get(k);
      if (!rec) continue;
      Object.assign(rec, { status: 0, ms: 0, error: undefined, redirects: [], finalUrl: k });
      this.attempts.delete(k);
      this.queue.push(k);
    }
    return this.run();
  }

  /** Continue after stop(). */
  resume() { return this.run(); }

  /**
   * Credentials entered again for a restored crawl (snapshots never hold them).
   * headersFor() still sends them only to their own host, over HTTPS.
   */
  setCredentials(fetch: Pick<CrawlSettings['fetch'], 'auth' | 'authorised'>) {
    this.settings.fetch = { ...this.settings.fetch, auth: fetch.authorised ? fetch.auth : undefined, authorised: !!fetch.authorised && !!fetch.auth };
  }

  /**
   * Everything needed to show the report again and continue, as plain data.
   * Credentials are never included: a restored crawl of a protected site
   * needs them entered again before it can continue.
   */
  snapshot(): CrawlSnapshot {
    const { fetch: f, ...rest } = this.settings;
    return {
      version: 1,
      runId: this.runId,
      savedAt: new Date().toISOString(),
      settings: { ...rest, fetch: { ...f, auth: undefined } },
      hadCredentials: !!f.auth,
      info: this.info,
      progress: { ...this.progress, current: [] },
      records: [...this.records.values()].map((r) => { const { html: _h, ...x } = r; return x; }),
      resources: [...this.resources.values()],
      sitemapKeys: [...this.sitemapKeys],
      probes: this.probes,
      probeState: this.probeState,
      skipped: [...this.skipped.values()],
      skippedTotal: this.skippedTotal,
      robotsHosts: this.robotsHosts,
      robotsByHost: [...this.robotsByHost.entries()],
      resourcesSkipped: this.resourcesSkipped,
      limitHit: this.limitHit,
      // URLs in flight when the snapshot was taken go back to the queue.
      queue: [...this.progress.current, ...this.queue],
      resourceQueue: [...this.resourcesInFlight, ...this.resourceQueue],
      verifyOnly: [...this.verifyOnly],
      measurements: this.measurements,
    };
  }

  static restore(snap: CrawlSnapshot, opts: { post?: Post; onProgress?: (p: CrawlProgress) => void; onPage?: (r: CrawlRecord) => void } = {}): CrawlEngine {
    const e = new CrawlEngine(snap.settings, opts);
    e.info = snap.info;
    e.robots = snap.info?.robots.content ? parseRobotsTxt(snap.info.robots.content) : null;
    for (const r of snap.records) e.records.set(r.key, r);
    for (const r of snap.resources) e.resources.set(r.url, r);
    e.runId = snap.runId ?? snap.savedAt;
    for (const k of snap.sitemapKeys) e.sitemapKeys.add(k);
    e.probes = snap.probes;
    e.probeState = snap.probeState;
    for (const x of snap.skipped) e.skipped.set(x.url, x);
    e.skippedTotal = snap.skippedTotal;
    e.robotsHosts.push(...snap.robotsHosts);
    for (const [h, r] of snap.robotsByHost) e.robotsByHost.set(h, r);
    e.resourcesSkipped = snap.resourcesSkipped;
    e.limitHit = snap.limitHit;
    e.queue = snap.queue;
    e.resourceQueue = snap.resourceQueue;
    for (const k of snap.verifyOnly) e.verifyOnly.add(k);
    if (snap.measurements) e.measurements = snap.measurements;
    const running = ['starting', 'crawling', 'resources'].includes(snap.progress.phase);
    e.progress = { ...snap.progress, phase: running ? 'stopped' : snap.progress.phase, current: [], queued: e.queue.length };
    if (running) e.stopped = true;
    return e;
  }
}
