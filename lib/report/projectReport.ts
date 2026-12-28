// lib/report/projectReport.ts
// The project report: one model, built only from data saved in the project
// (crawls, imports, snapshots, observations), rendered as an executive or a
// technical report. No request to any provider is made while building it, so
// downloading a report never costs anything or changes stored data.
import type { Sql } from '../db/client';
import { getProject } from '../db/projects';
import { listCrawls, getHistoricCrawl, getCrawlScore, acceptedIssues, type CrawlRunSummary } from '../db/crawls';
import type { HistoricCrawl, HistoricInsights } from '../crawl/history';
import type { SiteScore, Severity } from '../crawl/scoringTypes';
import { CHECK_BY_ID } from '../crawl/issueRegistry';
import { CATEGORY_LABEL } from '../crawl/scoringRules';
import { issueTable, comparableBefore, SEVERITY_ORDER, type IssueTable } from './issues';
import { performanceSummary, analyticsSummary, type PerformanceSummary, type AnalyticsSummary } from '../integrations/service';
import { backlinkReport, listKeywords, competitorView, type TrackedKeyword } from '../integrations/offpage';
import { rankingSignals, type Signal } from '../integrations/rankingSignals';
import { aiVisibility, type VisibilityView } from '../integrations/aiVisibility';
import { listLogUploads } from '../logs/store';
import { APP_VERSION } from '../audit/version';
import { redirectPaths, canonicalFlows, flowUrlsFromHistoric, historicUrlKey, type RedirectGroup, type CanonicalFlow } from '../crawl/flows';

export type ReportMode = 'executive' | 'technical';

export interface PerfBlock { source: string; label: string; property: string | null; from: string | null; to: string | null; importedAt: string | null; /** false for CSV imports: totals of the exported range from page or query rows. */ daily: boolean; clicks: number; impressions: number; ctr: number | null; position: number | null; previous: { clicks: number; impressions: number } | null; topQueries: PerformanceSummary['queries']; topPages: PerformanceSummary['pages'] }
export interface AnalyticsBlock { property: string | null; from: string | null; to: string | null; importedAt: string | null; sessions: number; engaged: number; keyEvents: number; revenue: number; channels: AnalyticsSummary['channels']; topPages: AnalyticsSummary['pages'] }

export interface ProjectReport {
  mode: ReportMode; generatedAt: string; appVersion: string;
  project: { id: string; name: string; domain: string; startUrl: string; profile: string };
  crawl: { id: string; date: string; state: string; urls: number; observed: number; scope: string; crawlerVersion: string; previous: { id: string; date: string } | null } | null;
  score: { overall: number | null; provisional: boolean; provisionalReasons: string[]; scoringVersion: string; weightsVersion: string; coverage: SiteScore['verificationCoverage'] | null; categories: { category: string; label: string; score: number | null; status: string; coverage: number; affectedPages: number; explanation: string }[]; caps: { reason: string; cap: number }[] } | null;
  history: { date: string; score: number | null; provisional: boolean | null; state: string; scoringVersion: string | null; label: string | null }[];
  scoreChange: { from: number | null; to: number | null; comparable: boolean; note: string } | null;
  issues: IssueTable | null;
  severityCounts: Record<Severity, number> | null;
  recommendations: { issueId: string; title: string; category: string; severity: Severity; affected: number; points: number }[];
  structuredData: IssueTable['rows'];
  international: IssueTable['rows'];
  search: PerfBlock[];
  analytics: AnalyticsBlock | null;
  backlinks: { source: string; fetchedAt: string; links: number; live: number; lost: number; referringDomains: number; followShare: number; topDomains: { domain: string; links: number }[]; newDomains: number | null; lostDomains: number | null; brokenTargets: number; observations: string[] } | null;
  keywords: { tracked: number; checked: number; top3: number; top10: number; rows: { keyword: string; position: number | null; previous: number | null; url: string | null; checkedAt: string | null; provider: string | null; gsc: number | null }[] } | null;
  competitors: { rows: { domain: string; own: boolean; ranked: number; keywords: number; top10: number; avgPosition: number | null; visibility: number }[]; checked: number } | null;
  content: HistoricInsights | null;
  /** Redirect paths and canonical clusters of the latest crawl, for the diagrams. */
  flows: { redirects: RedirectGroup[]; redirectingUrls: number; canonical: CanonicalFlow[]; hopsSaved: boolean } | null;
  aiVisibility: { surfaces: VisibilityView['surfaces']; prompts: number; limitations: VisibilityView['limitations'] } | null;
  logs: { uploads: number; latest: { fileName: string; firstAt: string | null; lastAt: string | null; lines: number } | null } | null;
  signals: Signal[];
  dataNotes: string[];
  unavailable: { area: string; what: string; why: string }[];
}

/** Readable name of a backlink snapshot source (the same names as in the app). */
export const BACKLINK_SOURCE: Record<string, string> = { dataforseo: 'DataForSEO API', 'ahrefs-csv': 'Ahrefs export', 'semrush-csv': 'Semrush export', 'majestic-csv': 'Majestic export', 'moz-csv': 'Moz export', 'search-console-csv': 'Search Console links export', 'dataforseo-csv': 'DataForSEO export', 'csv-import': 'CSV import' };

const SEARCH_LABEL: Record<string, string> = { 'google-search-console': 'Google Search Console', 'google-search-console-csv': 'Google Search Console (CSV import)', 'bing-webmaster-tools': 'Bing Webmaster Tools' };

function perf(p: PerformanceSummary): PerfBlock | null {
  if (!p.to) return null;
  const sum = (rows: PerformanceSummary['daily']) => rows.reduce((a, r) => ({ clicks: a.clicks + r.clicks, impressions: a.impressions + r.impressions, w: a.w + (r.position ?? 0) * r.impressions }), { clicks: 0, impressions: 0, w: 0 });
  // CSV imports hold page and query totals for the exported range, no daily rows.
  if (!p.daily.length) {
    const t = p.pages.length ? p.pages : p.queries;
    const a = t.reduce((x, r) => ({ clicks: x.clicks + r.clicks, impressions: x.impressions + r.impressions, w: x.w + (r.position ?? 0) * r.impressions }), { clicks: 0, impressions: 0, w: 0 });
    return { source: p.source, label: SEARCH_LABEL[p.source] ?? p.source, property: p.property, from: p.from, to: p.to, importedAt: p.importedAt, daily: false,
      clicks: a.clicks, impressions: a.impressions, ctr: a.impressions ? a.clicks / a.impressions : null, position: a.impressions ? Math.round((a.w / a.impressions) * 10) / 10 : null, previous: null, topQueries: p.queries.slice(0, 25), topPages: p.pages.slice(0, 25) };
  }
  const last = p.daily.slice(-28), before = p.daily.slice(-56, -28);
  const a = sum(last), b = before.length === 28 ? sum(before) : null;
  return {
    source: p.source, label: SEARCH_LABEL[p.source] ?? p.source, property: p.property, from: last[0]?.day ?? p.from, to: p.to, importedAt: p.importedAt, daily: true,
    clicks: a.clicks, impressions: a.impressions, ctr: a.impressions ? a.clicks / a.impressions : null, position: a.impressions ? Math.round((a.w / a.impressions) * 10) / 10 : null,
    previous: b ? { clicks: b.clicks, impressions: b.impressions } : null, topQueries: p.queries.slice(0, 25), topPages: p.pages.slice(0, 25),
  };
}

/** Builds the report from saved data. Viewer role on the project is enough; nothing is fetched from providers. */
export async function buildProjectReport(sql: Sql, userId: string, projectId: string, mode: ReportMode): Promise<ProjectReport> {
  const project = await getProject(sql, userId, projectId);
  const crawls: CrawlRunSummary[] = await listCrawls(sql, userId, projectId, { limit: 60 });
  const latestRun = crawls[0] ?? null;
  const prevRun = latestRun ? comparableBefore(crawls, latestRun.id) : null;
  const [latest, previous, score, accepted] = await Promise.all([
    latestRun ? getHistoricCrawl(sql, userId, latestRun.id) : Promise.resolve(null as HistoricCrawl | null),
    prevRun ? getHistoricCrawl(sql, userId, prevRun.id) : Promise.resolve(null as HistoricCrawl | null),
    latestRun ? getCrawlScore(sql, userId, latestRun.id) : Promise.resolve(null as SiteScore | null),
    acceptedIssues(sql, userId, projectId),
  ]);
  const issues = latest?.issues ? issueTable(latest, previous, accepted) : null;
  const catOf = (check: string) => CHECK_BY_ID.get(check)?.category;
  const severityCounts = issues ? Object.fromEntries(SEVERITY_ORDER.map((s) => [s, issues.rows.filter((r) => r.severity === s).length])) as Record<Severity, number> : null;

  const [gsc, gscCsv, bing, ga4, bl, kw, comp, signals, ai, logs] = await Promise.all([
    performanceSummary(sql, userId, projectId, 'google-search-console', 56), performanceSummary(sql, userId, projectId, 'google-search-console-csv', 56),
    performanceSummary(sql, userId, projectId, 'bing-webmaster-tools', 56), analyticsSummary(sql, userId, projectId, 28),
    backlinkReport(sql, userId, projectId), listKeywords(sql, userId, projectId), competitorView(sql, userId, projectId),
    rankingSignals(sql, userId, projectId), aiVisibility(sql, userId, projectId), listLogUploads(sql, userId, projectId),
  ]);
  const search = [perf(gsc) ?? perf(gscCsv), perf(bing)].filter((x): x is PerfBlock => !!x);
  const a = bl.analysis;
  const checkedKw = kw.keywords.filter((k) => k.latest && !k.latest.error);
  const kwRow = (k: TrackedKeyword) => ({ keyword: k.keyword, position: k.latest?.position ?? null, previous: k.previous?.position ?? null, url: k.latest?.url ?? null, checkedAt: k.latest?.checkedAt ?? null, provider: k.latest?.provider ?? null, gsc: k.gsc?.position ?? null });

  const scoreChange = latest?.score && previous?.score ? (() => {
    const same = latest.score!.scoringVersion === previous.score!.scoringVersion && latest.score!.weightsVersion === previous.score!.weightsVersion;
    return { from: previous.score!.overall, to: latest.score!.overall, comparable: same && !latest.score!.provisional && !previous.score!.provisional, note: same ? (latest.score!.provisional ? 'The latest score is provisional (incomplete crawl).' : 'Same settings and scoring method.') : 'The scoring method changed between the two crawls: the scores are not comparable.' };
  })() : null;

  const unavailable: ProjectReport['unavailable'] = [];
  for (const u of score?.verificationCoverage.untested ?? []) unavailable.push({ area: CATEGORY_LABEL[u.category] ?? u.category, what: u.label, why: u.why });
  for (const s of signals.signals) if (s.kind === 'unavailable') unavailable.push({ area: s.group, what: s.label, why: s.howTo ?? 'No data' });
  if (!latestRun) unavailable.unshift({ area: 'Crawl', what: 'Site crawl', why: 'No crawl is saved in this project.' });

  const dataNotes = [
    signals.note,
    'Site health is calculated from the saved crawl only. Missing Search Console, Analytics, Bing or backlink data never lowers it.',
    'Search Console and Bing figures are as reported by the search engines for the dates shown; the last days before an import may still change.',
    'Backlink figures come from the named source and cover only what that source has found; different tools are not comparable.',
    'Keyword positions are single observations of public result pages at the time shown, for the stated country, language and device.',
    'Trust and AI-readiness findings are observable signals in the crawled pages, not an official Google E-E-A-T score or a ranking prediction.',
    ai.limitations.api, ai.limitations.manual,
  ];

  return {
    mode, generatedAt: new Date().toISOString(), appVersion: APP_VERSION,
    project: { id: project.id, name: project.name, domain: project.domain, startUrl: project.startUrl, profile: project.profile },
    crawl: latest && latestRun ? { id: latest.id, date: latest.date, state: latest.state, urls: latest.urls.length, observed: latest.urls.filter((u) => u.observed).length, scope: latest.scope, crawlerVersion: latestRun.crawlerVersion, previous: previous ? { id: previous.id, date: previous.date } : null } : null,
    score: score ? {
      overall: score.overallScore, provisional: score.provisional, provisionalReasons: score.provisionalReasons, scoringVersion: score.scoringVersion, weightsVersion: score.weightsVersion, coverage: score.verificationCoverage,
      categories: score.categoryScores.map((c) => ({ category: c.category, label: c.label, score: c.score, status: c.status, coverage: c.coverage, affectedPages: c.affectedPages, explanation: c.explanation })),
      caps: score.criticalCaps.map((c) => ({ reason: c.reason, cap: c.cap })),
    } : null,
    history: crawls.map((c) => ({ date: c.completedAt ?? c.createdAt, score: c.overallScore, provisional: c.provisional, state: c.state, scoringVersion: c.scoringVersion, label: c.label })),
    scoreChange, issues, severityCounts,
    recommendations: [...(score?.scoreDeductions ?? [])].sort((x, y) => y.points - x.points || SEVERITY_ORDER.indexOf(x.severity) - SEVERITY_ORDER.indexOf(y.severity)).slice(0, mode === 'executive' ? 10 : 30)
      .map((d) => ({ issueId: d.issueId, title: d.title, category: CATEGORY_LABEL[d.category] ?? d.category, severity: d.severity, affected: d.affected, points: Math.round(d.points * 10) / 10 })),
    structuredData: issues?.rows.filter((r) => catOf(r.check) === 'structured') ?? [],
    international: issues?.rows.filter((r) => catOf(r.check) === 'international') ?? [],
    search,
    analytics: ga4.to ? { property: ga4.property, from: ga4.from, to: ga4.to, importedAt: ga4.importedAt, sessions: ga4.daily.reduce((s, d) => s + d.sessions, 0), engaged: ga4.daily.reduce((s, d) => s + d.engaged, 0), keyEvents: ga4.daily.reduce((s, d) => s + d.keyEvents, 0), revenue: ga4.pages.reduce((s, p) => s + p.revenue, 0), channels: ga4.channels, topPages: ga4.pages.slice(0, 25) } : null,
    backlinks: a && bl.snapshot ? {
      source: BACKLINK_SOURCE[bl.snapshot.source] ?? bl.snapshot.source, fetchedAt: bl.snapshot.fetchedAt, links: a.totals.links, live: a.totals.live, lost: a.totals.lost, referringDomains: a.totals.referringDomains, followShare: a.totals.followShare,
      topDomains: a.domains.slice(0, mode === 'executive' ? 10 : 50).map((d) => ({ domain: d.domain, links: d.links })),
      newDomains: a.changes.compared ? a.changes.newDomains.length : null, lostDomains: a.changes.compared ? a.changes.lostDomains.length : null,
      brokenTargets: a.targets.filter((t) => t.problem === 'error').length, observations: a.observations.map((o) => `${o.title}. ${o.detail}`),
    } : null,
    keywords: kw.keywords.length ? { tracked: kw.keywords.length, checked: checkedKw.length, top3: checkedKw.filter((k) => (k.latest!.position ?? 99) <= 3).length, top10: checkedKw.filter((k) => (k.latest!.position ?? 99) <= 10).length, rows: kw.keywords.slice(0, mode === 'executive' ? 25 : 500).map(kwRow) } : null,
    competitors: comp.rows.length > 1 || comp.keywordsChecked ? { rows: comp.rows.map((r) => ({ domain: r.domain, own: r.own, ranked: r.ranked, keywords: r.keywords, top10: r.top10, avgPosition: r.avgPosition, visibility: r.visibility })), checked: comp.keywordsChecked } : null,
    content: latest?.insights ?? null,
    flows: latest ? ((fu) => ({
      redirects: redirectPaths(fu), redirectingUrls: fu.filter((u) => u.redirects?.length).length, canonical: canonicalFlows(fu, historicUrlKey(latest.scope)),
      // Crawls saved before 2.2 kept only the redirect status, not the hops.
      hopsSaved: fu.some((u) => u.redirects?.length) || !latest.urls.some((u) => u.status >= 300 && u.status < 400),
    }))(flowUrlsFromHistoric(latest.urls)) : null,
    aiVisibility: ai.prompts.length ? { surfaces: ai.surfaces, prompts: ai.prompts.length, limitations: ai.limitations } : null,
    logs: logs.length ? { uploads: logs.length, latest: { fileName: logs[0].fileName, firstAt: logs[0].firstAt, lastAt: logs[0].lastAt, lines: logs[0].lines } } : null,
    signals: signals.signals, dataNotes, unavailable,
  };
}

/** "website-domain – SEO Report – YYYY-MM-DD" (section 23). */
export const reportFileName = (domain: string, kind: 'SEO Report' | 'SEO Report Issues' | 'Crawl Comparison' | 'Backlink Report', ext: string, date = new Date()) =>
  `${domain.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')} – ${kind} – ${date.toISOString().slice(0, 10)}.${ext}`;

/** Content-Disposition with an ASCII fallback and the exact UTF-8 name (RFC 6266 / 5987). */
export function contentDisposition(name: string): string {
  const ascii = name.replace(/[–—]/g, '-').replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}
