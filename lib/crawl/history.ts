import type { ContentReport, PageKind } from './content';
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
  /** Linking and content data (since 2.0; absent in older crawls). */
  depth?: number | null;
  linkScore?: number;
  words?: number;
  inSitemap?: boolean;
  page?: HistoricPage;
  /** Redirect hops (URL and status each, at most 10) and where they end; since 2.2. */
  redirects?: { url: string; status: number }[];
  finalUrl?: string;
  /** The redirects loop or exceed the hop limit. */
  loop?: boolean;
}
/** Content facts of an HTML page kept with the crawl, for joins with search and backlink data. */
export interface HistoricPage {
  kind: PageKind; lang: string; intent: string | null; topic: number | null; terms: string[];
  contentInlinks: number; published: string | null; modified: string | null;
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
  insights?: HistoricInsights;
}
/** Site-wide content, trust and AI-readiness results of a crawl, kept small. */
export interface HistoricSignal { id: string; label: string; status: 'ok' | 'partial' | 'missing' | 'info' | 'untested'; observed: number | null; eligible: number | null }
export interface HistoricInsights {
  profile: string;
  trust: HistoricSignal[];
  readiness: { established: HistoricSignal[]; content: HistoricSignal[]; experimental: HistoricSignal[] };
  content: { pages: number; thin: number; boilerplate: number; stale: number; dated: number; clusters: number; opportunities: number; buried: number };
  /** Core Web Vitals of the sampled pages (PageSpeed Insights; field data from CrUX where Google has it). */
  cwv?: { sampled: number; good: number; needsImprovement: number; poor: number; noField: number; originOnly: number; labMedian: number | null; measuredAt: string | null };
}
export function cwvOf(m: { cwv: { state: string; fetchedAt: string; field: { scope: string; overall: string | null } | null; lab: { score: number } | null }[] } | null | undefined): HistoricInsights['cwv'] {
  const ok = (m?.cwv ?? []).filter((c) => c.state === 'ok');
  if (!ok.length) return undefined;
  const labs = ok.map((c) => c.lab?.score).filter((x): x is number => typeof x === 'number').sort((a, b) => a - b);
  return {
    sampled: ok.length, good: ok.filter((c) => c.field?.overall === 'good').length, needsImprovement: ok.filter((c) => c.field?.overall === 'needs-improvement').length, poor: ok.filter((c) => c.field?.overall === 'poor').length,
    noField: ok.filter((c) => !c.field?.overall).length, originOnly: ok.filter((c) => c.field?.scope === 'origin').length, labMedian: labs.length ? labs[Math.floor(labs.length / 2)] : null,
    measuredAt: ok.map((c) => c.fetchedAt).sort().pop() ?? null,
  };
}
export function insightsOf(c: { content: ContentReport; linking: { opportunities: unknown[]; buried: unknown[] }; trust: { profile: string; signals: HistoricSignal[] }; readiness: { established: HistoricSignal[]; content: HistoricSignal[]; experimental: HistoricSignal[] }; cwv?: HistoricInsights['cwv'] } | null | undefined): HistoricInsights | undefined {
  if (!c) return undefined;
  const sig = (r: HistoricSignal): HistoricSignal => ({ id: r.id, label: r.label, status: r.status, observed: r.observed, eligible: r.eligible });
  return {
    profile: c.trust.profile, trust: c.trust.signals.map(sig),
    readiness: { established: c.readiness.established.map(sig), content: c.readiness.content.map(sig), experimental: c.readiness.experimental.map(sig) },
    content: { pages: c.content.pages.length, thin: c.content.thin.length, boilerplate: c.content.boilerplate.length, stale: c.content.freshness.stale.length, dated: c.content.freshness.dated, clusters: c.content.clusters.length, opportunities: c.linking.opportunities.length, buried: c.linking.buried.length },
    ...(c.cwv ? { cwv: c.cwv } : {}),
  };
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
const isLoopError = (e?: string) => !!e && /redirect loop|too many redirects/i.test(e);

export function makeHistoricCrawl(id: string, settings: CrawlSettings, start: string, state: CrawlState,
  rows: UrlRow[], records: Map<string, CrawlRecord>, findings: Finding[], score?: SiteScore | null, content?: ContentReport | null, insights?: HistoricInsights): HistoricCrawl {
  const pageOf = new Map((content?.pages ?? []).map((p) => [p.url, p]));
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
        depth: r.depth, linkScore: r.linkScore, words: html ? rec!.wordCount : 0, inSitemap: r.inSitemap,
        ...(html && pageOf.has(r.url) ? { page: ((p) => ({ kind: p.kind, lang: p.lang, intent: p.intent, topic: p.topic, terms: p.terms.slice(0, 5), contentInlinks: r.contentInlinks, published: p.published, modified: p.modified }))(pageOf.get(r.url)!) } : {}),
        ...(rec?.redirects.length || isLoopError(rec?.error) ? { redirects: rec!.redirects.slice(0, 10).map((h) => ({ url: h.url, status: h.status })), finalUrl: rec!.finalUrl, ...(isLoopError(rec!.error) ? { loop: true } : {}) } : {}),
        ...(observed ? {} : { why: rec?.blockedByRobots ? 'blocked' as const : rec?.ms ? 'failed' as const : 'not-fetched' as const }) };
    }),
    ...(score ? {
      score: { overall: score.overallScore, scoringVersion: score.scoringVersion, weightsVersion: score.weightsVersion, provisional: score.provisional, coverage: score.verificationCoverage.score,
        categories: Object.fromEntries(score.categoryScores.map((c) => [c.category, c.score])) },
      issues: issueSnapshots(findings),
      checks: checkStatuses(score),
    } : {}),
    ...(insights ? { insights } : {}),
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
    for (const k of ['linkScore', 'words'] as const) if (u[k] !== undefined && (typeof u[k] !== 'number' || !Number.isFinite(u[k]))) return `Invalid ${k}`;
    if (u.depth !== undefined && u.depth !== null && !Number.isInteger(u.depth)) return 'Invalid depth';
    if (u.page !== undefined) {
      const p = u.page as Partial<HistoricPage>;
      if (!p || typeof p !== 'object' || typeof p.kind !== 'string' || p.kind.length > 20 || typeof p.lang !== 'string' || p.lang.length > 20 || !Array.isArray(p.terms) || p.terms.length > 10 || p.terms.some((t) => typeof t !== 'string' || t.length > 60)
        || typeof p.contentInlinks !== 'number' || ![p.published, p.modified, p.intent].every((x) => x === null || (typeof x === 'string' && x.length <= 40)) || !(p.topic === null || Number.isInteger(p.topic))) return 'Invalid page data';
      if (JSON.stringify(p).length > 2000) return 'Invalid page data';
    }
  }
  if (h.insights !== undefined) {
    const i = h.insights as Partial<HistoricInsights>;
    const okSig = (x: unknown) => { const r = x as Partial<HistoricSignal>; return !!r && typeof r.id === 'string' && r.id.length <= 60 && typeof r.label === 'string' && r.label.length <= 200 && ['ok', 'partial', 'missing', 'info', 'untested'].includes(String(r.status)) && [r.observed, r.eligible].every((n) => n === null || (typeof n === 'number' && Number.isFinite(n))); };
    const okList = (l: unknown) => Array.isArray(l) && l.length <= 40 && l.every(okSig);
    if (!i || typeof i !== 'object' || typeof i.profile !== 'string' || i.profile.length > 20 || !okList(i.trust) || !i.readiness || !okList(i.readiness.established) || !okList(i.readiness.content) || !okList(i.readiness.experimental)
      || !i.content || typeof i.content !== 'object' || Object.values(i.content).some((n) => typeof n !== 'number' || !Number.isFinite(n)) || JSON.stringify(i).length > 20_000) return 'Invalid insights';
    if (i.cwv !== undefined && (!i.cwv || typeof i.cwv !== 'object' || Object.entries(i.cwv).some(([k, n]) => k === 'measuredAt' ? !(n === null || (typeof n === 'string' && !Number.isNaN(Date.parse(n)))) : !(n === null || (typeof n === 'number' && Number.isFinite(n)))))) return 'Invalid insights';
  }
  if (h.issues !== undefined) {
    if (typeof h.issues !== 'object' || h.issues === null) return 'Invalid issues';
    for (const [id, s] of Object.entries(h.issues)) {
      if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(id) || !s || !['critical', 'high', 'medium', 'low', 'advice'].includes(s.severity) || !Array.isArray(s.urls) || s.urls.length > 50_000 || s.urls.some((u) => typeof u !== 'string' || u.length > 4096)) return `Invalid issue ${id.slice(0, 40)}`;
    }
  }
  return null;
}
