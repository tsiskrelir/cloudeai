// lib/integrations/service.ts
//
// What the API routes call: resolves a project's linked property and the
// connection behind it, checks quotas, calls the provider, stores imported
// data and answers with a ProviderResult. Imports run only when a user asks.
import type { Sql } from '../db/client';
import { getProject } from '../db/projects';
import { requireProject } from '../db/authz';
import { connectionSecret, ownConnection, projectProperty, noteConnectionError, type ConnectionProvider } from './connections';
import { googleAccess } from './google/token';
import { listSites, searchAnalytics, inspectUrl, listSitemaps, type GscSite, type GscSitemap } from './gsc/client';
import { listProperties, matchProperty, runReport, type Ga4Property } from './ga4/client';
import { userSites, rankAndTraffic, queryStats, pageStats, crawlStats, crawlIssues, type BingSite, type BingCrawlDay, type BingCrawlIssue } from './bing/client';
import { pickProperty, pickBingSite, type IndexInspection } from '../integrations/webmaster';
import { privateCacheGet, privateCacheSet } from './privateCache';
import { spend } from './quotas';
import { urlKey, pathToUrl, dayRange } from './normalization';
import { ok, fail, toResult, ProviderError, GrantRevokedError, GSC_UNAVAILABLE, GA4_UNAVAILABLE, BING_UNAVAILABLE, NOT_CONNECTED, type ProviderResult, type ProviderId } from './providerTypes';
import type { Fetcher } from './google/http';
import { scanTags, tagIssues, type TagFindings, type TagIssue } from './ga4/tagAudit';
import { fetchHtml } from '../fetch/fetchHtml';
import { googleApi } from './google/http';

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
type Linked = { connectionId: string; property: string; workspaceId: string };
const UNAVAILABLE: Record<string, string> = { 'google-search-console': GSC_UNAVAILABLE, 'google-analytics': GA4_UNAVAILABLE, 'bing-webmaster': BING_UNAVAILABLE };

export async function linked(sql: Sql, userId: string, projectId: string, provider: ConnectionProvider): Promise<Linked | ProviderResult<never>> {
  const p = await projectProperty(sql, userId, projectId, provider);
  const { workspaceId } = await requireProject(sql, userId, projectId);
  if (!p) {
    const [any] = await sql`SELECT 1 FROM integration_connections WHERE workspace_id = ${workspaceId} AND provider = ${provider} AND status <> 'revoked' LIMIT 1`;
    return any ? fail(provider as ProviderId, 'not_authorised', UNAVAILABLE[provider]) : fail(provider as ProviderId, 'not_connected', NOT_CONNECTED[provider]);
  }
  if (p.status === 'needs-reauth') return fail(provider as ProviderId, 'not_authorised', 'Access to this Google account expired or was revoked. The person who connected it has to connect it again.', { property: p.property, reason: 'grant_revoked' });
  return { connectionId: p.connectionId, property: p.property, workspaceId };
}
export const isResult = (x: unknown): x is ProviderResult<never> => !!x && typeof x === 'object' && 'state' in x;

export async function guarded<T>(sql: Sql, provider: ProviderId, l: Linked, fn: () => Promise<T>): Promise<ProviderResult<T>> {
  try {
    return ok(provider, await fn(), { property: l.property });
  } catch (e) {
    if (e instanceof GrantRevokedError) return fail(provider, 'not_authorised', e.message, { property: l.property, reason: 'grant_revoked' });
    if (e instanceof ProviderError && e.state === 'not_authorised' && e.reason && e.reason !== 'property_inaccessible') {
      await noteConnectionError(sql, l.connectionId, e.message);
      return fail(provider, 'not_authorised', e.message, { property: l.property, reason: e.reason });
    }
    if (e instanceof ProviderError && e.state === 'not_authorised') {
      // The grant works but no longer covers this property: the required wording; the connection stays usable for others.
      await noteConnectionError(sql, l.connectionId, e.message);
      return fail(provider, 'not_authorised', UNAVAILABLE[provider] ?? e.message, { property: l.property, reason: 'property_inaccessible' });
    }
    if (e instanceof ProviderError) await noteConnectionError(sql, l.connectionId, e.message);
    return toResult<T>(provider, e, l.property);
  }
}

/* ---------- properties a connection can reach (owner only) ---------- */

export async function connectionProperties(sql: Sql, userId: string, connectionId: string, projectId: string | null, fetcher: Fetcher = fetch): Promise<ProviderResult<{ properties: { property: string; label: string; permission?: string }[]; suggested: string | null }>> {
  const c = await ownConnection(sql, userId, connectionId);
  const startUrl = projectId ? (await getProject(sql, userId, projectId)).startUrl : null;
  const provider = c.provider as ProviderId;
  try {
    if (c.provider === 'google-search-console') {
      const sites: GscSite[] = await listSites(fetcher, await googleAccess(sql, connectionId, fetcher));
      return ok(provider, { properties: sites.map((s) => ({ property: s.siteUrl, label: s.siteUrl, permission: s.permissionLevel })), suggested: startUrl ? pickProperty(startUrl, sites.map((s) => s.siteUrl)) : null });
    }
    if (c.provider === 'google-analytics') {
      const props: Ga4Property[] = await listProperties(fetcher, await googleAccess(sql, connectionId, fetcher));
      return ok(provider, { properties: props.map((p) => ({ property: p.property, label: `${p.displayName} (${p.account})${p.webStreams.length ? ` – ${p.webStreams.map((s) => s.uri).join(', ')}` : ''}` })), suggested: startUrl ? matchProperty(startUrl, props)?.property ?? null : null });
    }
    if (c.provider === 'bing-webmaster') {
      const sites: BingSite[] = (await userSites(fetcher, (await connectionSecret(sql, connectionId)).secret)).filter((s) => s.verified);
      return ok(provider, { properties: sites.map((s) => ({ property: s.url, label: s.url })), suggested: startUrl ? pickBingSite(startUrl, sites.map((s) => s.url)) : null });
    }
    if (c.provider === 'dataforseo' || c.provider === 'serpapi') {
      // Not a property of the provider: the project's domain (DataForSEO) or Google results (SerpApi). Linking chooses which connection pays.
      const domain = startUrl ? new URL(startUrl).hostname.replace(/^www\./, '') : null;
      const properties = c.provider === 'dataforseo'
        ? (domain ? [{ property: domain, label: `${domain}: backlinks and Google rankings` }] : [])
        : [{ property: 'google', label: 'Google rankings' }];
      return ok(provider, { properties, suggested: properties[0]?.property ?? null });
    }
    return fail(provider, 'unsupported', 'This connection has no properties.');
  } catch (e) { return toResult(provider, e); }
}

/* ---------- Search Console ---------- */

export interface ImportSummary { from: string; to: string; rows: number; truncated: boolean; note?: string }

/** Imports daily totals, pages and queries for the last `days` days (final data, ending 3 days ago). */
export const GSC_NO_DATA = 'Search Console has no performance data for this property in the chosen period. This is normal for a new or little-visited site and is not an SEO problem.';

export async function importSearchConsole(sql: Sql, userId: string, projectId: string, days = 90, fetcher: Fetcher = fetch): Promise<ProviderResult<ImportSummary>> {
  await requireProject(sql, userId, projectId, 'editor');
  const l = await linked(sql, userId, projectId, 'google-search-console');
  if (isResult(l)) return l;
  const r = await guarded(sql, 'google-search-console', l, async () => {
    const token = await googleAccess(sql, l.connectionId, fetcher);
    const range = dayRange(Math.min(480, Math.max(7, days)), 3);
    const cost = () => spend('google-search-console', l.connectionId);
    const totals = await searchAnalytics(fetcher, token, l.property, { ...range, dimensions: ['date'] }, cost);
    const pages = await searchAnalytics(fetcher, token, l.property, { ...range, dimensions: ['date', 'page'], maxRows: 100_000 }, cost);
    const queries = await searchAnalytics(fetcher, token, l.property, { ...range, dimensions: ['date', 'query'], maxRows: 100_000 }, cost);
    const rows: [string, string, string, number, number, number][] = [
      ...totals.rows.map((r) => [r.keys[0], '', '', r.clicks, r.impressions, r.position] as [string, string, string, number, number, number]),
      ...pages.rows.map((r) => [r.keys[0], '', urlKey(r.keys[1]) ?? r.keys[1], r.clicks, r.impressions, r.position] as [string, string, string, number, number, number]),
      ...queries.rows.map((r) => [r.keys[0], r.keys[1].slice(0, 500), '', r.clicks, r.impressions, r.position] as [string, string, string, number, number, number]),
    ];
    await storePerformance(sql, projectId, 'google-search-console', l.property, range, rows);
    // Query x page over the whole range: which pages appear for the same query (cannibalisation, content gaps).
    const pairs = await searchAnalytics(fetcher, token, l.property, { ...range, dimensions: ['query', 'page'], maxRows: 50_000 }, cost);
    await storeQueryPages(sql, projectId, 'google-search-console', l.property, range, pairs.rows.map((r) => ({ query: r.keys[0].slice(0, 500), page: urlKey(r.keys[1]) ?? r.keys[1], clicks: r.clicks, impressions: r.impressions, position: r.position })));
    return { from: range.startDate, to: range.endDate, rows: rows.length, truncated: pages.truncated || queries.truncated || pairs.truncated,
      note: `${pairs.rows.length} query and page pairs for the whole range are kept for cannibalisation and gap analysis. Query rows leave out anonymised queries, so their sum is lower than the daily totals. The last 3 days are not final yet and are not imported.` };
  });
  return r.state === 'success' && r.data && r.data.rows === 0 ? { ...r, reason: 'no_data', message: GSC_NO_DATA } : r;
}

async function storeQueryPages(sql: Sql, projectId: string, source: string, property: string, range: { startDate: string; endDate: string }, rows: { query: string; page: string; clicks: number; impressions: number; position: number | null }[]): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`DELETE FROM search_query_pages WHERE project_id = ${projectId} AND source = ${source}`; // all properties: the pairs cover one range
    for (let i = 0; i < rows.length; i += 2000) {
      const chunk = rows.slice(i, i + 2000).map((r) => ({ project_id: projectId, source, property, start_date: range.startDate, end_date: range.endDate, query: r.query, page: r.page, clicks: Math.round(r.clicks), impressions: Math.round(r.impressions), position: r.position }));
      await tx`INSERT INTO search_query_pages ${tx(chunk, 'project_id', 'source', 'property', 'start_date', 'end_date', 'query', 'page', 'clicks', 'impressions', 'position')} ON CONFLICT (project_id, source, query, page) DO NOTHING`;
    }
  });
}

async function storePerformance(sql: Sql, projectId: string, source: string, property: string, range: { startDate: string; endDate: string }, rows: [string, string, string, number, number, number | null][]): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`DELETE FROM search_performance_daily WHERE project_id = ${projectId} AND source = ${source} AND day BETWEEN ${range.startDate} AND ${range.endDate}`;
    // After the project switched to another property, the old property's days would be added to the new one's.
    await tx`DELETE FROM search_performance_daily WHERE project_id = ${projectId} AND source = ${source} AND property <> ${property}`;
    for (let i = 0; i < rows.length; i += 2000) {
      const chunk = rows.slice(i, i + 2000).map(([day, query, page, clicks, impressions, position]) => ({ project_id: projectId, source, property, day: day.slice(0, 10), query, page, clicks: Math.round(clicks), impressions: Math.round(impressions), position }));
      await tx`INSERT INTO search_performance_daily ${tx(chunk, 'project_id', 'source', 'property', 'day', 'query', 'page', 'clicks', 'impressions', 'position')}
        ON CONFLICT (project_id, source, property, day, search_type, query, page, country, device) DO UPDATE SET clicks = EXCLUDED.clicks, impressions = EXCLUDED.impressions, position = EXCLUDED.position, imported_at = now()`;
    }
  });
}

/** URL Inspection for up to 50 URLs (2,000 per property per day at Google). */
export async function inspectUrls(sql: Sql, userId: string, projectId: string, urls: string[], fetcher: Fetcher = fetch): Promise<ProviderResult<IndexInspection[]>> {
  await requireProject(sql, userId, projectId, 'editor');
  const l = await linked(sql, userId, projectId, 'google-search-console');
  if (isResult(l)) return l;
  const list = [...new Set(urls.map((u) => urlKey(u)).filter((u): u is string => !!u))].slice(0, 50);
  return guarded(sql, 'google-search-console', l, async () => {
    const token = await googleAccess(sql, l.connectionId, fetcher);
    const out: IndexInspection[] = [];
    for (const url of list) {
      if (pickProperty(url, [l.property]) !== l.property) continue; // outside the property
      const scope = { provider: 'google-search-console', workspace: l.workspaceId, connection: l.connectionId, property: l.property, resource: 'inspect', params: { url } };
      const cached = await privateCacheGet<IndexInspection>(scope);
      if (cached) { out.push({ ...cached, cached: true }); continue; }
      await spend('google-search-console', l.connectionId);
      const r = await inspectUrl(fetcher, token, l.property, url);
      await privateCacheSet(scope, r, 12 * 3600);
      out.push(r);
      await sql`INSERT INTO index_inspections (project_id, connection_id, source, property, url, verdict, raw_verdict, coverage_state, indexing_state, robots_txt_state, page_fetch_state, google_canonical, user_canonical, crawled_as, last_crawl, sitemaps, referring_urls, link)
        VALUES (${projectId}, ${l.connectionId}, 'google-search-console', ${l.property}, ${url}, ${r.verdict}, ${r.rawVerdict ?? null}, ${r.coverageState}, ${r.indexingState ?? null}, ${r.robotsTxtState ?? null}, ${r.pageFetchState ?? null}, ${r.googleCanonical ?? null}, ${r.userCanonical ?? null}, ${r.crawledAs ?? null}, ${r.lastCrawl}, ${sql.json((r.sitemaps ?? []) as never)}, ${sql.json((r.referringUrls ?? []) as never)}, ${r.link ?? null})`;
    }
    return out;
  });
}

export async function searchConsoleSitemaps(sql: Sql, userId: string, projectId: string, fetcher: Fetcher = fetch): Promise<ProviderResult<GscSitemap[]>> {
  const l = await linked(sql, userId, projectId, 'google-search-console');
  if (isResult(l)) return l;
  return guarded(sql, 'google-search-console', l, async () => {
    const scope = { provider: 'google-search-console', workspace: l.workspaceId, connection: l.connectionId, property: l.property, resource: 'sitemaps', params: {} };
    const cached = await privateCacheGet<GscSitemap[]>(scope);
    if (cached) return cached;
    await spend('google-search-console', l.connectionId);
    const r = await listSitemaps(fetcher, await googleAccess(sql, l.connectionId, fetcher), l.property);
    await privateCacheSet(scope, r, 6 * 3600);
    return r;
  });
}

/* ---------- Google Analytics 4 ---------- */

export async function importAnalytics(sql: Sql, userId: string, projectId: string, days = 90, fetcher: Fetcher = fetch): Promise<ProviderResult<ImportSummary>> {
  await requireProject(sql, userId, projectId, 'editor');
  const project = await getProject(sql, userId, projectId);
  const l = await linked(sql, userId, projectId, 'google-analytics');
  if (isResult(l)) return l;
  return guarded(sql, 'google-analytics', l, async () => {
    const token = await googleAccess(sql, l.connectionId, fetcher);
    const range = dayRange(Math.min(400, Math.max(7, days)), 1);
    const cost = () => spend('google-analytics', l.connectionId);
    const pages = await runReport(fetcher, token, l.property, { ...range, dimensions: ['date', 'landingPage'] }, cost);
    const channels = await runReport(fetcher, token, l.property, { ...range, dimensions: ['date', 'sessionDefaultChannelGroup'] }, cost);
    const origin = new URL(project.startUrl).origin;
    const day = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    const rows = [
      ...pages.rows.map((r) => ({ day: day(r.dims[0]), page_path: pathToUrl(r.dims[1], origin) ?? r.dims[1].slice(0, 2000), channel: '', ...m(r) })),
      ...channels.rows.map((r) => ({ day: day(r.dims[0]), page_path: '', channel: r.dims[1].slice(0, 100), ...m(r) })),
    ];
    function m(r: { sessions: number; engaged: number; keyEvents: number; revenue: number }) { return { sessions: Math.round(r.sessions), engaged_sessions: Math.round(r.engaged), key_events: r.keyEvents, revenue: r.revenue }; }
    // Rows that map to the same URL (e.g. two spellings of one path) are added up.
    const merged = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const k = `${r.day}|${r.page_path}|${r.channel}`;
      const o = merged.get(k);
      if (o) { o.sessions += r.sessions; o.engaged_sessions += r.engaged_sessions; o.key_events += r.key_events; o.revenue += r.revenue; } else merged.set(k, { ...r });
    }
    await sql.begin(async (tx) => {
      await tx`DELETE FROM analytics_daily WHERE project_id = ${projectId} AND (day BETWEEN ${range.startDate} AND ${range.endDate} OR property <> ${l.property})`;
      const all = [...merged.values()].map((r) => ({ project_id: projectId, property: l.property, ...r }));
      for (let i = 0; i < all.length; i += 2000) {
        await tx`INSERT INTO analytics_daily ${tx(all.slice(i, i + 2000), 'project_id', 'property', 'day', 'page_path', 'channel', 'sessions', 'engaged_sessions', 'key_events', 'revenue')}`;
      }
    });
    return { from: range.startDate, to: range.endDate, rows: merged.size, truncated: pages.truncated || channels.truncated,
      note: pages.sampled || channels.sampled ? 'Google Analytics sampled or grouped part of this data ("(other)").' : undefined };
  });
}

/* ---------- Bing Webmaster Tools ---------- */

export async function importBing(sql: Sql, userId: string, projectId: string, fetcher: Fetcher = fetch): Promise<ProviderResult<ImportSummary>> {
  await requireProject(sql, userId, projectId, 'editor');
  const l = await linked(sql, userId, projectId, 'bing-webmaster');
  if (isResult(l)) return l;
  return guarded(sql, 'bing-webmaster', l, async () => {
    const key = (await connectionSecret(sql, l.connectionId)).secret;
    await spend('bing-webmaster', l.connectionId, 3);
    const [traffic, queries, pages] = await Promise.all([rankAndTraffic(fetcher, key, l.property), queryStats(fetcher, key, l.property), pageStats(fetcher, key, l.property)]);
    const rows: [string, string, string, number, number, number | null][] = [
      ...traffic.filter((t) => t.date).map((t) => [t.date!, '', '', t.clicks, t.impressions, null] as [string, string, string, number, number, number | null]),
      ...queries.filter((q) => q.date).map((q) => [q.date!, q.key.slice(0, 500), '', q.clicks, q.impressions, q.avgImpressionPosition] as [string, string, string, number, number, number | null]),
      ...pages.filter((p) => p.date).map((p) => [p.date!, '', urlKey(p.key) ?? p.key, p.clicks, p.impressions, p.avgImpressionPosition] as [string, string, string, number, number, number | null]),
    ];
    const daysSeen = rows.map((r) => r[0].slice(0, 10)).sort();
    const range = { startDate: daysSeen[0] ?? new Date().toISOString().slice(0, 10), endDate: daysSeen[daysSeen.length - 1] ?? new Date().toISOString().slice(0, 10) };
    // Bing's weekly page and query buckets can share a date: add them up.
    const merged = new Map<string, [string, string, string, number, number, number | null]>();
    for (const r of rows) { const k = `${r[0].slice(0, 10)}|${r[1]}|${r[2]}`; const o = merged.get(k); if (o) { o[3] += r[3]; o[4] += r[4]; } else merged.set(k, [...r]); }
    await storePerformance(sql, projectId, 'bing-webmaster-tools', l.property, range, [...merged.values()]);
    return { from: range.startDate, to: range.endDate, rows: merged.size, truncated: false,
      note: 'Bing updates page and query statistics weekly; daily totals include all Bing verticals. Impressions do not prove that a page is in Bing’s index.' };
  });
}

export async function bingCrawl(sql: Sql, userId: string, projectId: string, fetcher: Fetcher = fetch): Promise<ProviderResult<{ stats: BingCrawlDay[]; issues: BingCrawlIssue[] }>> {
  const l = await linked(sql, userId, projectId, 'bing-webmaster');
  if (isResult(l)) return l;
  return guarded(sql, 'bing-webmaster', l, async () => {
    const scope = { provider: 'bing-webmaster', workspace: l.workspaceId, connection: l.connectionId, property: l.property, resource: 'crawl', params: {} };
    const cached = await privateCacheGet<{ stats: BingCrawlDay[]; issues: BingCrawlIssue[] }>(scope);
    if (cached) return cached;
    const key = (await connectionSecret(sql, l.connectionId)).secret;
    await spend('bing-webmaster', l.connectionId, 2);
    const [stats, issues] = await Promise.all([crawlStats(fetcher, key, l.property), crawlIssues(fetcher, key, l.property)]);
    const r = { stats, issues: issues.slice(0, 5000) };
    await privateCacheSet(scope, r, 6 * 3600);
    return r;
  });
}

/* ---------- Reading imported data ---------- */

export interface PerformanceSummary {
  source: string; property: string | null; importedAt: string | null; from: string | null; to: string | null;
  daily: { day: string; clicks: number; impressions: number; position: number | null }[];
  pages: { page: string; clicks: number; impressions: number; position: number | null }[];
  queries: { query: string; clicks: number; impressions: number; position: number | null }[];
}

export async function performanceSummary(sql: Sql, userId: string, projectId: string, source: 'google-search-console' | 'google-search-console-csv' | 'bing-webmaster-tools', days = 90): Promise<PerformanceSummary> {
  await requireProject(sql, userId, projectId);
  const [meta] = await sql`SELECT max(imported_at) AS imported, max(day)::text AS last, min(day)::text AS first, max(property) AS property FROM search_performance_daily WHERE project_id = ${projectId} AND source = ${source}`;
  const empty = { source, property: null, importedAt: null, from: null, to: null, daily: [], pages: [], queries: [] };
  if (!meta?.last) return empty;
  const to = new Date(`${meta.last}T00:00:00Z`), from = new Date(to.getTime() - (days - 1) * 86_400_000);
  const pos = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10);
  const daily = await sql`SELECT day::text AS day, clicks, impressions, position FROM search_performance_daily WHERE project_id = ${projectId} AND source = ${source} AND query = '' AND page = '' AND day >= ${from} ORDER BY day`;
  const pages = await sql`SELECT page, sum(clicks)::int AS clicks, sum(impressions)::int AS impressions, sum(position * impressions) / nullif(sum(impressions), 0) AS position
    FROM search_performance_daily WHERE project_id = ${projectId} AND source = ${source} AND page <> '' AND day >= ${from} GROUP BY page ORDER BY clicks DESC, impressions DESC LIMIT 1000`;
  const queries = await sql`SELECT query, sum(clicks)::int AS clicks, sum(impressions)::int AS impressions, sum(position * impressions) / nullif(sum(impressions), 0) AS position
    FROM search_performance_daily WHERE project_id = ${projectId} AND source = ${source} AND query <> '' AND day >= ${from} GROUP BY query ORDER BY clicks DESC, impressions DESC LIMIT 1000`;
  return {
    source, property: (meta.property as string) ?? null, importedAt: meta.imported ? iso(meta.imported) : null, from: from.toISOString().slice(0, 10), to: iso(meta.last).slice(0, 10),
    daily: daily.map((r) => ({ day: r.day as string, clicks: r.clicks as number, impressions: r.impressions as number, position: pos(r.position) })),
    pages: pages.map((r) => ({ page: r.page as string, clicks: r.clicks as number, impressions: r.impressions as number, position: pos(r.position) })),
    queries: queries.map((r) => ({ query: r.query as string, clicks: r.clicks as number, impressions: r.impressions as number, position: pos(r.position) })),
  };
}

export interface AnalyticsSummary {
  property: string | null; importedAt: string | null; from: string | null; to: string | null;
  daily: { day: string; sessions: number; engaged: number; keyEvents: number }[];
  pages: { page: string; sessions: number; engaged: number; keyEvents: number; revenue: number }[];
  channels: { channel: string; sessions: number; keyEvents: number }[];
}

export async function analyticsSummary(sql: Sql, userId: string, projectId: string, days = 90): Promise<AnalyticsSummary> {
  await requireProject(sql, userId, projectId);
  const [meta] = await sql`SELECT max(imported_at) AS imported, max(day)::text AS last, max(property) AS property FROM analytics_daily WHERE project_id = ${projectId}`;
  if (!meta?.last) return { property: null, importedAt: null, from: null, to: null, daily: [], pages: [], channels: [] };
  const to = new Date(`${meta.last}T00:00:00Z`), from = new Date(to.getTime() - (days - 1) * 86_400_000);
  const daily = await sql`SELECT day::text AS day, sum(sessions)::int AS sessions, sum(engaged_sessions)::int AS engaged, sum(key_events)::float AS key_events FROM analytics_daily WHERE project_id = ${projectId} AND page_path = '' AND day >= ${from} GROUP BY day ORDER BY day`;
  const pages = await sql`SELECT page_path, sum(sessions)::int AS sessions, sum(engaged_sessions)::int AS engaged, sum(key_events)::float AS key_events, sum(revenue)::float AS revenue FROM analytics_daily WHERE project_id = ${projectId} AND page_path <> '' AND day >= ${from} GROUP BY page_path ORDER BY sessions DESC LIMIT 1000`;
  const channels = await sql`SELECT channel, sum(sessions)::int AS sessions, sum(key_events)::float AS key_events FROM analytics_daily WHERE project_id = ${projectId} AND channel <> '' AND day >= ${from} GROUP BY channel ORDER BY sessions DESC`;
  return {
    property: (meta.property as string) ?? null, importedAt: iso(meta.imported), from: from.toISOString().slice(0, 10), to: iso(meta.last).slice(0, 10),
    daily: daily.map((r) => ({ day: r.day as string, sessions: r.sessions as number, engaged: r.engaged as number, keyEvents: Number(r.key_events) })),
    pages: pages.map((r) => ({ page: r.page_path as string, sessions: r.sessions as number, engaged: r.engaged as number, keyEvents: Number(r.key_events), revenue: Number(r.revenue) })),
    channels: channels.map((r) => ({ channel: r.channel as string, sessions: r.sessions as number, keyEvents: Number(r.key_events) })),
  };
}

/* ---------- Public analytics implementation audit ---------- */


export interface TagAuditResult { pages: (TagFindings & { status: number | null; error?: string })[]; issues: TagIssue[]; expected: string | null; expectedSource: ProviderResult<null>['state'] | null }

/** Checks the start page, priority pages and the most linked crawled pages (at most 12), using public HTML only. */
export async function tagAudit(sql: Sql, userId: string, projectId: string, fetcher: Fetcher = fetch): Promise<TagAuditResult> {
  const project = await getProject(sql, userId, projectId);
  const list = [project.startUrl, ...project.settings.priorityPages];
  const [crawl] = await sql`SELECT id FROM crawl_runs WHERE project_id = ${projectId} AND state NOT IN ('queued', 'running', 'paused', 'cancelled', 'failed') ORDER BY coalesce(completed_at, created_at) DESC LIMIT 1`;
  if (crawl) for (const r of await sql`SELECT url FROM crawl_urls WHERE crawl_id = ${crawl.id} AND observed AND status = 200 AND indexable ORDER BY inlinks DESC NULLS LAST LIMIT 12`) list.push(r.url as string);
  const urls = [...new Set(list.map((u) => urlKey(u)).filter((u): u is string => !!u))].slice(0, 12);
  const pages: TagAuditResult['pages'] = [];
  for (const url of urls) {
    try {
      const r = await fetchHtml(url, 12_000);
      pages.push({ ...scanTags(r.status === 200 ? r.html : '', r.finalUrl || url), status: r.status });
    } catch (e) {
      pages.push({ ...scanTags('', url), status: null, error: e instanceof Error ? e.message : 'fetch failed' });
    }
  }
  // The linked GA4 property's web stream, when a connection exists (optional; never required).
  let expected: string | null = null, expectedSource: TagAuditResult['expectedSource'] = null;
  const l = await linked(sql, userId, projectId, 'google-analytics');
  if (!isResult(l)) {
    try {
      const s = await googleApi<{ dataStreams?: { type?: string; webStreamData?: { defaultUri?: string; measurementId?: string } }[] }>(fetcher, `https://analyticsadmin.googleapis.com/v1beta/${l.property}/dataStreams?pageSize=50`, await googleAccess(sql, l.connectionId, fetcher));
      const host = new URL(project.startUrl).hostname.replace(/^www\./, '');
      const stream = (s.dataStreams ?? []).find((d) => d.type === 'WEB_DATA_STREAM' && d.webStreamData?.defaultUri && d.webStreamData.defaultUri.replace(/^https?:\/\//, '').replace(/^www\./, '').startsWith(host));
      expected = stream?.webStreamData?.measurementId ?? null; expectedSource = 'success';
    } catch (e) { expectedSource = e instanceof ProviderError ? e.state : 'error'; }
  } else expectedSource = l.state as TagAuditResult['expectedSource'];
  const ok = pages.filter((p) => p.status === 200);
  return { pages, issues: tagIssues(ok, expected), expected, expectedSource };
}

/* ---------- Search Console CSV import (Performance export: "Pages" or "Queries") ---------- */

/** Parses the CSV export of the Performance report (one table, English or other headers in the same order). */
export function parseGscCsv(text: string): { kind: 'page' | 'query'; rows: { key: string; clicks: number; impressions: number; position: number | null }[] } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) throw new ProviderError('error', 'The file has no rows.');
  const split = (l: string) => { const out: string[] = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const c = l[i]; if (q) { if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out; };
  const head = split(lines[0]).map((h) => h.trim().toLowerCase());
  if (head.length < 5) throw new ProviderError('error', 'Expected the columns of a Search Console Performance export: page or query, clicks, impressions, CTR, position.');
  const first = split(lines[1])[0] ?? '';
  const kind: 'page' | 'query' = /page|seite|url/.test(head[0]) || /^https?:\/\//i.test(first) ? 'page' : 'query';
  const num = (s: string) => Number(String(s).replace(/[%\s]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.'));
  const rows = lines.slice(1, 200_001).map(split).filter((c) => c.length >= 5 && c[0]).map((c) => ({ key: c[0].slice(0, 2000), clicks: Math.round(num(c[1])) || 0, impressions: Math.round(num(c[2])) || 0, position: Number.isFinite(num(c[4])) && num(c[4]) > 0 ? num(c[4]) : null }));
  return { kind, rows };
}

export async function importSearchConsoleCsv(sql: Sql, userId: string, projectId: string, csv: string, range: { startDate: string; endDate: string }): Promise<ImportSummary> {
  await requireProject(sql, userId, projectId, 'editor');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(range.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(range.endDate) || range.startDate > range.endDate) throw new ProviderError('error', 'Give the date range the export covers.');
  const { kind, rows } = parseGscCsv(csv);
  const property = `csv:${range.startDate}..${range.endDate}`;
  // The export is a total for the whole range: stored on its last day, under a separate source.
  const stored: [string, string, string, number, number, number | null][] = rows.map((r) => [range.endDate, kind === 'query' ? r.key.slice(0, 500) : '', kind === 'page' ? urlKey(r.key) ?? r.key : '', r.clicks, r.impressions, r.position]);
  await sql.begin(async (tx) => {
    await tx`DELETE FROM search_performance_daily WHERE project_id = ${projectId} AND source = 'google-search-console-csv' AND ${kind === 'page' ? tx`page <> ''` : tx`query <> ''`}`;
    for (let i = 0; i < stored.length; i += 2000) {
      const chunk = stored.slice(i, i + 2000).map(([day, query, page, clicks, impressions, position]) => ({ project_id: projectId, source: 'google-search-console-csv', property, day, query, page, clicks, impressions, position }));
      await tx`INSERT INTO search_performance_daily ${tx(chunk, 'project_id', 'source', 'property', 'day', 'query', 'page', 'clicks', 'impressions', 'position')}
        ON CONFLICT (project_id, source, property, day, search_type, query, page, country, device) DO UPDATE SET clicks = EXCLUDED.clicks, impressions = EXCLUDED.impressions, position = EXCLUDED.position, imported_at = now()`;
    }
  });
  return { from: range.startDate, to: range.endDate, rows: rows.length, truncated: false, note: `Imported ${rows.length} ${kind === 'page' ? 'pages' : 'queries'} as totals for ${range.startDate} – ${range.endDate}. A CSV has no daily values, so it is not used for trends.` };
}
