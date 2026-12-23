// lib/crawl/engine.ts
// The site crawler. It runs in the browser and keeps the queue there; the
// server only fetches small batches (/api/crawl/pages), so a crawl can run for
// many minutes without hitting a serverless time limit.
import { parseRobotsTxt, isAllowed, type ParsedRobots } from '../checks/robots';
import type { CrawledPage, FetchConfig, ResourceCheck, ResourceKind } from './types';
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
  sitemap: { urls: string[]; files: string[]; truncated: boolean; errors: string[] } | null;
  /** The answer to a made-up URL on the site (soft 404 check); null when it could not be checked. */
  probe?: { url: string; status: number; finalUrl: string; redirects: number; title: string | null; wordCount: number; contentHash: string | null; minhash: number[] | null; error?: string } | null;
}

type Post = (path: string, body: unknown) => Promise<Response>;

const SPEED: Record<CrawlSpeed, { parallel: number; batch: number; pause: number }> = {
  gentle: { parallel: 1, batch: 2, pause: 1500 },
  normal: { parallel: 2, batch: 6, pause: 250 },
  fast: { parallel: 3, batch: 8, pause: 0 },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class CrawlEngine {
  readonly settings: CrawlSettings;
  readonly scope: Scope;
  readonly records = new Map<string, CrawlRecord>();
  readonly resources = new Map<string, ResourceCheck & { kind: ResourceKind; from: string[] }>();
  /** Sitemap URLs (normalised), for orphan detection. */
  readonly sitemapKeys = new Set<string>();
  info: CrawlStartInfo | null = null;
  robots: ParsedRobots | null = null;
  progress: CrawlProgress = { phase: 'starting', crawled: 0, queued: 0, errors: 0, resourcesChecked: 0, resourcesQueued: 0, current: [] };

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
    if (this.records.size >= this.settings.maxUrls) { this.limitHit = true; return; }
    const rec: CrawlRecord = {
      key, url: key, finalUrl: key, status: 0, redirects: [], contentType: '', bytes: 0, ms: 0, isHtml: false,
      noindex: false, nofollowPage: false, canonical: null, title: null, metaDescription: null, h1: [], h2Count: 0,
      lang: null, hreflangCount: 0, wordCount: 0, contentHash: null, minhash: null, blocks: [], links: [], resources: [],
      foundDepth: depth, foundFrom: from, inSitemap: !!flags.sitemap, inList: !!flags.list,
    };
    this.records.set(key, rec);
    if (this.settings.respectRobots && this.robots && !this.robotsAllow(key)) {
      rec.blockedByRobots = true;
      return;
    }
    this.queue.push(key);
  }

  private robotsAllow(url: string): boolean {
    if (!this.robots) return true;
    try {
      const u = new URL(url);
      // Rules apply to the start host; other subdomains are not checked here.
      if (u.host !== new URL(this.info?.start || this.settings.startUrl).host) return true;
      return isAllowed(this.robots, u.pathname + u.search, this.info?.robots.token === '*' ? '*' : this.info?.robots.token);
    } catch {
      return true;
    }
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
        if (this.info.robots.state === 'server-error' && s.respectRobots) {
          throw new Error(`robots.txt answers HTTP ${this.info.robots.status}. Google stops crawling a site while that lasts, so this crawl stops too.`);
        }
        for (const u of this.info.sitemap?.urls ?? []) { const k = this.key(u); if (k) this.sitemapKeys.add(k); }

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
          try {
            const data = await this.call<{ pages: CrawledPage[] }>('/api/crawl/pages', { urls: batch, config: { ...s.fetch, includeHtml: !!this.onPage && s.fetch.includeHtml } });
            for (const page of data.pages) this.absorb(page);
          } catch (e) {
            if (this.stopped) { this.queue.unshift(...batch); break; }
            for (const k of batch) {
              const rec = this.records.get(k);
              if (rec) { rec.error = e instanceof Error ? e.message : 'Failed'; rec.ms = -1; }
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
      if (this.stopped) { this.emit({ phase: 'stopped', current: [] }); return; }

      await this.checkResources();
      this.emit({ phase: this.stopped ? 'stopped' : 'done', current: [] });
    } catch (e) {
      this.emit({ phase: 'error', current: [], message: e instanceof Error ? e.message : 'Crawl failed' });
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
      if (existing) { if (existing.from.length < 20 && !existing.from.includes(rec.key)) existing.from.push(rec.key); continue; }
      if (this.resources.size >= LIMITS.maxResources) continue;
      this.resources.set(r.url, { url: r.url, status: 0, finalUrl: r.url, redirects: 0, contentType: '', bytes: null, kind: r.kind, from: [rec.key] });
      this.resourceQueue.push(r.url);
    }
    if (s.mode !== 'spider') return;
    const targets = rec.links.filter((l) => (l.follow || s.followNofollow)).map((l) => l.url);
    if (rec.canonical) targets.push(rec.canonical);
    if (rec.foundDepth >= s.maxDepth) {
      // Pages beyond the depth limit were left out, so the crawl cannot confirm orphans.
      if (targets.some((u) => { const k = this.scope.shouldCrawl(u) ? this.key(u) : null; return !!k && !this.records.has(k); })) this.limitHit = true;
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
        try {
          const data = await this.call<{ resources: ResourceCheck[] }>('/api/crawl/pages', { resources: batch, config: this.settings.fetch });
          for (const c of data.resources) {
            const r = this.resources.get(c.url);
            if (r) Object.assign(r, c);
          }
        } catch (e) {
          for (const u of batch) { const r = this.resources.get(u); if (r) r.error = e instanceof Error ? e.message : 'Failed'; }
        }
        this.emit({ resourcesChecked: this.resources.size - this.resourceQueue.length });
        if (speed.pause) await sleep(speed.pause);
      }
    });
    await Promise.all(workers);
  }

  /** Every reachable URL was crawled: no limit hit, nothing left in the queue. */
  get complete() { return this.progress.phase === 'done' && !this.limitHit && this.queue.length === 0; }

  /** Continue after stop(). */
  resume() { return this.run(); }
}
