// lib/integrations/urlModel.ts
//
// One row per URL from every source a project has: the latest saved crawl,
// Search Console, Bing and Analytics (imported data), and the latest URL
// Inspection. Each value keeps its source; a missing source is "no data",
// never zero. Issues get a priority score from their severity, how many
// pages they affect and how much search and visitor traffic those pages have.
import type { Sql } from '../db/client';
import { requireProject } from '../db/authz';
import { getProject } from '../db/projects';
import { urlKey } from './normalization';
import type { Severity } from '../crawl/scoringTypes';

export interface UnifiedUrl {
  url: string;
  crawl: { status: number; observed: boolean; indexable: boolean | null; reason: string | null; title: string | null; depth: number | null; inlinks: number | null; inSitemap: boolean | null; wordCount: number | null } | null;
  issues: string[];
  google: { clicks: number; impressions: number; position: number | null } | null;
  bing: { clicks: number; impressions: number; position: number | null } | null;
  analytics: { sessions: number; keyEvents: number; revenue: number } | null;
  inspection: { verdict: string; coverageState: string | null; googleCanonical: string | null; inspectedAt: string } | null;
  priorityPage: boolean;
}

export interface IssuePriority {
  id: string; title: string; severity: Severity; affected: number;
  clicks: number | null; impressions: number | null; sessions: number | null; keyEvents: number | null;
  priorityPages: number; score: number; why: string[];
}

export interface UnifiedModel {
  crawlId: string | null; crawlDate: string | null; days: number;
  sources: { crawl: boolean; google: boolean; googleFromCsv: boolean; bing: boolean; analytics: boolean; inspections: number };
  urls: UnifiedUrl[]; priorities: IssuePriority[];
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
const SEVERITY: Record<Severity, number> = { critical: 1, high: 0.7, medium: 0.4, low: 0.15, advice: 0 };

/**
 * Priority 0–100 = 100 × severity × √reach × (1 + 0.5 × share of priority pages affected).
 * reach = 0.5 × share of the site's clicks and sessions on affected pages
 *       + 0.3 × share of impressions + 0.2 × share of crawled pages affected.
 * Without traffic data, reach is the share of pages affected (and the row says so).
 */
export function priorityScore(i: { severity: Severity; urlShare: number; trafficShare: number | null; impressionShare: number | null; priorityShare: number }): number {
  const reach = i.trafficShare === null && i.impressionShare === null
    ? i.urlShare
    : 0.5 * (i.trafficShare ?? 0) + 0.3 * (i.impressionShare ?? 0) + 0.2 * i.urlShare;
  return Math.min(100, Math.round(100 * SEVERITY[i.severity] * Math.sqrt(Math.max(0, reach)) * (1 + 0.5 * i.priorityShare)));
}

export async function unifiedModel(sql: Sql, userId: string, projectId: string, opts: { crawlId?: string; days?: number } = {}): Promise<UnifiedModel> {
  await requireProject(sql, userId, projectId);
  const project = await getProject(sql, userId, projectId);
  const days = Math.max(7, Math.min(480, opts.days ?? 90));
  const [crawl] = opts.crawlId
    ? await sql`SELECT id, coalesce(completed_at, created_at) AS at FROM crawl_runs WHERE id = ${opts.crawlId} AND project_id = ${projectId}`
    : await sql`SELECT id, coalesce(completed_at, created_at) AS at FROM crawl_runs WHERE project_id = ${projectId} AND state NOT IN ('queued', 'running', 'paused', 'cancelled', 'failed') ORDER BY coalesce(completed_at, created_at) DESC LIMIT 1`;
  const rows = new Map<string, UnifiedUrl>();
  const priority = new Set(project.settings.priorityPages.map((u) => urlKey(u)).filter((u): u is string => !!u));
  const row = (raw: string): UnifiedUrl | null => {
    const url = urlKey(raw);
    if (!url) return null;
    let r = rows.get(url);
    if (!r) { r = { url, crawl: null, issues: [], google: null, bing: null, analytics: null, inspection: null, priorityPage: priority.has(url) }; rows.set(url, r); }
    return r;
  };

  const findings = new Map<string, { title: string; severity: Severity; siteWide: boolean; urls: string[] }>();
  if (crawl) {
    for (const c of await sql`SELECT url, status, observed, indexable, indexability_reason, title, depth, inlinks, in_sitemap, word_count FROM crawl_urls WHERE crawl_id = ${crawl.id}`) {
      const r = row(c.url as string);
      if (r) r.crawl = { status: c.status as number, observed: c.observed as boolean, indexable: (c.indexable as boolean) ?? null, reason: (c.indexability_reason as string) ?? null, title: (c.title as string) ?? null, depth: (c.depth as number) ?? null, inlinks: (c.inlinks as number) ?? null, inSitemap: (c.in_sitemap as boolean) ?? null, wordCount: (c.word_count as number) ?? null };
    }
    for (const f of await sql`SELECT f.issue_id, f.title, f.severity, f.site_wide, coalesce(array_agg(o.url) FILTER (WHERE o.url IS NOT NULL), '{}') AS urls
        FROM crawl_findings f LEFT JOIN finding_occurrences o ON o.crawl_id = f.crawl_id AND o.issue_id = f.issue_id
        WHERE f.crawl_id = ${crawl.id} AND f.severity <> 'advice' GROUP BY f.issue_id, f.title, f.severity, f.site_wide`) {
      const urls = (f.urls as string[]).map((u) => urlKey(u)).filter((u): u is string => !!u);
      findings.set(f.issue_id as string, { title: f.title as string, severity: f.severity as Severity, siteWide: f.site_wide as boolean, urls });
      for (const u of urls) row(u)?.issues.push(f.issue_id as string);
    }
  }

  const since = new Date(Date.now() - days * 86_400_000);
  const perf = async (source: string) => sql`SELECT page, sum(clicks)::int AS clicks, sum(impressions)::int AS impressions, sum(position * impressions) / nullif(sum(impressions), 0) AS position
    FROM search_performance_daily WHERE project_id = ${projectId} AND source = ${source} AND page <> '' AND (day >= ${since} OR ${source} = 'google-search-console-csv') GROUP BY page`;
  let g = await perf('google-search-console');
  const gscFromCsv = g.length === 0;
  if (gscFromCsv) g = await perf('google-search-console-csv');
  for (const p of g) { const r = row(p.page as string); if (r) r.google = { clicks: p.clicks as number, impressions: p.impressions as number, position: p.position === null ? null : Math.round(Number(p.position) * 10) / 10 }; }
  const b = await perf('bing-webmaster-tools');
  for (const p of b) { const r = row(p.page as string); if (r) r.bing = { clicks: p.clicks as number, impressions: p.impressions as number, position: p.position === null ? null : Math.round(Number(p.position) * 10) / 10 }; }
  const a = await sql`SELECT page_path, sum(sessions)::int AS sessions, sum(key_events)::float AS key_events, sum(revenue)::float AS revenue FROM analytics_daily WHERE project_id = ${projectId} AND page_path <> '' AND day >= ${since} GROUP BY page_path`;
  for (const p of a) { const r = row(p.page_path as string); if (r) r.analytics = { sessions: p.sessions as number, keyEvents: Number(p.key_events), revenue: Number(p.revenue) }; }
  const ins = await sql`SELECT DISTINCT ON (url) url, verdict, coverage_state, google_canonical, inspected_at FROM index_inspections WHERE project_id = ${projectId} ORDER BY url, inspected_at DESC`;
  for (const i of ins) { const r = row(i.url as string); if (r) r.inspection = { verdict: i.verdict as string, coverageState: (i.coverage_state as string) ?? null, googleCanonical: (i.google_canonical as string) ?? null, inspectedAt: iso(i.inspected_at) }; }

  // Issue priorities.
  const all = [...rows.values()];
  const crawled = all.filter((r) => r.crawl?.observed).length || 1;
  const hasTraffic = g.length > 0 || b.length > 0 || a.length > 0;
  const total = { traffic: 0, impressions: 0 };
  for (const r of all) { total.traffic += (r.google?.clicks ?? 0) + (r.bing?.clicks ?? 0) + (r.analytics?.sessions ?? 0); total.impressions += (r.google?.impressions ?? 0) + (r.bing?.impressions ?? 0); }
  const priorities: IssuePriority[] = [];
  for (const [id, f] of findings) {
    const affected = f.urls.map((u) => rows.get(u)).filter((r): r is UnifiedUrl => !!r);
    const sum = (fn: (r: UnifiedUrl) => number) => affected.reduce((n, r) => n + fn(r), 0);
    const clicks = sum((r) => (r.google?.clicks ?? 0) + (r.bing?.clicks ?? 0)), impressions = sum((r) => (r.google?.impressions ?? 0) + (r.bing?.impressions ?? 0));
    const sessions = sum((r) => r.analytics?.sessions ?? 0), keyEvents = sum((r) => r.analytics?.keyEvents ?? 0);
    const prio = affected.filter((r) => r.priorityPage).length;
    const urlShare = f.siteWide ? 1 : Math.min(1, f.urls.length / crawled);
    const trafficShare = hasTraffic && total.traffic > 0 ? (f.siteWide ? 1 : (clicks + sessions) / total.traffic) : null;
    const impressionShare = hasTraffic && total.impressions > 0 ? (f.siteWide ? 1 : impressions / total.impressions) : null;
    const score = priorityScore({ severity: f.severity, urlShare, trafficShare, impressionShare, priorityShare: priority.size ? prio / priority.size : 0 });
    const why = [
      `${f.severity} severity`,
      f.siteWide ? 'affects the whole site' : `${f.urls.length} of ${crawled} crawled pages`,
      trafficShare !== null ? `${Math.round(trafficShare * 100)} % of clicks and sessions` : 'no traffic data (connect Search Console, Bing or Analytics)',
      impressionShare !== null ? `${Math.round(impressionShare * 100)} % of impressions` : '',
      prio ? `${prio} priority page${prio === 1 ? '' : 's'}` : '',
    ].filter(Boolean);
    priorities.push({ id, title: f.title, severity: f.severity, affected: f.siteWide ? 1 : f.urls.length, clicks: hasTraffic ? clicks : null, impressions: hasTraffic ? impressions : null, sessions: a.length ? sessions : null, keyEvents: a.length ? keyEvents : null, priorityPages: prio, score, why });
  }
  priorities.sort((x, y) => y.score - x.score || SEVERITY[y.severity] - SEVERITY[x.severity]);
  const traffic = (r: UnifiedUrl) => (r.google?.clicks ?? 0) + (r.bing?.clicks ?? 0) + (r.analytics?.sessions ?? 0);
  return {
    crawlId: (crawl?.id as string) ?? null, crawlDate: crawl ? iso(crawl.at) : null, days,
    sources: { crawl: !!crawl, google: g.length > 0, googleFromCsv: gscFromCsv && g.length > 0, bing: b.length > 0, analytics: a.length > 0, inspections: ins.length },
    urls: all.sort((x, y) => traffic(y) - traffic(x) || x.url.localeCompare(y.url)).slice(0, 20_000),
    priorities,
  };
}
