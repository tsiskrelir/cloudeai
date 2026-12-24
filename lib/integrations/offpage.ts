// lib/integrations/offpage.ts
//
// Backlinks, tracked keywords and competitors of a project. Provider calls
// (DataForSEO, SerpApi) run only when a user asks, use the connection linked
// to the project (whose owner pays for it), and count against a daily budget
// per connection. Nothing here runs on a schedule. Competitor data is only
// what is public: their positions in the same result pages and their public
// backlink summary; never anyone's Search Console, Analytics or Bing data.
import type { Sql } from '../db/client';
import { getProject, InputError } from '../db/projects';
import { requireProject } from '../db/authz';
import { connectionSecret } from './connections';
import { linked, isResult, guarded } from './service';
import { spend } from './quotas';
import { urlKey } from './normalization';
import { ok, fail, toResult, ProviderError, type ProviderResult } from './providerTypes';
import type { Fetcher } from './google/http';
import { parseCredentials, backlinkSummary, backlinkList, dfsSerp, domainIntersection, type LinkGapDomain, type DfsSummary, type SerpPage, type SerpQuery } from './dataforseo/client';
import { serpapiSearch } from './serp/serpapi';
import { rankOf, compactResults, bareHost, hostMatches, type StoredResult } from './serp/rank';
import { parseBacklinkCsv, type BacklinkRow } from './backlinks/csv';
import { analyseBacklinks, type BacklinkAnalysis, type CrawlState } from './backlinks/analysis';
import { privateCacheGet, privateCacheSet } from './privateCache';

const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const dayIso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const siteDomain = (startUrl: string) => new URL(startUrl).hostname.replace(/^www\./, '').toLowerCase();

/* ================================================================ backlinks */

export interface SnapshotInfo { id: string; source: string; origin: 'api' | 'csv'; label: string | null; fetchedAt: string; totals: Record<string, unknown>; cost: number | null; metricName: string | null; links: number }

async function storeSnapshot(sql: Sql, projectId: string, userId: string, s: { source: string; origin: 'api' | 'csv'; label: string | null; totals: Record<string, unknown>; cost: number | null; metricName: string | null; connectionId: string | null }, rows: BacklinkRow[]): Promise<string> {
  return sql.begin(async (tx) => {
    const [snap] = await tx`INSERT INTO backlink_snapshots (project_id, source, origin, totals, label, connection_id, created_by, cost, metric_name)
      VALUES (${projectId}, ${s.source}, ${s.origin}, ${tx.json(s.totals as never)}, ${s.label}, ${s.connectionId}, ${userId}, ${s.cost}, ${s.metricName}) RETURNING id`;
    for (let i = 0; i < rows.length; i += 2000) {
      const chunk = rows.slice(i, i + 2000).map((r) => ({ snapshot_id: snap.id as string, source_url: r.sourceUrl, target_url: r.targetUrl, anchor: r.anchor, rel: r.rel, link_type: r.linkType, first_seen: r.firstSeen, last_seen: r.lastSeen, lost: r.lost, source_metric: r.sourceMetric }));
      await tx`INSERT INTO backlinks ${tx(chunk, 'snapshot_id', 'source_url', 'target_url', 'anchor', 'rel', 'link_type', 'first_seen', 'last_seen', 'lost', 'source_metric')}`;
    }
    return snap.id as string;
  });
}

export async function listSnapshots(sql: Sql, userId: string, projectId: string): Promise<SnapshotInfo[]> {
  await requireProject(sql, userId, projectId);
  const rows = await sql`SELECT s.id, s.source, s.origin, s.label, s.fetched_at, s.totals, s.cost, s.metric_name, (SELECT count(*)::int FROM backlinks b WHERE b.snapshot_id = s.id) AS links
    FROM backlink_snapshots s WHERE s.project_id = ${projectId} ORDER BY s.fetched_at DESC LIMIT 50`;
  return rows.map((r) => ({ id: r.id as string, source: r.source as string, origin: r.origin as 'api' | 'csv', label: (r.label as string) ?? null, fetchedAt: iso(r.fetched_at)!, totals: r.totals as Record<string, unknown>, cost: r.cost == null ? null : Number(r.cost), metricName: (r.metric_name as string) ?? null, links: Number(r.links) }));
}

export async function deleteSnapshot(sql: Sql, userId: string, projectId: string, snapshotId: string): Promise<void> {
  await requireProject(sql, userId, projectId, 'editor');
  await sql`DELETE FROM backlink_snapshots WHERE id = ${snapshotId} AND project_id = ${projectId}`;
}

export async function importBacklinksCsv(sql: Sql, userId: string, projectId: string, csv: string, label: string | null): Promise<{ snapshotId: string; links: number; skipped: number; truncated: boolean; metricName: string | null }> {
  await requireProject(sql, userId, projectId, 'editor');
  let parsed;
  try { parsed = parseBacklinkCsv(csv); } catch (e) { throw new InputError(e instanceof Error ? e.message : 'The file could not be read.'); }
  if (!parsed.rows.length) throw new InputError('No row with a linking page URL was found.');
  const source = guessTool(parsed.columns);
  const snapshotId = await storeSnapshot(sql, projectId, userId, { source, origin: 'csv', label: label?.slice(0, 120) || null, totals: { rows: parsed.rows.length, skipped: parsed.skipped, truncated: parsed.truncated }, cost: null, metricName: parsed.metricName, connectionId: null }, parsed.rows);
  return { snapshotId, links: parsed.rows.length, skipped: parsed.skipped, truncated: parsed.truncated, metricName: parsed.metricName };
}

/** The tool an export probably came from, by its column names (only a label). */
export function guessTool(columns: string[]): string {
  const c = columns.join('|').toLowerCase();
  if (/referring page url|domain rating|url rating/.test(c)) return 'ahrefs-csv';
  if (/page ascore|authority score/.test(c)) return 'semrush-csv';
  if (/trust flow|citation flow|flag no follow/.test(c)) return 'majestic-csv';
  if (/domain authority|page authority|spam score/.test(c)) return 'moz-csv';
  if (/url_from|domain_from_rank/.test(c)) return 'dataforseo-csv';
  if (/linking page|last crawled/.test(c)) return 'search-console-csv';
  return 'csv-import';
}

const fromDfs = (b: { url_from: string; url_to: string; anchor?: string | null; dofollow?: boolean; item_type?: string; attributes?: string[] | null; first_seen?: string | null; last_seen?: string | null; is_lost?: boolean; domain_from_rank?: number | null; alt?: string | null }): BacklinkRow => ({
  sourceUrl: b.url_from.slice(0, 2000), targetUrl: (b.url_to ?? '').slice(0, 2000), anchor: (b.anchor ?? b.alt ?? '').slice(0, 500),
  rel: b.dofollow === false ? ((b.attributes ?? []).filter((a) => ['nofollow', 'ugc', 'sponsored'].includes(a)).join(' ') || 'nofollow') : '',
  linkType: b.item_type === 'image' ? 'image' : b.item_type === 'redirect' ? 'redirect' : b.item_type === 'canonical' ? 'canonical' : b.item_type === 'anchor' || !b.item_type ? 'text' : 'other',
  firstSeen: b.first_seen ? b.first_seen.slice(0, 10) : null, lastSeen: b.last_seen ? b.last_seen.slice(0, 10) : null, lost: !!b.is_lost, sourceMetric: b.domain_from_rank ?? null,
});

export const MAX_API_BACKLINKS = 5000;

/** Fetches the summary and up to `max` backlinks from DataForSEO into a new snapshot. */
export async function importBacklinksApi(sql: Sql, userId: string, projectId: string, max = 1000, fetcher: Fetcher = fetch): Promise<ProviderResult<{ snapshotId: string; links: number; total: number; cost: number; summary: DfsSummary }>> {
  await requireProject(sql, userId, projectId, 'editor');
  const l = await linked(sql, userId, projectId, 'dataforseo');
  if (isResult(l)) return l;
  const limit = Math.max(100, Math.min(MAX_API_BACKLINKS, Math.round(max)));
  return guarded(sql, 'dataforseo', l, async () => {
    const creds = parseCredentials((await connectionSecret(sql, l.connectionId)).secret);
    await spend('dataforseo', l.connectionId);
    const { summary, cost: c1 } = await backlinkSummary(fetcher, creds, l.property);
    const list = await backlinkList(fetcher, creds, l.property, limit, () => spend('dataforseo', l.connectionId));
    const rows = list.items.filter((b) => b.url_from).map(fromDfs);
    const cost = Math.round((c1 + list.cost) * 1e6) / 1e6;
    const snapshotId = await storeSnapshot(sql, projectId, userId, { source: 'dataforseo', origin: 'api', label: null, totals: { summary, total: list.total, fetched: rows.length, truncated: list.total > rows.length }, cost, metricName: 'DataForSEO domain rank (0–100)', connectionId: l.connectionId }, rows);
    return { snapshotId, links: rows.length, total: list.total, cost, summary };
  });
}

async function snapshotRows(sql: Sql, snapshotId: string): Promise<BacklinkRow[]> {
  const rows = await sql`SELECT source_url, target_url, anchor, rel, link_type, first_seen, last_seen, lost, source_metric FROM backlinks WHERE snapshot_id = ${snapshotId} LIMIT 200000`;
  return rows.map((r) => ({ sourceUrl: r.source_url as string, targetUrl: r.target_url as string, anchor: r.anchor as string, rel: r.rel as string, linkType: (r.link_type as BacklinkRow['linkType']) ?? 'text', firstSeen: dayIso(r.first_seen), lastSeen: dayIso(r.last_seen), lost: !!r.lost, sourceMetric: r.source_metric == null ? null : Number(r.source_metric) }));
}

/** Status of the project's URLs in its latest finished crawl, for links to broken or redirected pages. */
async function latestCrawlStates(sql: Sql, projectId: string): Promise<{ crawlId: string | null; states: Map<string, CrawlState> }> {
  const [c] = await sql`SELECT id FROM crawl_runs WHERE project_id = ${projectId} AND state IN ('complete', 'truncated', 'partially-failed', 'interrupted') ORDER BY created_at DESC LIMIT 1`;
  const states = new Map<string, CrawlState>();
  if (!c) return { crawlId: null, states };
  const rows = await sql`SELECT url, status, indexable, indexability_reason, final_url, redirect_hops FROM crawl_urls WHERE crawl_id = ${c.id} AND observed`;
  for (const r of rows) states.set(urlKey(r.url as string) ?? (r.url as string), { status: Number(r.status), indexable: !!r.indexable, reason: (r.indexability_reason as string) ?? null, redirectTo: Number(r.redirect_hops) > 0 ? (r.final_url as string) : null });
  return { crawlId: c.id as string, states };
}

export interface BacklinkReport {
  snapshots: SnapshotInfo[];
  snapshot: SnapshotInfo | null;
  previous: SnapshotInfo | null;
  crawlCompared: boolean;
  analysis: (Omit<BacklinkAnalysis, 'changes'> & { changes: Omit<BacklinkAnalysis['changes'], 'newLinks' | 'lostLinks'> & { newLinks: BacklinkRow[]; lostLinks: BacklinkRow[]; newCount: number; lostCount: number } }) | null;
}

export async function backlinkReport(sql: Sql, userId: string, projectId: string, snapshotId?: string | null): Promise<BacklinkReport> {
  const project = await getProject(sql, userId, projectId);
  const snaps = await listSnapshots(sql, userId, projectId);
  const snapshot = (snapshotId ? snaps.find((s) => s.id === snapshotId) : snaps[0]) ?? null;
  if (!snapshot) return { snapshots: snaps, snapshot: null, previous: null, crawlCompared: false, analysis: null };
  // The previous snapshot from the same source: only like is compared with like.
  const previous = snaps.find((s) => s.source === snapshot.source && s.fetchedAt < snapshot.fetchedAt) ?? null;
  const [rows, prevRows, crawl, kw] = await Promise.all([
    snapshotRows(sql, snapshot.id), previous ? snapshotRows(sql, previous.id) : Promise.resolve(null), latestCrawlStates(sql, projectId),
    sql`SELECT keyword FROM tracked_keywords WHERE project_id = ${projectId}`,
  ]);
  const a = analyseBacklinks(rows, { domain: siteDomain(project.startUrl), brand: project.settings.brandedTerms, keywords: kw.map((k) => k.keyword as string), crawl: crawl.states, previous: prevRows });
  return {
    snapshots: snaps, snapshot, previous, crawlCompared: !!crawl.crawlId,
    analysis: { ...a, domains: a.domains.slice(0, 2000), anchors: a.anchors.slice(0, 1000), targets: a.targets.slice(0, 2000), changes: { ...a.changes, newLinks: a.changes.newLinks.slice(0, 1000), lostLinks: a.changes.lostLinks.slice(0, 1000), newCount: a.changes.newLinks.length, lostCount: a.changes.lostLinks.length } },
  };
}

/** All links of a snapshot, for the CSV export. */
export async function snapshotExport(sql: Sql, userId: string, projectId: string, snapshotId: string): Promise<BacklinkRow[]> {
  await requireProject(sql, userId, projectId);
  const [s] = await sql`SELECT 1 FROM backlink_snapshots WHERE id = ${snapshotId} AND project_id = ${projectId}`;
  if (!s) throw new InputError('Snapshot not found');
  return snapshotRows(sql, snapshotId);
}

/* ================================================================ keywords */

export interface TrackedKeyword {
  id: string; keyword: string; country: string; language: string; location: string; device: 'desktop' | 'mobile'; branded: boolean; targetUrl: string | null;
  latest: { position: number | null; url: string | null; checkedAt: string; provider: string; features: string[]; error: string | null } | null;
  previous: { position: number | null; checkedAt: string } | null;
  /** Average Search Console position over the last 28 days of imported data (weighted by impressions). */
  gsc: { position: number; clicks: number; impressions: number; source: string } | null;
  competitors: Record<string, number | null>;
  history: { checkedAt: string; position: number | null }[];
}

export const MAX_KEYWORDS = 500;

const cleanCode = (v: unknown, len: number) => (typeof v === 'string' && new RegExp(`^[a-z]{${len}}$`, 'i').test(v.trim()) ? v.trim().toLowerCase() : '');

export async function addKeywords(sql: Sql, userId: string, projectId: string, items: unknown): Promise<{ added: number }> {
  await requireProject(sql, userId, projectId, 'editor');
  const project = await getProject(sql, userId, projectId);
  if (!Array.isArray(items) || !items.length) throw new InputError('Give at least one keyword.');
  const brand = project.settings.brandedTerms.map((b) => b.toLowerCase()).filter(Boolean);
  const rows = items.slice(0, MAX_KEYWORDS).map((x) => {
    const o = (x && typeof x === 'object' ? x : { keyword: x }) as Record<string, unknown>;
    const keyword = String(o.keyword ?? '').trim().replace(/\s+/g, ' ').slice(0, 200);
    return { project_id: projectId, keyword, country: cleanCode(o.country, 2), language: cleanCode(o.language, 2), location: String(o.location ?? '').trim().slice(0, 200), device: o.device === 'mobile' ? 'mobile' : 'desktop', branded: brand.some((b) => keyword.toLowerCase().includes(b)), target_url: typeof o.targetUrl === 'string' && /^https?:\/\//.test(o.targetUrl) ? o.targetUrl.slice(0, 2000) : null };
  }).filter((r) => r.keyword);
  if (!rows.length) throw new InputError('Give at least one keyword.');
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM tracked_keywords WHERE project_id = ${projectId}`;
  if (Number(n) + rows.length > MAX_KEYWORDS) throw new InputError(`A project can track at most ${MAX_KEYWORDS} keywords (${n} now).`);
  const res = await sql`INSERT INTO tracked_keywords ${sql(rows, 'project_id', 'keyword', 'country', 'language', 'location', 'device', 'branded', 'target_url')} ON CONFLICT DO NOTHING RETURNING id`;
  return { added: res.length };
}

export async function removeKeywords(sql: Sql, userId: string, projectId: string, ids: string[]): Promise<void> {
  await requireProject(sql, userId, projectId, 'editor');
  if (ids.length) await sql`DELETE FROM tracked_keywords WHERE project_id = ${projectId} AND id = ANY(${ids}::uuid[])`;
}

export async function listKeywords(sql: Sql, userId: string, projectId: string): Promise<{ keywords: TrackedKeyword[]; competitors: { id: string; domain: string; label: string | null }[]; domain: string }> {
  const project = await getProject(sql, userId, projectId);
  const domain = siteDomain(project.startUrl);
  const competitors = await listCompetitors(sql, userId, projectId);
  const kws = await sql`SELECT id, keyword, country, language, location, device, branded, target_url FROM tracked_keywords WHERE project_id = ${projectId} ORDER BY keyword, country, device`;
  if (!kws.length) return { keywords: [], competitors, domain };
  const ids = kws.map((k) => k.id as string);
  const checks = await sql`SELECT tracked_keyword_id, provider, checked_at, position, url, serp_features, results, error FROM (
      SELECT *, row_number() OVER (PARTITION BY tracked_keyword_id ORDER BY checked_at DESC) AS n FROM keyword_rankings WHERE tracked_keyword_id = ANY(${ids}::uuid[])) x
    WHERE n <= 30 ORDER BY checked_at DESC`;
  const gsc = await sql`SELECT lower(query) AS q, sum(clicks)::int AS clicks, sum(impressions)::int AS impressions, sum(position * impressions) / nullif(sum(impressions), 0) AS pos, min(source) AS source
    FROM search_performance_daily WHERE project_id = ${projectId} AND query <> '' AND source IN ('google-search-console', 'google-search-console-csv')
      AND day >= (SELECT max(day) - 27 FROM search_performance_daily WHERE project_id = ${projectId} AND query <> '')
      AND lower(query) = ANY(${kws.map((k) => (k.keyword as string).toLowerCase())}::text[])
    GROUP BY lower(query)`;
  const gscOf = new Map(gsc.map((g) => [g.q as string, g]));
  const byKw = new Map<string, typeof checks>();
  for (const c of checks) { const k = c.tracked_keyword_id as string; (byKw.get(k) ?? byKw.set(k, [] as unknown as typeof checks).get(k)!).push(c); }
  return {
    domain, competitors,
    keywords: kws.map((k) => {
      const cs = byKw.get(k.id as string) ?? [];
      const ok = cs.filter((c) => !c.error);
      const latest = cs[0];
      const results = (ok[0]?.results as StoredResult[] | null) ?? null;
      const g = gscOf.get((k.keyword as string).toLowerCase());
      return {
        id: k.id as string, keyword: k.keyword as string, country: k.country as string, language: k.language as string, location: k.location as string, device: k.device as 'desktop' | 'mobile', branded: !!k.branded, targetUrl: (k.target_url as string) ?? null,
        latest: latest ? { position: latest.position == null ? null : Number(latest.position), url: (latest.url as string) ?? null, checkedAt: iso(latest.checked_at)!, provider: latest.provider as string, features: (latest.serp_features as string[]) ?? [], error: (latest.error as string) ?? null } : null,
        previous: ok[1] ? { position: ok[1].position == null ? null : Number(ok[1].position), checkedAt: iso(ok[1].checked_at)! } : null,
        gsc: g && g.pos != null ? { position: Math.round(Number(g.pos) * 10) / 10, clicks: Number(g.clicks), impressions: Number(g.impressions), source: g.source as string } : null,
        competitors: Object.fromEntries(competitors.map((c) => [c.domain, results ? rankOf(results.map((r) => ({ ...r, title: '' })), c.domain)?.position ?? null : null])),
        history: ok.slice(0, 30).reverse().map((c) => ({ checkedAt: iso(c.checked_at)!, position: c.position == null ? null : Number(c.position) })),
      };
    }),
  };
}

export const MAX_CHECK_BATCH = 10;

/**
 * Checks up to MAX_CHECK_BATCH keywords with the linked provider (SerpApi
 * preferred when both are linked, or as asked). Each keyword costs at least
 * one request against the connection's daily budget; SerpApi stops paging
 * once the site is found. Returns per-keyword outcomes; stops at the first
 * credential or quota error.
 */
export async function checkRankings(sql: Sql, userId: string, projectId: string, opts: { ids?: string[]; provider?: 'serpapi' | 'dataforseo'; pages?: number }, fetcher: Fetcher = fetch): Promise<ProviderResult<{ checked: number; failed: number; remaining: number; cost: number; provider: string }>> {
  await requireProject(sql, userId, projectId, 'editor');
  const project = await getProject(sql, userId, projectId);
  const domain = siteDomain(project.startUrl);
  const order: ('serpapi' | 'dataforseo')[] = opts.provider ? [opts.provider] : ['serpapi', 'dataforseo'];
  let l: Awaited<ReturnType<typeof linked>> | null = null, provider: 'serpapi' | 'dataforseo' = order[0];
  for (const p of order) { const x = await linked(sql, userId, projectId, p); if (!isResult(x)) { l = x; provider = p; break; } l = l ?? x; }
  if (!l || isResult(l)) return fail('serpapi', 'not_connected', 'No rank-tracking provider is linked to this project. Add a SerpApi key or a DataForSEO login under Connections and link it to the project.');
  const link = l;
  const all = await sql`SELECT id, keyword, country, language, location, device FROM tracked_keywords WHERE project_id = ${projectId} ${opts.ids?.length ? sql`AND id = ANY(${opts.ids}::uuid[])` : sql``} ORDER BY keyword`;
  const batch = all.slice(0, MAX_CHECK_BATCH);
  return guarded(sql, provider, link, async () => {
    const secret = (await connectionSecret(sql, link.connectionId)).secret;
    let checked = 0, failed = 0, cost = 0;
    for (const k of batch) {
      const q: SerpQuery = { keyword: k.keyword as string, country: k.country as string, language: k.language as string, location: k.location as string, device: k.device as 'desktop' | 'mobile' };
      let page: SerpPage;
      try {
        if (provider === 'dataforseo') { await spend('dataforseo', link.connectionId); page = await dfsSerp(fetcher, parseCredentials(secret), q); }
        else page = await serpapiSearch(fetcher, secret, q, { pages: Math.max(1, Math.min(10, opts.pages ?? 3)), beforeEach: () => spend('serpapi', link.connectionId), stopWhen: (items) => !!rankOf(items, domain) });
      } catch (e) {
        if (e instanceof ProviderError && ['not_authorised', 'quota_exhausted'].includes(e.state)) throw e;
        failed++;
        await sql`INSERT INTO keyword_rankings (tracked_keyword_id, provider, position, error, checked_by) VALUES (${k.id}, ${provider}, ${null}, ${e instanceof Error ? e.message.slice(0, 300) : 'failed'}, ${userId})`;
        continue;
      }
      const r = rankOf(page.items, domain);
      cost += page.cost;
      await sql`INSERT INTO keyword_rankings (tracked_keyword_id, provider, position, url, serp_features, results, cost, checked_by)
        VALUES (${k.id}, ${provider}, ${r?.position ?? null}, ${r?.url ?? null}, ${sql.json(page.features as never)}, ${sql.json(compactResults(page.items) as never)}, ${page.cost || null}, ${userId})`;
      checked++;
    }
    return { checked, failed, remaining: all.length - batch.length, cost: Math.round(cost * 1e6) / 1e6, provider };
  });
}

/* ================================================================ competitors */

export async function listCompetitors(sql: Sql, userId: string, projectId: string): Promise<{ id: string; domain: string; label: string | null }[]> {
  await requireProject(sql, userId, projectId);
  const rows = await sql`SELECT id, domain, label FROM competitors WHERE project_id = ${projectId} ORDER BY domain`;
  return rows.map((r) => ({ id: r.id as string, domain: r.domain as string, label: (r.label as string) ?? null }));
}

export function cleanDomain(v: unknown): string {
  const s = String(v ?? '').trim().toLowerCase();
  let host = s;
  try { host = new URL(/^https?:\/\//.test(s) ? s : `https://${s}`).hostname; } catch { throw new InputError('Enter a domain, e.g. example.com'); }
  host = bareHost(host);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || host.length > 253) throw new InputError('Enter a domain, e.g. example.com');
  return host;
}

export const MAX_COMPETITORS = 20;

export async function addCompetitor(sql: Sql, userId: string, projectId: string, domain: unknown, label: unknown): Promise<void> {
  await requireProject(sql, userId, projectId, 'editor');
  const d = cleanDomain(domain);
  const project = await getProject(sql, userId, projectId);
  if (hostMatches(d, siteDomain(project.startUrl))) throw new InputError('That is the project’s own domain.');
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM competitors WHERE project_id = ${projectId}`;
  if (Number(n) >= MAX_COMPETITORS) throw new InputError(`At most ${MAX_COMPETITORS} competitors per project.`);
  await sql`INSERT INTO competitors (project_id, domain, label) VALUES (${projectId}, ${d}, ${typeof label === 'string' && label.trim() ? label.trim().slice(0, 80) : null}) ON CONFLICT (project_id, domain) DO NOTHING`;
}

export async function removeCompetitor(sql: Sql, userId: string, projectId: string, id: string): Promise<void> {
  await requireProject(sql, userId, projectId, 'editor');
  await sql`DELETE FROM competitors WHERE id = ${id} AND project_id = ${projectId}`;
}

/** Generic organic click-through by position (estimate, not measured data). */
export const CTR_CURVE = [0, 0.28, 0.15, 0.1, 0.07, 0.05, 0.04, 0.03, 0.025, 0.02, 0.018];
const ctrAt = (p: number | null) => (p == null ? 0 : p <= 10 ? CTR_CURVE[p] : p <= 20 ? 0.01 : 0);

export interface CompetitorRow { domain: string; own: boolean; label: string | null; keywords: number; ranked: number; top3: number; top10: number; avgPosition: number | null; visibility: number }

/** Positions of the site and its competitors in the latest successful check of every tracked keyword. */
export function competitorTable(latest: { results: StoredResult[] }[], own: string, competitors: { domain: string; label: string | null }[]): { rows: CompetitorRow[]; suggestions: { domain: string; keywords: number; top10: number }[] } {
  const all = [{ domain: own, label: null, own: true }, ...competitors.map((c) => ({ ...c, own: false }))];
  const rows = all.map((c) => {
    const pos = latest.map((l) => rankOf(l.results.map((r) => ({ ...r, title: '' })), c.domain)?.position ?? null);
    const ranked = pos.filter((p): p is number => p != null);
    return { domain: c.domain, own: c.own, label: c.label, keywords: latest.length, ranked: ranked.length, top3: ranked.filter((p) => p <= 3).length, top10: ranked.filter((p) => p <= 10).length, avgPosition: ranked.length ? Math.round((ranked.reduce((a, b) => a + b, 0) / ranked.length) * 10) / 10 : null, visibility: latest.length ? Math.round((pos.reduce<number>((s, p) => s + ctrAt(p), 0) / (latest.length * CTR_CURVE[1])) * 1000) / 10 : 0 };
  });
  // Domains that appear often in the top 10 and are neither the site nor a listed competitor.
  const known = all.map((c) => c.domain);
  const seen = new Map<string, { keywords: number; top10: number }>();
  for (const l of latest) {
    const doms = new Set(l.results.filter((r) => r.position <= 10).map((r) => bareHost(r.domain)));
    for (const d of doms) if (!known.some((k) => hostMatches(d, k))) { const e = seen.get(d) ?? { keywords: 0, top10: 0 }; e.keywords++; e.top10++; seen.set(d, e); }
  }
  const minShare = Math.max(2, Math.ceil(latest.length * 0.2));
  const suggestions = [...seen].map(([domain, e]) => ({ domain, ...e })).filter((s) => s.keywords >= Math.min(minShare, latest.length)).sort((a, b) => b.keywords - a.keywords || a.domain.localeCompare(b.domain)).slice(0, 15);
  return { rows, suggestions };
}

export async function competitorView(sql: Sql, userId: string, projectId: string): Promise<{ rows: CompetitorRow[]; suggestions: { domain: string; keywords: number; top10: number }[]; keywordsChecked: number; keywordsTracked: number }> {
  const project = await getProject(sql, userId, projectId);
  const competitors = await listCompetitors(sql, userId, projectId);
  const latest = await sql`SELECT DISTINCT ON (r.tracked_keyword_id) r.results FROM keyword_rankings r JOIN tracked_keywords k ON k.id = r.tracked_keyword_id
    WHERE k.project_id = ${projectId} AND r.error IS NULL AND r.results IS NOT NULL ORDER BY r.tracked_keyword_id, r.checked_at DESC`;
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM tracked_keywords WHERE project_id = ${projectId}`;
  const t = competitorTable(latest.map((l) => ({ results: l.results as StoredResult[] })), siteDomain(project.startUrl), competitors);
  return { ...t, keywordsChecked: latest.length, keywordsTracked: Number(n) };
}

/** Public backlink totals of the site and its competitors from DataForSEO (one request each, cached for a day). */
export async function competitorBacklinks(sql: Sql, userId: string, projectId: string, fetcher: Fetcher = fetch): Promise<ProviderResult<{ domain: string; own: boolean; summary: DfsSummary | null; error?: string }[]>> {
  const project = await getProject(sql, userId, projectId);
  const l = await linked(sql, userId, projectId, 'dataforseo');
  if (isResult(l)) return l;
  const competitors = await listCompetitors(sql, userId, projectId);
  const targets = [{ domain: siteDomain(project.startUrl), own: true }, ...competitors.map((c) => ({ domain: c.domain, own: false }))];
  try {
    const creds = parseCredentials((await connectionSecret(sql, l.connectionId)).secret);
    const out = [];
    for (const t of targets) {
      const scope = { provider: 'dataforseo', workspace: l.workspaceId, connection: l.connectionId, property: t.domain, resource: 'backlink-summary' };
      let summary = await privateCacheGet<DfsSummary>(scope);
      if (!summary) {
        await spend('dataforseo', l.connectionId);
        summary = (await backlinkSummary(fetcher, creds, t.domain)).summary;
        await privateCacheSet(scope, summary, 86_400);
      }
      out.push({ ...t, summary });
    }
    return ok('dataforseo', out, { property: l.property });
  } catch (e) { return toResult('dataforseo', e, l.property); }
}

export interface LinkGap { domains: LinkGapDomain[]; total: number; competitors: string[]; site: string; fetchedAt: string; cost: number }

/**
 * Competitor backlink gap: domains that link to competitors but not to this
 * site, from DataForSEO (one paid request on demand, kept for a day). With
 * `cachedOnly` nothing is requested: the last result, if still kept, or null.
 */
export async function linkGap(sql: Sql, userId: string, projectId: string, opts: { cachedOnly?: boolean } = {}, fetcher: Fetcher = fetch): Promise<ProviderResult<LinkGap | null>> {
  const project = await getProject(sql, userId, projectId);
  const l = await linked(sql, userId, projectId, 'dataforseo');
  if (isResult(l)) return l;
  const competitors = (await listCompetitors(sql, userId, projectId)).map((c) => c.domain);
  const site = siteDomain(project.startUrl);
  const scope = { provider: 'dataforseo', workspace: l.workspaceId, connection: l.connectionId, property: site, resource: 'link-gap', params: { competitors: [...competitors].sort().join(',') } };
  const cached = await privateCacheGet<LinkGap>(scope);
  if (cached || opts.cachedOnly) return ok('dataforseo', cached ?? null, { property: l.property });
  if (!competitors.length) return fail('dataforseo', 'unsupported', 'Add competitors first: the gap lists domains that link to them but not to this site.');
  try {
    const creds = parseCredentials((await connectionSecret(sql, l.connectionId)).secret);
    await spend('dataforseo', l.connectionId);
    const r = await domainIntersection(fetcher, creds, competitors, [site], 500);
    const gap: LinkGap = { domains: r.items.filter((d) => !hostMatches(d.domain, site)), total: r.total, competitors, site, fetchedAt: new Date().toISOString(), cost: r.cost };
    await privateCacheSet(scope, gap, 86_400);
    return ok('dataforseo', gap, { property: l.property });
  } catch (e) { return toResult('dataforseo', e, l.property); }
}
