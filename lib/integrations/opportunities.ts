// lib/integrations/opportunities.ts
//
// Content and linking opportunities that join the latest saved crawl with
// imported search, analytics and backlink data:
//   - query-based cannibalisation (several pages of one language shown for the same query),
//   - content gaps (queries a page is shown for but does not address; tracked
//     keywords where competitors rank and the site does not),
//   - content decay (clicks down against the previous period),
//   - pages with many impressions, visits or backlinks but few contextual internal links,
//   - pages that search, analytics or backlink data know but the crawl did not reach.
// Every list says where its data comes from and when it was observed. Missing
// sources leave a list empty with a reason; they are never treated as zero.
import type { Sql } from '../db/client';
import { requireProject } from '../db/authz';
import { getProject } from '../db/projects';
import { urlKey, pathToUrl } from './normalization';
import { tokens } from '../crawl/content';
import type { HistoricPage } from '../crawl/history';
import { hostMatches, type StoredResult } from './serp/rank';

export type SourceKind = 'directly_measured' | 'search_engine_reported' | 'third_party_reported' | 'heuristic' | 'estimated' | 'unavailable';
export interface SourceNote { name: string; kind: SourceKind; observed: string | null; detail: string }

export interface CrawlPageFacts { url: string; status: number; indexable: boolean | null; title: string | null; h1: string; depth: number | null; linkScore: number | null; inlinks: number; page: HistoricPage | null; alternates: string[] }
export interface QueryPage { query: string; page: string; clicks: number; impressions: number; position: number | null }
export interface OppInput {
  origin: string;
  crawl: { date: string; urls: CrawlPageFacts[] } | null;
  queryPages: QueryPage[]; queryRange: { start: string; end: string } | null;
  pageTrend: { page: string; recentClicks: number; previousClicks: number; recentPosition: number | null; previousPosition: number | null }[]; trendRange: { recent: string; previous: string } | null;
  pageTotals: { page: string; clicks: number; impressions: number }[];
  sessions: { url: string; sessions: number }[]; analyticsRange: string | null;
  backlinks: { target: string; links: number; domains: number }[]; backlinkDate: string | null; backlinkSource: string | null;
  keywords: { keyword: string; position: number | null; checkedAt: string; results: StoredResult[] }[];
  competitors: string[]; domain: string;
}

export interface Opportunities {
  sources: SourceNote[];
  cannibalisation: { query: string; impressions: number; clicks: number; lang: string; pages: { url: string; clicks: number; impressions: number; position: number | null; share: number }[] }[];
  gaps: { kind: 'not-addressed' | 'competitor'; query: string; url: string | null; impressions: number | null; position: number | null; missing: string[]; competitors: { domain: string; position: number; url: string }[] }[];
  decay: { url: string; recentClicks: number; previousClicks: number; change: number; recentPosition: number | null; previousPosition: number | null; modified: string | null }[];
  weakLinks: { url: string; why: 'impressions' | 'sessions' | 'backlinks'; value: number; contentInlinks: number | null; inlinks: number; depth: number | null; suggestedFrom: string[] }[];
  orphans: { url: string; sources: string[]; clicks: number | null; sessions: number | null; referringDomains: number | null; inCrawl: boolean }[];
  notes: string[];
}

/** Word forms share a stem ("tour" / "tours", "wein" / "weine"): a common prefix of at least 4 letters and 80% of the shorter word. */
const sameStem = (a: string, b: string) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i >= Math.max(4, Math.ceil(0.8 * Math.min(a.length, b.length))); };
const langFromPath = (u: string) => { try { return new URL(u).pathname.match(/^\/([a-z]{2})(?:[-_][a-z]{2})?\//i)?.[1].toLowerCase() ?? ''; } catch { return ''; } };

export function buildOpportunities(d: OppInput): Opportunities {
  const notes: string[] = [];
  const crawl = new Map((d.crawl?.urls ?? []).map((u) => [u.url, u]));
  const langOf = (u: string) => crawl.get(u)?.page?.lang && crawl.get(u)!.page!.lang !== 'und' ? crawl.get(u)!.page!.lang : langFromPath(u);
  const alternates = (a: string, b: string) => !!(crawl.get(a)?.alternates.includes(b) || crawl.get(b)?.alternates.includes(a));

  // ---- query-based cannibalisation
  const byQuery = new Map<string, QueryPage[]>();
  for (const r of d.queryPages) (byQuery.get(r.query) ?? byQuery.set(r.query, []).get(r.query)!).push(r);
  const cannibalisation: Opportunities['cannibalisation'] = [];
  for (const [query, rows] of byQuery) {
    const total = rows.reduce((s, r) => s + r.impressions, 0);
    if (total < 20 || rows.length < 2) continue;
    const strong = rows.filter((r) => r.impressions >= Math.max(5, total * 0.1));
    // Group by language; translations of one page are never competitors.
    const byLang = new Map<string, QueryPage[]>();
    for (const r of strong) (byLang.get(langOf(r.page)) ?? byLang.set(langOf(r.page), []).get(langOf(r.page))!).push(r);
    for (const [lang, group] of byLang) {
      const pages = group.filter((r, i) => !group.some((o, j) => j !== i && alternates(r.page, o.page) && o.impressions > r.impressions));
      if (pages.length < 2) continue;
      const imp = pages.reduce((s, r) => s + r.impressions, 0);
      cannibalisation.push({ query, lang, impressions: imp, clicks: pages.reduce((s, r) => s + r.clicks, 0), pages: pages.sort((a, b) => b.impressions - a.impressions).map((r) => ({ url: r.page, clicks: r.clicks, impressions: r.impressions, position: r.position == null ? null : Math.round(r.position * 10) / 10, share: Math.round((r.impressions / imp) * 100) / 100 })) });
    }
  }
  cannibalisation.sort((a, b) => b.impressions - a.impressions);

  // ---- content gaps
  const gaps: Opportunities['gaps'] = [];
  for (const [query, rows] of byQuery) {
    const best = [...rows].sort((a, b) => b.impressions - a.impressions)[0];
    if (!best || best.impressions < 50 || best.position == null || best.position <= 10) continue;
    const c = crawl.get(best.page);
    if (!c) continue;
    const covered = new Set(tokens(`${c.title ?? ''} ${c.h1}`));
    const want = tokens(query);
    const missing = want.filter((t) => !covered.has(t) && ![...covered].some((x) => sameStem(x, t)));
    if (want.length && missing.length / want.length >= 0.5) gaps.push({ kind: 'not-addressed', query, url: best.page, impressions: best.impressions, position: Math.round(best.position * 10) / 10, missing, competitors: [] });
  }
  for (const k of d.keywords) {
    if (k.position != null && k.position <= 20) continue;
    const comp = k.results.filter((r) => r.position <= 10 && d.competitors.some((c) => hostMatches(r.domain, c))).map((r) => ({ domain: r.domain, position: r.position, url: r.url }));
    if (comp.length) gaps.push({ kind: 'competitor', query: k.keyword, url: null, impressions: null, position: k.position, missing: [], competitors: comp.slice(0, 5) });
  }
  gaps.sort((a, b) => (b.impressions ?? 0) - (a.impressions ?? 0) || b.competitors.length - a.competitors.length);

  // ---- decay
  const decay = d.pageTrend.filter((p) => p.previousClicks >= 20 && p.recentClicks <= p.previousClicks * 0.7)
    .map((p) => ({ url: p.page, recentClicks: p.recentClicks, previousClicks: p.previousClicks, change: Math.round(((p.recentClicks - p.previousClicks) / p.previousClicks) * 100), recentPosition: p.recentPosition, previousPosition: p.previousPosition, modified: crawl.get(p.page)?.page?.modified ?? crawl.get(p.page)?.page?.published ?? null }))
    .sort((a, b) => (a.recentClicks - a.previousClicks) - (b.recentClicks - b.previousClicks));

  // ---- valuable pages with few contextual internal links
  const weakLinks: Opportunities['weakLinks'] = [];
  const suggest = (u: string) => {
    const topic = crawl.get(u)?.page?.topic;
    if (topic == null) return [];
    return [...crawl.values()].filter((x) => x.url !== u && x.page?.topic === topic && x.indexable).sort((a, b) => (b.linkScore ?? 0) - (a.linkScore ?? 0)).slice(0, 3).map((x) => x.url);
  };
  const weak = (u: string) => { const c = crawl.get(u); return !!c && c.indexable !== false && c.status >= 200 && c.status < 300 && ((c.page ? c.page.contentInlinks <= 2 : c.inlinks <= 2) || (c.depth ?? 0) >= 4); };
  const seen = new Set<string>();
  const push = (url: string, why: 'impressions' | 'sessions' | 'backlinks', value: number) => {
    if (seen.has(url) || !weak(url)) return;
    seen.add(url);
    const c = crawl.get(url)!;
    weakLinks.push({ url, why, value, contentInlinks: c.page?.contentInlinks ?? null, inlinks: c.inlinks, depth: c.depth, suggestedFrom: suggest(url) });
  };
  [...d.pageTotals].sort((a, b) => b.impressions - a.impressions).slice(0, 100).filter((p) => p.impressions >= 100).forEach((p) => push(p.page, 'impressions', p.impressions));
  [...d.sessions].sort((a, b) => b.sessions - a.sessions).slice(0, 100).filter((p) => p.sessions >= 20).forEach((p) => push(p.url, 'sessions', p.sessions));
  [...d.backlinks].sort((a, b) => b.domains - a.domains).slice(0, 100).filter((p) => p.domains >= 2).forEach((p) => push(p.target, 'backlinks', p.domains));

  // ---- known pages the crawl did not reach, or reached without internal links
  const orphanMap = new Map<string, Opportunities['orphans'][number]>();
  const own = (u: string) => { try { return hostMatches(new URL(u).hostname, d.domain); } catch { return false; } };
  const add = (url: string, src: string, f: (o: Opportunities['orphans'][number]) => void) => {
    if (!own(url)) return;
    const c = crawl.get(url);
    if (c && c.inlinks > 0) return;
    if (c && !(c.status >= 200 && c.status < 300)) return; // errors and redirects are reported elsewhere
    const o = orphanMap.get(url) ?? { url, sources: [], clicks: null, sessions: null, referringDomains: null, inCrawl: !!c };
    if (!o.sources.includes(src)) o.sources.push(src);
    f(o); orphanMap.set(url, o);
  };
  if (d.crawl) {
    for (const p of d.pageTotals) if (p.clicks > 0) add(p.page, 'Search Console', (o) => { o.clicks = p.clicks; });
    for (const p of d.sessions) if (p.sessions > 0) add(p.url, 'Analytics', (o) => { o.sessions = p.sessions; });
    for (const p of d.backlinks) add(p.target, 'Backlinks', (o) => { o.referringDomains = p.domains; });
  } else notes.push('No saved crawl: pages known from other sources cannot be compared with the site’s internal links.');
  const orphans = [...orphanMap.values()].sort((a, b) => b.sources.length - a.sources.length || (b.clicks ?? 0) + (b.sessions ?? 0) - (a.clicks ?? 0) - (a.sessions ?? 0));

  const sources: SourceNote[] = [
    d.crawl ? { name: 'Crawl', kind: 'directly_measured', observed: d.crawl.date, detail: `${d.crawl.urls.length} URLs in the latest saved crawl` } : { name: 'Crawl', kind: 'unavailable', observed: null, detail: 'Save a crawl to the project.' },
    d.queryRange ? { name: 'Search Console queries by page', kind: 'search_engine_reported', observed: d.queryRange.end, detail: `${d.queryPages.length} query and page pairs, ${d.queryRange.start} – ${d.queryRange.end}; anonymised queries are not included` } : { name: 'Search Console queries by page', kind: 'unavailable', observed: null, detail: 'Import Search Console data (API connection; the CSV export has no query and page pairs).' },
    d.trendRange ? { name: 'Search Console clicks by day', kind: 'search_engine_reported', observed: d.trendRange.recent.split(' – ')[1] ?? null, detail: `${d.trendRange.recent} against ${d.trendRange.previous}` } : { name: 'Search Console clicks by day', kind: 'unavailable', observed: null, detail: 'Needs at least 56 days of daily Search Console data.' },
    d.analyticsRange ? { name: 'Analytics sessions', kind: 'directly_measured', observed: d.analyticsRange, detail: `${d.sessions.length} landing pages` } : { name: 'Analytics sessions', kind: 'unavailable', observed: null, detail: 'Import Google Analytics data.' },
    d.backlinkDate ? { name: 'Backlinks', kind: 'third_party_reported', observed: d.backlinkDate, detail: `Latest snapshot (${d.backlinkSource}); third-party indexes see only part of the web` } : { name: 'Backlinks', kind: 'unavailable', observed: null, detail: 'Import or fetch a backlink snapshot.' },
    { name: 'Topics and suggested sources', kind: 'heuristic', observed: d.crawl?.date ?? null, detail: 'Term-based topic clusters of the crawl' },
  ];
  if (d.keywords.length && !d.competitors.length) notes.push('Add competitors to see tracked keywords where they rank and the site does not.');
  return { sources, cannibalisation: cannibalisation.slice(0, 300), gaps: gaps.slice(0, 300), decay: decay.slice(0, 300), weakLinks: weakLinks.slice(0, 300), orphans: orphans.slice(0, 1000), notes };
}

const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const day = (v: unknown) => iso(v)?.slice(0, 10) ?? null;

export async function contentOpportunities(sql: Sql, userId: string, projectId: string): Promise<Opportunities> {
  await requireProject(sql, userId, projectId);
  const project = await getProject(sql, userId, projectId);
  const origin = `https://${project.domain}`;
  const [run] = await sql`SELECT id, coalesce(completed_at, created_at) AS at FROM crawl_runs WHERE project_id = ${projectId} AND state NOT IN ('queued', 'running', 'paused', 'cancelled', 'failed') ORDER BY coalesce(completed_at, created_at) DESC LIMIT 1`;
  let crawl: OppInput['crawl'] = null;
  if (run) {
    const urls = await sql`SELECT url, status, indexable, title, h1, depth, link_score, inlinks, hreflang, data FROM crawl_urls WHERE crawl_id = ${run.id}`;
    crawl = { date: iso(run.at)!, urls: urls.map((u) => ({
      url: urlKey(u.url as string) ?? (u.url as string), status: u.status as number, indexable: (u.indexable as boolean) ?? null, title: (u.title as string) ?? null, h1: (u.h1 as string) ?? '',
      depth: (u.depth as number) ?? null, linkScore: (u.link_score as number) ?? null, inlinks: (u.inlinks as number) ?? 0,
      page: ((u.data as { page?: HistoricPage } | null)?.page) ?? null,
      alternates: Array.isArray(u.hreflang) ? (u.hreflang as unknown[]).map((a) => (Array.isArray(a) ? urlKey(String(a[1])) : null)).filter((x): x is string => !!x) : [],
    })) };
  }
  const qp = await sql`SELECT query, page, clicks, impressions, position, start_date, end_date FROM search_query_pages WHERE project_id = ${projectId} AND source = 'google-search-console'`;
  const [{ max, min }] = await sql`SELECT max(day) AS max, min(day) AS min FROM search_performance_daily WHERE project_id = ${projectId} AND source = 'google-search-console' AND page <> ''`;
  let pageTrend: OppInput['pageTrend'] = [], trendRange: OppInput['trendRange'] = null;
  if (max && min && (new Date(max as string).getTime() - new Date(min as string).getTime()) / 86_400_000 >= 55) {
    const end = new Date(max as string), r0 = new Date(end.getTime() - 27 * 86_400_000), p1 = new Date(r0.getTime() - 86_400_000), p0 = new Date(r0.getTime() - 28 * 86_400_000);
    const rows = await sql`SELECT page,
        sum(clicks) FILTER (WHERE day >= ${r0})::int AS recent, sum(clicks) FILTER (WHERE day < ${r0})::int AS previous,
        sum(position * impressions) FILTER (WHERE day >= ${r0}) / nullif(sum(impressions) FILTER (WHERE day >= ${r0}), 0) AS rpos,
        sum(position * impressions) FILTER (WHERE day < ${r0}) / nullif(sum(impressions) FILTER (WHERE day < ${r0}), 0) AS ppos
      FROM search_performance_daily WHERE project_id = ${projectId} AND source = 'google-search-console' AND page <> '' AND day BETWEEN ${p0} AND ${end} GROUP BY page`;
    const r1 = (x: unknown) => (x == null ? null : Math.round(Number(x) * 10) / 10);
    pageTrend = rows.map((r) => ({ page: r.page as string, recentClicks: (r.recent as number) ?? 0, previousClicks: (r.previous as number) ?? 0, recentPosition: r1(r.rpos), previousPosition: r1(r.ppos) }));
    trendRange = { recent: `${day(r0)} – ${day(end)}`, previous: `${day(p0)} – ${day(p1)}` };
  }
  const totals = await sql`SELECT page, sum(clicks)::int AS clicks, sum(impressions)::int AS impressions FROM search_performance_daily
    WHERE project_id = ${projectId} AND source IN ('google-search-console', 'google-search-console-csv') AND page <> '' AND day >= now() - interval '90 days' GROUP BY page`;
  const ga = await sql`SELECT page_path, sum(sessions)::int AS sessions, max(day) AS last FROM analytics_daily WHERE project_id = ${projectId} AND page_path <> '' AND day >= now() - interval '90 days' GROUP BY page_path`;
  const [snap] = await sql`SELECT id, source, fetched_at FROM backlink_snapshots WHERE project_id = ${projectId} ORDER BY fetched_at DESC LIMIT 1`;
  const bl = snap ? await sql`SELECT target_url, count(*)::int AS links, count(DISTINCT lower(regexp_replace(substring(source_url from '^[a-z]+://([^/:?#]+)'), '^www\\.', '')))::int AS domains FROM backlinks WHERE snapshot_id = ${snap.id} AND coalesce(lost, false) = false GROUP BY target_url` : [];
  const kw = await sql`SELECT DISTINCT ON (k.id) k.keyword, r.position, r.checked_at, r.results FROM tracked_keywords k JOIN keyword_rankings r ON r.tracked_keyword_id = k.id
    WHERE k.project_id = ${projectId} AND r.error IS NULL ORDER BY k.id, r.checked_at DESC`;
  const comps = await sql`SELECT domain FROM competitors WHERE project_id = ${projectId}`;
  const backlinks = new Map<string, { target: string; links: number; domains: number }>();
  for (const b of bl) { const t = urlKey(b.target_url as string); if (!t) continue; const e = backlinks.get(t) ?? { target: t, links: 0, domains: 0 }; e.links += b.links as number; e.domains = Math.max(e.domains, b.domains as number); backlinks.set(t, e); }
  return buildOpportunities({
    origin, domain: project.domain, crawl,
    queryPages: qp.map((r) => ({ query: r.query as string, page: r.page as string, clicks: r.clicks as number, impressions: r.impressions as number, position: (r.position as number) ?? null })),
    queryRange: qp.length ? { start: day(qp[0].start_date)!, end: day(qp[0].end_date)! } : null,
    pageTrend, trendRange,
    pageTotals: totals.map((r) => ({ page: r.page as string, clicks: r.clicks as number, impressions: r.impressions as number })),
    sessions: ga.map((r) => ({ url: pathToUrl(r.page_path as string, origin) ?? '', sessions: r.sessions as number })).filter((r) => r.url),
    analyticsRange: ga.length ? day(ga.reduce((m, r) => (String(r.last) > m ? String(day(r.last)) : m), '')) : null,
    backlinks: [...backlinks.values()], backlinkDate: snap ? iso(snap.fetched_at) : null, backlinkSource: snap ? (snap.source as string) : null,
    keywords: kw.map((k) => ({ keyword: k.keyword as string, position: (k.position as number) ?? null, checkedAt: iso(k.checked_at)!, results: ((k.results as StoredResult[]) ?? []) })),
    competitors: comps.map((c) => c.domain as string),
  });
}
