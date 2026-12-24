// lib/crawl/summary.ts
//
// Everything derived from a crawl engine's state: analysis, findings,
// hreflang, coverage, the site health score and the record kept in history.
// Shared by the browser crawl and the background worker, so both produce the
// same results from the same pages.
import { measurementFindings, measuredFlags, sampledUrls } from './samples';
import type { CrawlCounts, CrawlEngine, CrawlState, HostRobots, SkippedUrl } from './engine';
import { analyseSite, type SiteAnalysis } from './analyze';
import { validateHreflang } from './hreflang';
import { buildFindings, type Finding } from './findings';
import { computeSiteScore, scoringContext } from './scoring';
import type { SiteScore } from './scoringTypes';
import type { ContentDuplicates, DupInputPage } from './duplicates';
import { makeHistoricCrawl, insightsOf, cwvOf, type HistoricCrawl, type HistoricInsights } from './history';
import { analyseContent, type ContentReport, type LinkingReport } from './content';
import { analyseTrust, analyseReadiness, type TrustReport, type ReadinessReport } from './trust';

export interface Coverage {
  state: CrawlState;
  counts: CrawlCounts;
  skipped: SkippedUrl[];
  skippedTotal: number;
  failed: { url: string; why: string }[];
  robotsHosts: HostRobots[];
  resourcesSkipped: number;
  sitemap: { urls: number; files: string[]; truncated: boolean; errors: string[] } | null;
  verified: number;
  restored: { at: string; hadCredentials: boolean } | null;
}

export interface CrawlSummary {
  records: ReturnType<CrawlEngine['records']['values']> extends Iterable<infer R> ? R[] : never;
  analysis: SiteAnalysis | null;
  findings: Finding[];
  hreflang: ReturnType<typeof validateHreflang> | null;
  resources: ReturnType<CrawlEngine['resources']['values']> extends Iterable<infer R> ? R[] : never;
  coverage: Coverage | null;
  score: SiteScore | null;
  /** Content, linking, trust and AI-search diagnostics (since 2.0). Not part of the site health score. */
  content?: { content: ContentReport; linking: LinkingReport; trust: TrustReport; readiness: ReadinessReport; cwv?: HistoricInsights['cwv'] } | null;
}

/** Pages the duplicate-content analysis compares. */
export function duplicateInput(e: CrawlEngine): DupInputPage[] {
  const pages: DupInputPage[] = [];
  for (const r of e.records.values()) {
    if (!r.isHtml || r.status < 200 || r.status >= 300 || r.error || r.redirects.length) continue;
    pages.push({ url: r.key, title: r.title, wordCount: r.wordCount, contentHash: r.contentHash, passages: r.passages, passagesTruncated: r.passagesTruncated });
  }
  return pages;
}

export function summariseCrawl(e: CrawlEngine, opts: { dup?: { result: ContentDuplicates; threshold: number } | null; restored?: Coverage['restored']; content?: boolean } = {}): CrawlSummary {
  const records = [...e.records.values()];
  const resources = [...e.resources.values()];
  if (!records.some((r) => r.ms !== 0)) return { records, analysis: null, findings: [], hreflang: null, resources, coverage: null, score: null };
  const analysis = analyseSite(records, { probes: e.probes, probeState: e.probeState, robotsByHost: e.robotsByHost, rendered: e.settings.fetch.render === 'js', complete: e.complete, startUrl: e.info?.start || e.settings.startUrl, key: (u) => e.key(u), isInternal: e.scope.isInternal, sitemapKeys: e.sitemapKeys });
  const hreflang = validateHreflang(records, e.info?.sitemap?.alternates, !!(e.info?.sitemap?.truncated || e.info?.sitemap?.alternatesTruncated));
  const order = { critical: 0, high: 1, medium: 2, low: 3, advice: 4 } as const;
  const findings = [...buildFindings(records, analysis, resources, { hreflang, mode: e.settings.mode, dup: opts.dup ?? null }), ...measurementFindings(e.measurements)]
    .sort((x, y) => order[x.severity] - order[y.severity] || y.count - x.count);
  const failedSet = new Set(e.failedKeys());
  const coverage: Coverage = {
    state: e.state, counts: e.counts, skipped: [...e.skipped.values()], skippedTotal: e.skippedTotal,
    failed: records.filter((r) => failedSet.has(r.key)).map((r) => ({ url: r.key, why: r.error || (r.status ? `HTTP ${r.status}` : 'No answer') })),
    robotsHosts: e.robotsHosts, resourcesSkipped: e.resourcesSkipped,
    sitemap: e.info?.sitemap ? { urls: e.info.sitemap.urls.length, files: e.info.sitemap.files, truncated: e.info.sitemap.truncated, errors: e.info.sitemap.errors } : null,
    verified: e.verifyOnly.size, restored: opts.restored ?? null,
  };
  const startUrl = e.info?.start ? e.key(e.info.start) : null;
  const score = computeSiteScore({
    rows: analysis.rows, records, findings,
    context: scoringContext({
      mode: e.settings.mode, records, indexable: analysis.rows.filter((r) => r.indexable).length, robotsHosts: e.robotsHosts, startUrl,
      sitemapUrls: e.sitemapKeys.size, probeVerdict: analysis.indexability.missingPages.verdict, duplicatesAnalysed: !!opts.dup, resources: resources.length,
      hreflangDeclarations: hreflang.declarations, measured: measuredFlags(e.measurements),
    }),
    sampled: sampledUrls(e.measurements),
    crawl: { state: e.state, discovered: e.counts.discovered, startUrl },
  });
  const start = e.info?.start || e.settings.startUrl;
  const input = { records, rows: analysis.rows, startUrl: start, robotsByHost: e.robotsByHost, measurements: e.measurements, rendered: e.settings.fetch.render === 'js' };
  // Topic and link analyses compare pages with each other: computed once pages stop arriving.
  const content = !(opts.content ?? e.state !== 'running') ? null : { ...analyseContent({ records, rows: analysis.rows, key: (u) => e.key(u) }), trust: analyseTrust(input), readiness: analyseReadiness(input), cwv: cwvOf(e.measurements) };
  return { records, analysis, findings, hreflang, resources, coverage, score, content };
}

/** The crawl as history keeps it; null while running, for crawls with credentials, or before any result. */
export function historicOf(e: CrawlEngine, s: CrawlSummary, running: boolean): HistoricCrawl | null {
  const { analysis, coverage, findings, score } = s;
  const info = e.info;
  if (!info || !coverage || !analysis || running || !analysis.rows.length || e.settings.fetch.auth || e.settings.fetch.authorised || coverage.restored?.hadCredentials) return null;
  const state = coverage.state === 'complete' && (info.sitemap?.truncated || info.sitemap?.alternatesTruncated || coverage.counts.blocked > 0) ? 'partially-failed' : coverage.state;
  return makeHistoricCrawl(e.runId, e.settings, info.start, state, analysis.rows, e.records, findings, score, s.content?.content ?? null, insightsOf(s.content));
}
