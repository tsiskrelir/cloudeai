// lib/db/crawls.ts — persistent crawl history: runs, URL states, findings
// with their affected URLs, scores, and issue decisions. Every call checks
// the user's role in the project's workspace (see ./authz).
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import type { Sql } from './client';
import { requireCrawl, requireProject, AccessError } from './authz';
import type { HistoricCrawl, HistoricUrl } from '../crawl/history';
import type { SiteScore } from '../crawl/scoringTypes';
import type { IssueSnapshot } from '../crawl/issueStates';
import { InputError } from './projects';

export const urlHash = (u: string) => createHash('sha256').update(u).digest();
const CHUNK = 1000;

export interface SaveCrawlInput {
  historic: HistoricCrawl;
  score: SiteScore | null;
  crawlerVersion: string;
  /** Hash of the settings that affect results (see configurationHash). */
  configurationHash: string;
  coverage?: Record<string, unknown>;
  startedAt?: string | null;
  label?: string | null;
  /** Same key → same run (a resumed or re-sent crawl updates instead of duplicating). */
  idempotencyKey: string;
}

export function configurationHash(scope: string): string {
  return createHash('sha256').update(scope).digest('hex').slice(0, 32);
}

export interface CrawlRunSummary {
  id: string; projectId: string; label: string | null; state: string; crawlerVersion: string; scoringVersion: string | null; weightsVersion: string | null;
  configurationHash: string; overallScore: number | null; provisional: boolean | null; urls: number; hasReport: boolean; startedAt: string | null; completedAt: string | null; createdAt: string;
}

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/** Saves (or replaces, for the same idempotency key) a finished crawl. Editor role required. */
export async function saveCrawl(sql: Sql, userId: string, projectId: string, input: SaveCrawlInput): Promise<string> {
  await requireProject(sql, userId, projectId, 'editor');
  const h = input.historic;
  if (!h || !Array.isArray(h.urls)) throw new InputError('Crawl data is missing');
  if (!input.idempotencyKey || input.idempotencyKey.length > 200) throw new InputError('An idempotency key is required');
  return sql.begin(async (tx) => {
    const [run] = await tx`INSERT INTO crawl_runs (project_id, created_by, label, state, crawler_version, scoring_version, weights_version, configuration_hash, crawl_scope, coverage, summary, idempotency_key, started_at, completed_at)
      VALUES (${projectId}, ${userId}, ${input.label ?? null}, ${h.state}, ${input.crawlerVersion}, ${input.score?.scoringVersion ?? null}, ${input.score?.weightsVersion ?? null},
        ${input.configurationHash}, ${h.scope}, ${tx.json((input.coverage ?? {}) as never)}, ${tx.json({ host: h.host, findings: h.findings, checks: h.checks ?? null, score: h.score ?? null, insights: h.insights ?? null } as never)},
        ${input.idempotencyKey}, ${input.startedAt ?? null}, ${h.date})
      ON CONFLICT (project_id, idempotency_key) DO UPDATE SET state = EXCLUDED.state, scoring_version = EXCLUDED.scoring_version, weights_version = EXCLUDED.weights_version,
        coverage = EXCLUDED.coverage, summary = EXCLUDED.summary, completed_at = EXCLUDED.completed_at
      RETURNING id`;
    const id = run.id as string;
    // Replace the details on re-save.
    await tx`DELETE FROM crawl_urls WHERE crawl_id = ${id}`;
    await tx`DELETE FROM crawl_findings WHERE crawl_id = ${id}`;
    await tx`DELETE FROM crawl_scores WHERE crawl_id = ${id}`;
    const urlRows = h.urls.map((u) => ({
      crawl_id: id, url_hash: urlHash(u.url), url: u.url, status: u.status || 0, observed: u.observed, not_observed_reason: u.observed ? null : (u.why ?? null),
      indexable: u.indexable, canonical: u.canonical, title: u.title, description: u.description, h1: u.h1 || null, content_hash: u.hash,
      hreflang: u.hreflang, inlinks: u.inlinks, soft404: u.soft404,
      depth: u.depth ?? null, link_score: u.linkScore ?? null, word_count: u.words ?? null, in_sitemap: u.inSitemap ?? null, final_url: u.finalUrl ?? null, redirect_hops: u.redirects ? u.redirects.length : null,
      data: tx.json({ ...(u.page ? { page: u.page } : {}), ...(u.redirects ? { redirects: u.redirects, ...(u.loop ? { loop: true } : {}) } : {}) } as never),
    }));
    for (let i = 0; i < urlRows.length; i += CHUNK) {
      const part = urlRows.slice(i, i + CHUNK);
      await tx`INSERT INTO crawl_urls ${tx(part, 'crawl_id', 'url_hash', 'url', 'status', 'observed', 'not_observed_reason', 'indexable', 'canonical', 'title', 'description', 'h1', 'content_hash', 'inlinks', 'soft404', 'depth', 'link_score', 'word_count', 'in_sitemap', 'final_url', 'redirect_hops', 'data')} ON CONFLICT DO NOTHING`;
      // hreflang is JSON text in the snapshot; store it as jsonb separately.
      const withHreflang = part.filter((r) => r.hreflang);
      for (const r of withHreflang) await tx`UPDATE crawl_urls SET hreflang = ${tx.json(JSON.parse(r.hreflang!) as never)} WHERE crawl_id = ${id} AND url_hash = ${r.url_hash}`;
    }
    const issues = h.issues ?? {};
    const categoryOf = new Map((input.score?.categoryScores ?? []).flatMap((c) => c.checks.map((k) => [k.id, c.category])));
    for (const [issueId, s] of Object.entries(issues)) {
      await tx`INSERT INTO crawl_findings (crawl_id, issue_id, severity, category, check_id, title, affected_count, site_wide, evidence)
        VALUES (${id}, ${issueId}, ${s.severity}, ${categoryOf.get(s.check) ?? null}, ${s.check}, ${s.title}, ${s.siteWide ? 1 : s.urls.length}, ${!!s.siteWide}, ${tx.json({ count: h.findings[issueId] ?? null } as never)})`;
      const occ = [...new Set(s.urls)].map((u) => ({ crawl_id: id, issue_id: issueId, url_hash: urlHash(u), url: u }));
      for (let i = 0; i < occ.length; i += CHUNK) await tx`INSERT INTO finding_occurrences ${tx(occ.slice(i, i + CHUNK), 'crawl_id', 'issue_id', 'url_hash', 'url')} ON CONFLICT DO NOTHING`;
    }
    const sc = input.score;
    if (sc) {
      await tx`INSERT INTO crawl_scores (crawl_id, overall_score, scoring_version, weights_version, provisional, category_scores, verification_coverage, eligible_page_counts, affected_page_counts, score_deductions, critical_caps)
        VALUES (${id}, ${sc.overallScore}, ${sc.scoringVersion}, ${sc.weightsVersion}, ${sc.provisional}, ${tx.json(sc.categoryScores as never)}, ${tx.json(sc.verificationCoverage as never)},
          ${tx.json(sc.eligiblePageCounts as never)}, ${tx.json(sc.affectedPageCounts as never)}, ${tx.json(sc.scoreDeductions as never)}, ${tx.json(sc.criticalCaps as never)})`;
    }
    return id;
  });
}

export async function listCrawls(sql: Sql, userId: string, projectId: string, opts: { limit?: number; before?: string } = {}): Promise<CrawlRunSummary[]> {
  await requireProject(sql, userId, projectId);
  const limit = Math.max(1, Math.min(200, opts.limit ?? 50));
  const r = await sql`SELECT c.*, s.overall_score, s.provisional, (SELECT count(*) FROM crawl_urls u WHERE u.crawl_id = c.id)::int AS urls
    FROM crawl_runs c LEFT JOIN crawl_scores s ON s.crawl_id = c.id
    WHERE c.project_id = ${projectId} AND (${opts.before ?? null}::timestamptz IS NULL OR c.created_at < ${opts.before ?? null}::timestamptz)
    ORDER BY c.created_at DESC LIMIT ${limit}`;
  return r.map((c) => ({
    id: c.id as string, projectId: c.project_id as string, label: (c.label as string) ?? null, state: c.state as string, crawlerVersion: c.crawler_version as string,
    scoringVersion: (c.scoring_version as string) ?? null, weightsVersion: (c.weights_version as string) ?? null, configurationHash: c.configuration_hash as string,
    overallScore: (c.overall_score as number) ?? null, provisional: (c.provisional as boolean) ?? null, urls: c.urls as number, hasReport: !!c.artifact_key,
    startedAt: iso(c.started_at), completedAt: iso(c.completed_at), createdAt: iso(c.created_at)!,
  }));
}

/** A stored crawl in the shape the comparison code uses. */
export async function getHistoricCrawl(sql: Sql, userId: string, crawlId: string): Promise<HistoricCrawl> {
  await requireCrawl(sql, userId, crawlId);
  const [c] = await sql`SELECT c.*, p.domain FROM crawl_runs c JOIN projects p ON p.id = c.project_id WHERE c.id = ${crawlId}`;
  if (!c) throw new AccessError();
  const urls = await sql`SELECT * FROM crawl_urls WHERE crawl_id = ${crawlId} ORDER BY url`;
  const findings = await sql`SELECT f.*, coalesce(array_agg(o.url ORDER BY o.url) FILTER (WHERE o.url IS NOT NULL), '{}') AS urls
    FROM crawl_findings f LEFT JOIN finding_occurrences o ON o.crawl_id = f.crawl_id AND o.issue_id = f.issue_id WHERE f.crawl_id = ${crawlId} GROUP BY f.crawl_id, f.issue_id`;
  const summary = (c.summary ?? {}) as { host?: string; findings?: Record<string, number>; checks?: HistoricCrawl['checks']; score?: HistoricCrawl['score']; insights?: HistoricCrawl['insights'] | null };
  const issues: Record<string, IssueSnapshot> = {};
  for (const f of findings) issues[f.issue_id as string] = { severity: f.severity as IssueSnapshot['severity'], check: (f.check_id as string) ?? '', title: f.title as string, urls: f.urls as string[], ...(f.site_wide ? { siteWide: true } : {}) };
  return {
    version: 1, appVersion: c.crawler_version as string, id: c.id as string, date: iso(c.completed_at) ?? iso(c.created_at)!, scope: c.crawl_scope as string,
    host: summary.host ?? (c.domain as string), state: c.state as HistoricCrawl['state'],
    urls: urls.map((u): HistoricUrl => ({
      url: u.url as string, status: u.status as number, observed: u.observed as boolean, indexable: (u.indexable as boolean | null) ?? null, canonical: (u.canonical as string) ?? null,
      title: (u.title as string) ?? null, description: (u.description as string) ?? null, h1: (u.h1 as string) ?? '', hash: (u.content_hash as string) ?? null, inlinks: (u.inlinks as number) ?? 0,
      hreflang: u.hreflang ? JSON.stringify(u.hreflang) : null, soft404: (u.soft404 as string) ?? null,
      ...(u.depth != null || u.link_score != null ? { depth: (u.depth as number) ?? null, linkScore: (u.link_score as number) ?? 0, words: (u.word_count as number) ?? 0, inSitemap: (u.in_sitemap as boolean) ?? false } : {}),
      ...((u.data as { page?: HistoricUrl['page'] } | null)?.page ? { page: (u.data as { page: HistoricUrl['page'] }).page } : {}),
      ...((u.data as { redirects?: HistoricUrl['redirects'] } | null)?.redirects ? { redirects: (u.data as { redirects: HistoricUrl['redirects'] }).redirects, finalUrl: (u.final_url as string) ?? undefined, ...((u.data as { loop?: boolean }).loop ? { loop: true } : {}) } : {}),
      ...(u.not_observed_reason && ['blocked', 'failed', 'not-fetched'].includes(u.not_observed_reason as string) ? { why: u.not_observed_reason as HistoricUrl['why'] } : {}),
    })),
    findings: summary.findings ?? {}, ...(summary.score ? { score: summary.score } : {}), issues, ...(summary.checks ? { checks: summary.checks } : {}), ...(summary.insights ? { insights: summary.insights } : {}),
  };
}

export async function getCrawlScore(sql: Sql, userId: string, crawlId: string): Promise<SiteScore | null> {
  await requireCrawl(sql, userId, crawlId);
  const [s] = await sql`SELECT * FROM crawl_scores WHERE crawl_id = ${crawlId}`;
  if (!s) return null;
  return {
    scoringVersion: s.scoring_version as string, weightsVersion: s.weights_version as string, overallScore: (s.overall_score as number) ?? null, provisional: s.provisional as boolean,
    provisionalReasons: [], categoryScores: s.category_scores as SiteScore['categoryScores'], verificationCoverage: s.verification_coverage as SiteScore['verificationCoverage'],
    eligiblePageCounts: s.eligible_page_counts as SiteScore['eligiblePageCounts'], affectedPageCounts: s.affected_page_counts as SiteScore['affectedPageCounts'],
    scoreDeductions: s.score_deductions as SiteScore['scoreDeductions'], criticalCaps: s.critical_caps as SiteScore['criticalCaps'],
    issueCounts: { critical: 0, high: 0, medium: 0, low: 0, advice: 0 },
  };
}

export async function renameCrawl(sql: Sql, userId: string, crawlId: string, label: string | null): Promise<void> {
  await requireCrawl(sql, userId, crawlId, 'editor');
  const l = label ? label.trim().slice(0, 120) || null : null;
  await sql`UPDATE crawl_runs SET label = ${l} WHERE id = ${crawlId}`;
}

export async function deleteCrawl(sql: Sql, userId: string, crawlId: string): Promise<void> {
  await requireCrawl(sql, userId, crawlId, 'editor');
  await sql`DELETE FROM artifacts WHERE key IN (SELECT artifact_key FROM crawl_runs WHERE id = ${crawlId} AND artifact_key IS NOT NULL)`;
  await sql`DELETE FROM crawl_runs WHERE id = ${crawlId}`;
}

/** Accepted exceptions of a project (issue id → note), for issue states. */
export async function acceptedIssues(sql: Sql, userId: string, projectId: string): Promise<Map<string, string | null>> {
  await requireProject(sql, userId, projectId);
  const r = await sql`SELECT issue_id, note FROM issue_states WHERE project_id = ${projectId} AND url_hash = '\\x'::bytea AND state = 'accepted_exception'`;
  return new Map(r.map((x) => [x.issue_id as string, (x.note as string) ?? null]));
}

export async function setIssueDecision(sql: Sql, userId: string, projectId: string, issueId: string, accepted: boolean, note?: string | null): Promise<void> {
  await requireProject(sql, userId, projectId, 'editor');
  if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(issueId)) throw new InputError('Unknown issue');
  if (accepted) await sql`INSERT INTO issue_states (project_id, issue_id, state, note, decided_by) VALUES (${projectId}, ${issueId}, 'accepted_exception', ${note?.slice(0, 1000) ?? null}, ${userId})
    ON CONFLICT (project_id, issue_id, url_hash) DO UPDATE SET state = 'accepted_exception', note = EXCLUDED.note, decided_by = EXCLUDED.decided_by, decided_at = now()`;
  else await sql`DELETE FROM issue_states WHERE project_id = ${projectId} AND issue_id = ${issueId} AND url_hash = '\\x'::bytea`;
}

/* ------------------------------------------------------------ snapshots of browser crawls */

/** Compressed upload limit: under the 4.5 MB request limit of serverless hosts. */
export const MAX_SNAPSHOT_UPLOAD = 4 * 1024 * 1024;
const MAX_SNAPSHOT_JSON = 64 * 1024 * 1024;

/**
 * Keeps the full data of a crawl saved from the browser, so its report can be
 * opened again from the project. The snapshot must belong to the saved crawl
 * (same run id), come from a crawl without credentials and stay within the
 * size limits; it is stored compressed like background crawl results.
 */
export async function storeCrawlSnapshot(sql: Sql, userId: string, crawlId: string, gz: Buffer): Promise<{ bytes: number }> {
  const { workspaceId } = await requireCrawl(sql, userId, crawlId, 'editor');
  if (gz.length > MAX_SNAPSHOT_UPLOAD) throw new InputError('The crawl data is too large to keep on this server. Background crawls keep their full data.');
  let snap: Record<string, unknown>;
  try { snap = JSON.parse(gunzipSync(gz, { maxOutputLength: MAX_SNAPSHOT_JSON }).toString('utf8')) as Record<string, unknown>; }
  catch { throw new InputError('Invalid crawl data'); }
  const [run] = await sql`SELECT idempotency_key FROM crawl_runs WHERE id = ${crawlId}`;
  const settings = snap.settings as { fetch?: { auth?: unknown; authorised?: unknown } } | undefined;
  if (snap.version !== 1 || typeof snap.runId !== 'string' || snap.runId !== run?.idempotency_key) throw new InputError('This crawl data does not belong to the saved crawl');
  if (snap.hadCredentials !== false || !settings?.fetch || settings.fetch.auth || settings.fetch.authorised) throw new InputError('Crawls made with credentials are never kept');
  if (!Array.isArray(snap.records) || snap.records.length > 10_000 || !Array.isArray(snap.resources) || !Array.isArray(snap.queue)) throw new InputError('Invalid crawl data');
  const key = `crawl:${crawlId}`;
  await sql.begin(async (tx) => {
    await tx`INSERT INTO artifacts (key, workspace_id, content_type, body, size) VALUES (${key}, ${workspaceId}, 'application/json+gzip', ${gz}, ${gz.length})
      ON CONFLICT (key) DO UPDATE SET body = EXCLUDED.body, size = EXCLUDED.size, created_at = now()`;
    await tx`UPDATE crawl_runs SET artifact_key = ${key} WHERE id = ${crawlId}`;
  });
  return { bytes: gz.length };
}
