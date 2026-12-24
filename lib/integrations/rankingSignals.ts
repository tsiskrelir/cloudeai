// lib/integrations/rankingSignals.ts
//
// Ranking Signals and Search Opportunities: every signal the project has data
// for, side by side, each with where it comes from, what kind of evidence it
// is, when it was observed, how confident and how complete it is. There is
// deliberately no combined score: Google's ranking systems are not public, and
// a weighted sum of these inputs would only look like one. A signal without
// data is listed as unavailable with the step that would provide it; it is
// never counted against the site.
import type { Sql } from '../db/client';
import { getProject } from '../db/projects';
import { requireProject } from '../db/authz';
import type { HistoricInsights, HistoricSignal } from '../crawl/history';

export type SourceKind = 'directly_measured' | 'search_engine_reported' | 'third_party_reported' | 'heuristic' | 'estimated' | 'unavailable';
export type Confidence = 'high' | 'medium' | 'low';
export interface Signal {
  id: string; group: string; label: string;
  /** The headline value as text, null when unavailable. */
  value: string | null;
  detail: string;
  kind: SourceKind; source: string; observedAt: string | null; confidence: Confidence | null; coverage: string;
  /** Where in the app the evidence is. */
  section: string;
  /** For unavailable signals: what would provide the data. */
  howTo?: string;
}
export interface Opportunity { id: string; label: string; count: number; kind: SourceKind; source: string; section: string }
export interface RankingSignals { signals: Signal[]; opportunities: Opportunity[]; note: string; generatedAt: string }

export const SIGNALS_NOTE = 'This view lists inputs that search engines are known or likely to use, with their evidence. It is not a ranking-factor score and does not claim to measure how Google or Bing rank pages; no combined value is calculated. Missing connections are shown as unavailable and are not counted against the site.';

const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const n = (x: number) => x.toLocaleString('en-GB');
const sigCount = (l: HistoricSignal[], s: HistoricSignal['status']) => l.filter((x) => x.status === s).length;
const daysAgo = (d: string | null) => (d ? (Date.now() - Date.parse(d)) / 86_400_000 : Infinity);
/** Older evidence is less certain. */
const age = (c: Confidence, d: string | null, staleAfter: number): Confidence => (daysAgo(d) > staleAfter ? (c === 'high' ? 'medium' : 'low') : c);

function unavailable(id: string, group: string, label: string, section: string, howTo: string): Signal {
  return { id, group, label, value: null, detail: '', kind: 'unavailable', source: '—', observedAt: null, confidence: null, coverage: 'No data', section, howTo };
}

export async function rankingSignals(sql: Sql, userId: string, projectId: string): Promise<RankingSignals> {
  await requireProject(sql, userId, projectId);
  const project = await getProject(sql, userId, projectId);
  const out: Signal[] = [];
  const opps: Opportunity[] = [];

  /* ---------- crawl: technical health, links, content, trust, readiness, CWV */
  const [run] = await sql`SELECT c.id, c.state, c.summary, coalesce(c.completed_at, c.created_at) AS at, s.overall_score, s.provisional, s.verification_coverage
    FROM crawl_runs c LEFT JOIN crawl_scores s ON s.crawl_id = c.id
    WHERE c.project_id = ${projectId} AND c.state NOT IN ('queued', 'running', 'paused', 'cancelled', 'failed') ORDER BY coalesce(c.completed_at, c.created_at) DESC LIMIT 1`;
  const crawlAt = run ? iso(run.at) : null;
  const crawlSrc = run ? `Site crawl (${run.state})` : '';
  if (run) {
    const [u] = await sql`SELECT count(*)::int AS urls, count(*) FILTER (WHERE indexable)::int AS indexable, count(*) FILTER (WHERE observed)::int AS observed,
        count(*) FILTER (WHERE indexable AND depth >= 4)::int AS deep, count(*) FILTER (WHERE indexable AND inlinks <= 1)::int AS weak,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY link_score) FILTER (WHERE indexable) AS median_score
      FROM crawl_urls WHERE crawl_id = ${run.id}`;
    const coverage = `${n(u.observed as number)} of ${n(u.urls as number)} URLs observed`;
    const complete: Confidence = run.state === 'complete' ? 'high' : 'medium';
    if (run.overall_score != null) {
      out.push({ id: 'health', group: 'Technical', label: 'Site health score', value: `${Math.round(Number(run.overall_score))} / 100${run.provisional ? ' (provisional)' : ''}`, detail: 'This tool’s weighting of crawl findings. Useful to track change over time, not a search engine metric.', kind: 'heuristic', source: crawlSrc, observedAt: crawlAt, confidence: age(complete, crawlAt, 30), coverage, section: 'site-health' });
    }
    out.push({ id: 'indexable', group: 'Technical', label: 'Indexable pages', value: `${n(u.indexable as number)} of ${n(u.urls as number)}`, detail: 'Pages answering 200 without noindex and with a self-referencing or absent canonical.', kind: 'directly_measured', source: crawlSrc, observedAt: crawlAt, confidence: age(complete, crawlAt, 30), coverage, section: 'indexability' });
    if (u.median_score == null) out.push(unavailable('internal-links', 'Internal links', 'Internal link authority', 'internal-linking', 'Save a crawl made with version 2.0 or later (older crawls kept no link scores).'));
    else out.push({ id: 'internal-links', group: 'Internal links', label: 'Internal link authority', value: `median link score ${Math.round(Number(u.median_score))}`, detail: `${n(u.deep as number)} indexable pages are 4 or more clicks deep; ${n(u.weak as number)} have at most one internal link. The link score is this tool’s PageRank-style estimate over the crawled link graph, not Google’s.`, kind: 'heuristic', source: crawlSrc, observedAt: crawlAt, confidence: age(complete, crawlAt, 30), coverage, section: 'internal-linking' });
    const [d] = await sql`SELECT coalesce(sum(affected_count) FILTER (WHERE issue_id = 'exact-duplicates'), 0)::int AS exact,
        coalesce(sum(affected_count) FILTER (WHERE issue_id = 'near-duplicates'), 0)::int AS near, count(*)::int AS findings
      FROM crawl_findings WHERE crawl_id = ${run.id}`;
    out.push({ id: 'uniqueness', group: 'Content', label: 'Content uniqueness', value: `${n(d.exact as number)} exact, ${n(d.near as number)} near-duplicate URLs`, detail: 'Within the site, by content hash and shingle similarity of the main content. Translations linked by hreflang are not compared.', kind: 'directly_measured', source: crawlSrc, observedAt: crawlAt, confidence: age(complete, crawlAt, 30), coverage, section: 'duplicates' });

    const ins = (run.summary as { insights?: HistoricInsights } | null)?.insights;
    if (ins) {
      const c = ins.content;
      out.push({ id: 'content', group: 'Content', label: 'Content depth and freshness', value: `${n(c.thin)} thin, ${n(c.stale)} stale of ${n(c.pages)} pages`, detail: `${c.clusters} topic clusters; ${n(c.dated)} pages show a date. Thin means below the word count expected for the page kind; topics are term-similarity estimates, not search engine relevance.`, kind: 'estimated', source: crawlSrc, observedAt: crawlAt, confidence: age('medium', crawlAt, 60), coverage: `${n(c.pages)} HTML pages analysed`, section: 'content-quality' });
      const t = ins.trust;
      out.push({ id: 'trust', group: 'Trust', label: 'Trust and experience signals', value: `${sigCount(t, 'ok')} present, ${sigCount(t, 'partial')} partial, ${sigCount(t, 'missing')} missing`, detail: `Observable signals for the ${ins.profile} profile: ${t.filter((x) => x.status !== 'ok').map((x) => x.label).slice(0, 5).join(', ') || 'all found'}. Not Google’s E-E-A-T and not a score.`, kind: 'heuristic', source: crawlSrc, observedAt: crawlAt, confidence: age('medium', crawlAt, 60), coverage: `${t.length} signals checked`, section: 'trust-signals' });
      const e = ins.readiness.established;
      out.push({ id: 'ai-readiness', group: 'AI search', label: 'AI search technical readiness', value: `${sigCount(e, 'ok')} of ${e.length} established requirements met`, detail: `Crawlable HTML content, canonicals, robots rules for search and AI search crawlers, snippet controls. Experimental items (llms.txt and similar) are listed in the crawl report and never counted.`, kind: 'directly_measured', source: crawlSrc, observedAt: crawlAt, confidence: age(complete, crawlAt, 30), coverage: `${e.length} requirements`, section: 'ai-readiness' });
      if (c.opportunities) opps.push({ id: 'link-opportunities', label: 'Internal link opportunities between related pages', count: c.opportunities, kind: 'heuristic', source: crawlSrc, section: 'topics' });
      if (c.thin) opps.push({ id: 'thin', label: 'Thin pages for their kind', count: c.thin, kind: 'estimated', source: crawlSrc, section: 'content-quality' });
      if (c.buried) opps.push({ id: 'buried', label: 'Important pages buried 4+ clicks deep', count: c.buried, kind: 'directly_measured', source: crawlSrc, section: 'link-distribution' });
      if (ins.cwv) {
        const v = ins.cwv, field = v.good + v.needsImprovement + v.poor;
        out.push({ id: 'cwv', group: 'Page experience', label: 'Core Web Vitals', value: field ? `${v.good} good, ${v.needsImprovement} need improvement, ${v.poor} poor` : `no field data; median lab score ${v.labMedian ?? '—'}`, detail: `${v.sampled} sampled pages; ${v.originOnly} rated by origin-level data, ${v.noField} without real-user data (lab only, a hint).`, kind: field ? 'search_engine_reported' : 'directly_measured', source: 'PageSpeed Insights / Chrome UX Report', observedAt: v.measuredAt, confidence: age(field ? 'high' : 'low', v.measuredAt, 35), coverage: `${v.sampled} sampled pages`, section: 'performance' });
      } else out.push(unavailable('cwv', 'Page experience', 'Core Web Vitals', 'performance', 'Measure Core Web Vitals for sample pages in the crawl report (PageSpeed Insights), then save the crawl.'));
    } else {
      out.push(unavailable('content', 'Content', 'Content depth and freshness', 'content-quality', 'Save a crawl made with version 2.0 or later.'));
      out.push(unavailable('trust', 'Trust', 'Trust and experience signals', 'trust-signals', 'Save a crawl made with version 2.0 or later.'));
      out.push(unavailable('ai-readiness', 'AI search', 'AI search technical readiness', 'ai-readiness', 'Save a crawl made with version 2.0 or later.'));
      out.push(unavailable('cwv', 'Page experience', 'Core Web Vitals', 'performance', 'Measure Core Web Vitals in the crawl report, then save the crawl.'));
    }
  } else {
    for (const [id, group, label, section] of [['health', 'Technical', 'Site health score', 'site-health'], ['internal-links', 'Internal links', 'Internal link authority', 'internal-linking'], ['uniqueness', 'Content', 'Content uniqueness', 'duplicates'], ['content', 'Content', 'Content depth and freshness', 'content-quality'], ['trust', 'Trust', 'Trust and experience signals', 'trust-signals'], ['ai-readiness', 'AI search', 'AI search technical readiness', 'ai-readiness'], ['cwv', 'Page experience', 'Core Web Vitals', 'performance']])
      out.push(unavailable(id, group, label, section, 'Crawl the site and save the crawl to the project.'));
  }

  /* ---------- index status (URL Inspection) */
  const ix = await sql`SELECT DISTINCT ON (url) url, verdict, inspected_at FROM index_inspections WHERE project_id = ${projectId} AND source = 'google-search-console' ORDER BY url, inspected_at DESC`;
  if (ix.length) {
    const last = ix.map((r) => iso(r.inspected_at)!).sort().pop()!;
    out.push({ id: 'index', group: 'Technical', label: 'Index status (Google)', value: `${ix.filter((r) => r.verdict === 'indexed').length} of ${ix.length} inspected URLs indexed`, detail: 'URL Inspection results; only the URLs you inspected.', kind: 'search_engine_reported', source: 'Google Search Console URL Inspection', observedAt: last, confidence: age('high', last, 30), coverage: `${ix.length} inspected URLs`, section: 'integrations' });
  } else out.push(unavailable('index', 'Technical', 'Index status (Google)', 'integrations', 'Connect Google Search Console and inspect URLs.'));

  /* ---------- search performance (GSC, Bing) and branded demand */
  for (const [src, label, name] of [['google-search-console', 'Search performance (Google)', 'Google Search Console'], ['bing-webmaster-tools', 'Search performance (Bing)', 'Bing Webmaster Tools']] as const) {
    const [r] = await sql`WITH b AS (SELECT max(day) AS end FROM search_performance_daily WHERE project_id = ${projectId} AND source = ${src} AND query = '' AND page = '')
      SELECT b.end, sum(clicks) FILTER (WHERE day > b.end - 28)::int AS clicks, sum(impressions) FILTER (WHERE day > b.end - 28)::int AS impressions,
        sum(clicks) FILTER (WHERE day <= b.end - 28 AND day > b.end - 56)::int AS pclicks,
        sum(position * impressions) FILTER (WHERE day > b.end - 28) / nullif(sum(impressions) FILTER (WHERE day > b.end - 28), 0) AS pos,
        count(DISTINCT day) FILTER (WHERE day > b.end - 28)::int AS days
      FROM search_performance_daily, b WHERE project_id = ${projectId} AND source = ${src} AND query = '' AND page = '' GROUP BY b.end`;
    if (r?.end) {
      const end = iso(r.end)!;
      const ch = r.pclicks ? Math.round(((r.clicks - r.pclicks) / r.pclicks) * 100) : null;
      out.push({ id: `search-${src}`, group: 'Search performance', label, value: `${n(r.clicks ?? 0)} clicks, ${n(r.impressions ?? 0)} impressions (28 days)`, detail: `Average position ${r.pos == null ? '—' : (Math.round(Number(r.pos) * 10) / 10)}${ch == null ? '' : `; clicks ${ch > 0 ? '+' : ''}${ch}% against the 28 days before`}. Reported by the search engine for the verified property; small counts are withheld by it for privacy.`, kind: 'search_engine_reported', source: name, observedAt: end, confidence: age('high', end, 7), coverage: `${r.days} of 28 days`, section: 'integrations' });
    } else out.push(unavailable(`search-${src}`, 'Search performance', label, 'integrations', `Connect ${name} and import search performance.`));
  }
  const brand = project.settings.brandedTerms.map((t) => t.toLowerCase()).filter(Boolean);
  const branded = brand.length ? await brandedDemand(sql, projectId, brand) : null;
  if (branded) out.push({ id: 'brand', group: 'Brand', label: 'Branded search demand', value: `${n(branded.clicks)} branded clicks (${pct(branded.clicks, branded.total)} of clicks)`, detail: `Queries containing ${brand.slice(0, 3).map((x) => `“${x}”`).join(', ')}. Brand mentions elsewhere on the web are not measured.`, kind: 'search_engine_reported', source: 'Google Search Console', observedAt: branded.end, confidence: age('medium', branded.end, 14), coverage: `${branded.range}`, section: 'integrations' });
  else out.push(unavailable('brand', 'Brand', 'Branded search demand', 'project-settings', brand.length ? 'Import Search Console query data.' : 'Add branded terms in the project settings and connect Search Console.'));

  /* ---------- backlinks */
  const [snap] = await sql`SELECT s.id, s.source, s.origin, s.fetched_at, s.metric_name, (SELECT count(*)::int FROM backlinks b WHERE b.snapshot_id = s.id) AS links,
      (SELECT count(DISTINCT substring(b.source_url from '^https?://(?:www\\.)?([^/:]+)'))::int FROM backlinks b WHERE b.snapshot_id = s.id AND coalesce(b.lost, false) = false) AS domains, s.totals
    FROM backlink_snapshots s WHERE s.project_id = ${projectId} ORDER BY s.fetched_at DESC LIMIT 1`;
  if (snap) {
    const at = iso(snap.fetched_at)!;
    const totals = snap.totals as { truncated?: boolean; total?: number };
    const tool = snap.source === 'dataforseo' ? 'DataForSEO' : String(snap.source).replace(/-csv$/, '').replace(/^./, (c) => c.toUpperCase());
    out.push({ id: 'backlinks', group: 'Off-page', label: 'Backlinks and referring domains', value: `${n(snap.domains as number)} referring domains, ${n(snap.links as number)} links`, detail: `From ${snap.origin === 'csv' ? `an imported ${tool} export` : `the ${tool} API`}. Every backlink index sees only part of the web; counts differ between tools and from what Google uses.${totals.truncated ? ` Only part of ${n(totals.total ?? 0)} links was fetched.` : ''}`, kind: 'third_party_reported', source: snap.origin === 'csv' ? `${tool} (CSV import)` : tool, observedAt: at, confidence: age(totals.truncated ? 'low' : 'medium', at, 60), coverage: totals.truncated ? 'Partial list' : 'Full list from the source', section: 'offpage' });
  } else out.push(unavailable('backlinks', 'Off-page', 'Backlinks and referring domains', 'offpage', 'Import a backlink export (CSV) or connect DataForSEO.'));

  /* ---------- keyword visibility and local */
  const kr = await sql`SELECT DISTINCT ON (k.id) k.id, k.location, r.position, r.serp_features, r.checked_at, r.provider
    FROM tracked_keywords k JOIN keyword_rankings r ON r.tracked_keyword_id = k.id WHERE k.project_id = ${projectId} AND r.error IS NULL ORDER BY k.id, r.checked_at DESC`;
  const [{ tracked }] = await sql`SELECT count(*)::int AS tracked FROM tracked_keywords WHERE project_id = ${projectId}`;
  if (kr.length) {
    const at = kr.map((r) => iso(r.checked_at)!).sort()[0];
    const pos = kr.map((r) => r.position as number | null);
    out.push({ id: 'keywords', group: 'Search performance', label: 'Keyword visibility', value: `${pos.filter((p) => p != null && p <= 3).length} in top 3, ${pos.filter((p) => p != null && p <= 10).length} in top 10 of ${kr.length}`, detail: 'Organic positions of tracked keywords, one check per keyword at one location and device. Personalised and local results vary.', kind: 'third_party_reported', source: [...new Set(kr.map((r) => String(r.provider)))].join(', '), observedAt: at, confidence: age('medium', at, 14), coverage: `${kr.length} of ${tracked} tracked keywords checked`, section: 'offpage' });
    const local = kr.filter((r) => (r.location as string) || ((r.serp_features as string[] | null) ?? []).some((f) => /local/.test(f)));
    if (local.length) {
      const withPack = local.filter((r) => ((r.serp_features as string[] | null) ?? []).some((f) => /local/.test(f)));
      out.push({ id: 'local', group: 'Local', label: 'Local visibility', value: `${withPack.length} of ${local.length} local searches show a map pack; ${local.filter((r) => r.position != null && (r.position as number) <= 10).length} organic top 10`, detail: 'From tracked keywords with a location or a local pack in the results. The map pack position itself is not tracked.', kind: 'third_party_reported', source: [...new Set(local.map((r) => String(r.provider)))].join(', '), observedAt: at, confidence: age('low', at, 14), coverage: `${local.length} local keywords`, section: 'offpage' });
    } else out.push(unavailable('local', 'Local', 'Local visibility', 'offpage', 'Track keywords with a city or region as location.'));
  } else {
    out.push(unavailable('keywords', 'Search performance', 'Keyword visibility', 'offpage', tracked ? 'Check rankings for the tracked keywords (SerpApi or DataForSEO).' : 'Add keywords to track and connect SerpApi or DataForSEO.'));
    out.push(unavailable('local', 'Local', 'Local visibility', 'offpage', 'Track keywords with a city or region as location.'));
  }

  /* ---------- AI visibility */
  const ai = await sql`SELECT DISTINCT ON (prompt_id, search_surface) search_surface, method, provider, answer_present, website_mentioned, citation_present, observed_at
    FROM ai_observations WHERE project_id = ${projectId} AND error IS NULL ORDER BY prompt_id, search_surface, observed_at DESC`;
  if (ai.length) {
    const at = ai.map((r) => iso(r.observed_at)!).sort()[0];
    const answered = ai.filter((r) => r.answer_present);
    const api = ai.every((r) => r.method === 'api');
    out.push({ id: 'ai-visibility', group: 'AI search', label: 'AI search visibility', value: `cited in ${answered.filter((r) => r.citation_present).length}, mentioned in ${answered.filter((r) => r.website_mentioned).length} of ${answered.length} AI answers`, detail: `${ai.length} latest observations across ${new Set(ai.map((r) => r.search_surface)).size} surfaces. Single observations; AI answers change between requests.`, kind: api ? 'third_party_reported' : 'directly_measured', source: [...new Set(ai.map((r) => (r.method === 'api' ? String(r.provider) : 'manual observation')))].join(', '), observedAt: at, confidence: 'low', coverage: `${ai.length} prompt and surface pairs`, section: 'ai-visibility' });
  } else out.push(unavailable('ai-visibility', 'AI search', 'AI search visibility', 'ai-visibility', 'Add prompts and check Google AI Overviews (SerpApi or DataForSEO) or enter observations by hand.'));

  /* ---------- crawler activity from logs */
  const [lg] = await sql`SELECT sum(h.hits) FILTER (WHERE h.bot LIKE 'googlebot%')::int AS google, sum(h.hits) FILTER (WHERE h.bot = 'bingbot')::int AS bing, min(h.day) AS first, max(h.day) AS last, count(DISTINCT h.day)::int AS days
    FROM log_hits h JOIN log_uploads u ON u.id = h.upload_id WHERE u.project_id = ${projectId} AND u.expires_at > now() AND h.verified = 'verified'`;
  if (lg?.last) {
    const last = iso(lg.last)!;
    out.push({ id: 'crawl-activity', group: 'Technical', label: 'Search engine crawl activity', value: `${n(lg.google ?? 0)} Googlebot, ${n(lg.bing ?? 0)} bingbot requests`, detail: `${lg.days} days of uploaded server logs; only requests verified by IP address.`, kind: 'directly_measured', source: 'Your server logs', observedAt: last, confidence: age('high', last, 30), coverage: `${lg.days} days`, section: 'server-logs' });
  } else out.push(unavailable('crawl-activity', 'Technical', 'Search engine crawl activity', 'server-logs', 'Upload a server access log.'));

  /* ---------- opportunities from joined data */
  const [cann] = await sql`SELECT count(*)::int AS n FROM (SELECT query FROM search_query_pages WHERE project_id = ${projectId} AND impressions >= 5 GROUP BY query HAVING count(*) >= 2 AND sum(impressions) >= 20) q`;
  if (cann.n) opps.push({ id: 'cannibalisation', label: 'Queries where two or more pages compete (before language and share checks)', count: cann.n as number, kind: 'search_engine_reported', source: 'Google Search Console', section: 'opportunities' });
  const [striking] = await sql`SELECT count(*)::int AS n FROM search_query_pages WHERE project_id = ${projectId} AND position > 10 AND position <= 20 AND impressions >= 50`;
  if (striking.n) opps.push({ id: 'striking', label: 'Query and page pairs at positions 11–20 with 50+ impressions', count: striking.n as number, kind: 'search_engine_reported', source: 'Google Search Console', section: 'opportunities' });
  const [lowCtr] = await sql`SELECT count(*)::int AS n FROM search_query_pages WHERE project_id = ${projectId} AND position <= 5 AND impressions >= 200 AND clicks::real / impressions < 0.02`;
  if (lowCtr.n) opps.push({ id: 'low-ctr', label: 'Top-5 results with under 2% click-through (title and snippet review)', count: lowCtr.n as number, kind: 'search_engine_reported', source: 'Google Search Console', section: 'opportunities' });

  return { signals: out, opportunities: opps.sort((a, b) => b.count - a.count), note: SIGNALS_NOTE, generatedAt: new Date().toISOString() };
}

async function brandedDemand(sql: Sql, projectId: string, brand: string[]): Promise<{ clicks: number; total: number; end: string | null; range: string } | null> {
  const rows = await sql`SELECT lower(query) AS q, clicks, start_date, end_date FROM search_query_pages WHERE project_id = ${projectId} AND source = 'google-search-console'`;
  if (!rows.length) return null;
  const agg = new Map<string, number>();
  for (const r of rows) agg.set(r.q as string, (agg.get(r.q as string) ?? 0) + (r.clicks as number));
  let clicks = 0, total = 0;
  for (const [q, c] of agg) { total += c; if (brand.some((b) => q.includes(b))) clicks += c; }
  const end = iso(rows[0].end_date), start = iso(rows[0].start_date);
  return { clicks, total, end, range: `${start?.slice(0, 10)} – ${end?.slice(0, 10)}` };
}
