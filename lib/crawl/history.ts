import type { CrawlRecord, CrawlSettings, CrawlState } from './engine';
import type { UrlRow } from './analyze';
import type { Finding } from './findings';
import { APP_VERSION } from '../audit/version';
import type { SiteScore, SiteCategory, CheckStatus } from './scoringTypes';
import { issueSnapshots, checkStatuses, scoreChange } from './scoring';
import { compareIssues, type CrawlIssues, type IssueSnapshot } from './issueStates';

export interface HistoricUrl {
  url: string;
  status: number;
  observed: boolean;
  indexable: boolean | null;
  canonical: string | null;
  title: string | null;
  description: string | null;
  h1: string;
  hash: string | null;
  inlinks: number;
  hreflang: string | null;
  soft404: string | null;
  /** Why the URL was not observed (absent in crawls saved before 2.0). */
  why?: 'blocked' | 'failed' | 'not-fetched';
}
/** Site health summary saved with a crawl (absent in crawls saved before 2.0). */
export interface HistoricScore {
  overall: number | null;
  scoringVersion: string;
  weightsVersion: string;
  provisional: boolean;
  coverage: number;
  categories: Partial<Record<SiteCategory, number | null>>;
}
export interface HistoricCrawl {
  version: 1; appVersion: string; id: string; date: string; scope: string; host: string; state: CrawlState;
  urls: HistoricUrl[]; findings: Record<string, number>;
  score?: HistoricScore;
  issues?: Record<string, IssueSnapshot>;
  checks?: Record<string, CheckStatus>;
}
export const HISTORY_LIMIT = 20;
export function crawlScope(settings: CrawlSettings, start: string): string {
  // Settings affecting discovery and evidence, not secrets or execution speed.
  const { fetch: f } = settings;
  return JSON.stringify([start, settings.mode, settings.sitemapUrl, [...settings.urlList].sort(), settings.maxUrls,
    settings.maxDepth, settings.subdomains, settings.params, [...settings.stripParams].sort(),
    [...settings.include].sort(), [...settings.exclude].sort(), settings.respectRobots, settings.followNofollow,
    settings.useSitemaps, f.userAgent, f.customUserAgent ?? '', f.render, Object.entries(settings.resources).sort()]);
}
export function makeHistoricCrawl(id: string, settings: CrawlSettings, start: string, state: CrawlState,
  rows: UrlRow[], records: Map<string, CrawlRecord>, findings: Finding[], score?: SiteScore | null): HistoricCrawl {
  return { version: 1, appVersion: APP_VERSION, id, date: new Date().toISOString(), scope: crawlScope(settings, start), host: new URL(start).host, state,
    urls: rows.map(r => {
      const rec = records.get(r.url);
      const observed = !!rec?.ms && !rec.error && !rec.blockedByRobots && !rec.renderIncomplete && !!rec.status;
      const html = observed && rec?.isHtml && rec.status >= 200 && rec.status < 300 && !rec.redirects.length;
      return { url: r.url, status: r.status, observed, indexable: observed ? r.indexable : null, canonical: html ? rec!.canonical : null,
        title: html ? rec!.title : null, description: html ? rec!.metaDescription : null, h1: html ? rec!.h1.join(' | ') : '',
        hash: html ? rec!.contentHash : null, inlinks: r.uniqueInlinks,
        hreflang: observed && rec?.hreflangs && !rec.hreflangsTruncated ? JSON.stringify(rec.hreflangs.map(a => [a.lang.toLowerCase(), a.href, a.source]).sort()) : null,
        soft404: observed ? r.soft404 ?? null : null,
        ...(observed ? {} : { why: rec?.blockedByRobots ? 'blocked' as const : rec?.ms ? 'failed' as const : 'not-fetched' as const }) };
    }),
    ...(score ? {
      score: { overall: score.overallScore, scoringVersion: score.scoringVersion, weightsVersion: score.weightsVersion, provisional: score.provisional, coverage: score.verificationCoverage.score,
        categories: Object.fromEntries(score.categoryScores.map((c) => [c.category, c.score])) },
      issues: issueSnapshots(findings),
      checks: checkStatuses(score),
    } : {}),
    findings: Object.fromEntries(findings.filter(f => f.severity !== 'advice' && f.group !== 'duplicates').map(f => [f.id, f.count])) };
}
export interface CrawlChange { url: string; change: string; before: string; after: string }
export function compareCrawls(before: HistoricCrawl, after: HistoricCrawl) {
  const comparable = before.scope === after.scope && before.appVersion === after.appVersion && before.state === 'complete' && after.state === 'complete';
  const older = new Map(before.urls.map(r => [r.url, r])), newer = new Map(after.urls.map(r => [r.url, r]));
  const changes: CrawlChange[] = [];
  const text = (v: unknown) => v === null || v === undefined ? '(unknown / absent)' : String(v);
  for (const [url, next] of newer) {
    const prev = older.get(url);
    if (!prev) { changes.push({ url, change: comparable ? 'Newly discovered' : 'Observed only in current crawl', before: '', after: String(next.status) }); continue; }
    if (!prev.observed || !next.observed) { if (prev.observed !== next.observed) changes.push({ url, change: 'Observation coverage changed', before: String(prev.observed), after: String(next.observed) }); continue; }
    for (const key of ['status', 'indexable', 'canonical', 'title', 'description', 'h1', 'hash', 'soft404', 'hreflang', 'inlinks'] as const) {
      if ((key === 'inlinks' && !comparable) || (key === 'hreflang' && (prev.hreflang === null || next.hreflang === null))) continue;
      if (prev[key] !== next[key]) changes.push({ url, change: key === 'hash' ? 'Main content changed' : key, before: text(prev[key]), after: text(next[key]) });
    }
  }
  for (const [url, prev] of older) if (!newer.has(url)) changes.push({ url, change: comparable ? 'No longer discovered (not proof of deletion)' : 'Not observed in current crawl', before: String(prev.status), after: '' });
  const issueChanges = [...new Set([...Object.keys(before.findings), ...Object.keys(after.findings)])].flatMap(id => {
    const old = before.findings[id] ?? 0, now = after.findings[id] ?? 0;
    return old === now ? [] : [{ id, before: old, after: now, delta: now - old }];
  });
  return { comparable, changes, issueChanges };
}

/** The issue view of a saved crawl (null for crawls saved before issue tracking). */
export function crawlIssues(c: HistoricCrawl): CrawlIssues | null {
  if (!c.issues || !c.checks) return null;
  return { id: c.id, complete: c.state === 'complete', issues: c.issues, checks: c.checks, urls: c.urls.map((u) => ({ url: u.url, observed: u.observed, ...(u.why ? { why: u.why } : {}) })) };
}

/** The latest earlier crawl comparable with `current`: same host and scope, both complete. */
export function previousComparable(history: HistoricCrawl[], current: Pick<HistoricCrawl, 'id' | 'host' | 'scope' | 'date'>): HistoricCrawl | null {
  return history.filter((h) => h.id !== current.id && h.host === current.host && h.scope === current.scope && h.state === 'complete' && h.date < current.date)
    .sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
}

/** Score and issue changes between two saved crawls. */
export function compareHealth(before: HistoricCrawl, after: HistoricCrawl, history: HistoricCrawl[] = []) {
  const s = before.score && after.score ? scoreChange({ overallScore: before.score.overall, scoringVersion: before.score.scoringVersion, weightsVersion: before.score.weightsVersion }, { overallScore: after.score.overall, scoringVersion: after.score.scoringVersion, weightsVersion: after.score.weightsVersion }) : null;
  const b = crawlIssues(before), a = crawlIssues(after);
  const earlier = history.filter((h) => h.host === after.host && h.date < before.date).map(crawlIssues).filter((x): x is CrawlIssues => !!x);
  return { score: s, issues: a && b ? compareIssues(b, a, { history: earlier }) : null };
}

/** Checks the shape and size of a crawl sent for saving; returns a problem or null. */
export function validateHistoricCrawl(v: unknown): string | null {
  if (!v || typeof v !== 'object') return 'Crawl data is missing';
  const h = v as Partial<HistoricCrawl>;
  if (h.version !== 1) return 'Unknown crawl format';
  if (typeof h.scope !== 'string' || h.scope.length > 20_000) return 'Invalid crawl scope';
  if (typeof h.host !== 'string' || !/^[a-z0-9.-]{1,253}(:\d+)?$/i.test(h.host)) return 'Invalid host';
  if (!['complete', 'interrupted', 'truncated', 'partially-failed'].includes(String(h.state))) return 'Only finished crawls can be saved';
  if (typeof h.date !== 'string' || Number.isNaN(Date.parse(h.date))) return 'Invalid date';
  if (!Array.isArray(h.urls) || h.urls.length > 50_000) return 'Invalid URL list';
  for (const u of h.urls) {
    if (!u || typeof u.url !== 'string' || u.url.length > 4096 || !/^https?:\/\//i.test(u.url) || typeof u.observed !== 'boolean' || typeof u.status !== 'number') return 'Invalid URL entry';
    for (const k of ['title', 'description', 'canonical', 'hash', 'soft404', 'hreflang'] as const) if (u[k] !== null && u[k] !== undefined && (typeof u[k] !== 'string' || (u[k] as string).length > 20_000)) return `Invalid ${k}`;
    if (u.hreflang) { try { JSON.parse(u.hreflang); } catch { return 'Invalid hreflang'; } }
  }
  if (h.issues !== undefined) {
    if (typeof h.issues !== 'object' || h.issues === null) return 'Invalid issues';
    for (const [id, s] of Object.entries(h.issues)) {
      if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(id) || !s || !['critical', 'high', 'medium', 'low', 'advice'].includes(s.severity) || !Array.isArray(s.urls) || s.urls.length > 50_000 || s.urls.some((u) => typeof u !== 'string' || u.length > 4096)) return `Invalid issue ${id.slice(0, 40)}`;
    }
  }
  return null;
}
