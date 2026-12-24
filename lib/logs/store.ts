// lib/logs/store.ts
//
// Server log uploads of a project: aggregated rows only (day, crawler,
// verification result, path without query values, status, hits, bytes,
// response time), with a retention date after which they are deleted.
// The report combines them with the latest saved crawl.
import type { Sql } from '../db/client';
import { requireProject, isUuid } from '../db/authz';
import { getProject } from '../db/projects';
import { InputError } from '../db/projects';
import { BOTS, botById, type LogHit, type LogSummary } from './parse';

export const DEFAULT_RETENTION_DAYS = 90;
export const MAX_RETENTION_DAYS = 365;
export const MAX_UPLOAD_ROWS = 100_000;
const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

export interface LogUpload { id: string; fileName: string; format: string; lines: number; parsed: number; skipped: number; firstAt: string | null; lastAt: string | null; createdAt: string; expiresAt: string; summary: Record<string, unknown> }

/** Deletes uploads past their retention date (runs on every read and write; no schedule needed). */
export async function purgeExpiredLogs(sql: Sql): Promise<number> {
  const r = await sql`DELETE FROM log_uploads WHERE expires_at < now()`;
  return r.count;
}

function validHits(v: unknown): LogHit[] {
  if (!Array.isArray(v) || v.length > MAX_UPLOAD_ROWS) throw new InputError(`Up to ${MAX_UPLOAD_ROWS} aggregated rows per upload`);
  return v.map((h) => {
    const x = h as Partial<LogHit>;
    if (!x || typeof x.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x.day) || typeof x.bot !== 'string' || !botById.has(x.bot)
      || !['verified', 'failed', 'unverified'].includes(String(x.verified)) || typeof x.path !== 'string' || x.path.length > 500
      || !Number.isInteger(x.status) || x.status! < 100 || x.status! > 999 || ![x.hits, x.bytes, x.msTotal, x.msCount].every((n) => Number.isFinite(n) && (n as number) >= 0)) throw new InputError('Invalid log row');
    // Query values must already be removed in the browser; refuse anything that still carries one.
    const q = x.path.indexOf('?');
    if (q >= 0 && x.path.slice(q + 1).split('&').some((kv) => kv.includes('=') && kv.split('=')[1] !== '')) throw new InputError('Log paths must not contain query values');
    return x as LogHit;
  });
}

export async function storeLogUpload(sql: Sql, userId: string, projectId: string, body: { fileName?: unknown; format?: unknown; summary?: unknown; hits?: unknown; retentionDays?: unknown }): Promise<LogUpload> {
  await requireProject(sql, userId, projectId, 'editor');
  const hits = validHits(body.hits);
  const s = body.summary as Partial<LogSummary> | undefined;
  if (!s || ![s.lines, s.parsed, s.skipped].every((n) => Number.isInteger(n) && (n as number) >= 0)) throw new InputError('Invalid summary');
  const format = ['combined', 'cloudflare', 'w3c'].includes(String(body.format)) ? String(body.format) : null;
  if (!format) throw new InputError('Unknown log format');
  const days = Math.max(1, Math.min(MAX_RETENTION_DAYS, Math.round(Number(body.retentionDays) || DEFAULT_RETENTION_DAYS)));
  const fileName = String(body.fileName ?? 'log').replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 120);
  const summary = { humans: Number(s.humans) || 0, bots: typeof s.bots === 'object' && s.bots ? Object.fromEntries(Object.entries(s.bots).filter(([k, n]) => botById.has(k) && Number.isFinite(n)).slice(0, 60)) : {}, hosts: typeof s.hosts === 'object' && s.hosts ? Object.fromEntries(Object.entries(s.hosts).filter(([k, n]) => /^[a-z0-9.-]{1,253}(:\d+)?$/i.test(k) && Number.isFinite(n)).slice(0, 50)) : {}, outOfRange: Number(s.outOfRange) || 0, truncatedPaths: Number(s.truncatedPaths) || 0, verification: (body.summary as { verification?: unknown }).verification ?? null };
  return sql.begin(async (tx) => {
    await tx`DELETE FROM log_uploads WHERE expires_at < now()`;
    const [u] = await tx`INSERT INTO log_uploads (project_id, created_by, file_name, format, lines, parsed, skipped, first_at, last_at, summary, expires_at)
      VALUES (${projectId}, ${userId}, ${fileName}, ${format}, ${s.lines!}, ${s.parsed!}, ${s.skipped!}, ${s.firstAt ? new Date(s.firstAt) : null}, ${s.lastAt ? new Date(s.lastAt) : null}, ${tx.json(summary as never)}, now() + make_interval(days => ${days}))
      RETURNING *`;
    for (let i = 0; i < hits.length; i += 2000) {
      const chunk = hits.slice(i, i + 2000).map((h) => ({ upload_id: u.id, day: h.day, bot: h.bot, verified: h.verified, path: h.path, status: h.status, hits: Math.round(h.hits), bytes: Math.round(h.bytes), ms_total: Math.round(h.msTotal), ms_count: Math.round(h.msCount) }));
      await tx`INSERT INTO log_hits ${tx(chunk, 'upload_id', 'day', 'bot', 'verified', 'path', 'status', 'hits', 'bytes', 'ms_total', 'ms_count')}
        ON CONFLICT (upload_id, day, bot, verified, path, status) DO UPDATE SET hits = log_hits.hits + EXCLUDED.hits, bytes = log_hits.bytes + EXCLUDED.bytes, ms_total = log_hits.ms_total + EXCLUDED.ms_total, ms_count = log_hits.ms_count + EXCLUDED.ms_count`;
    }
    return toUpload(u);
  });
}

const toUpload = (u: Record<string, unknown>): LogUpload => ({ id: u.id as string, fileName: u.file_name as string, format: u.format as string, lines: u.lines as number, parsed: u.parsed as number, skipped: u.skipped as number, firstAt: iso(u.first_at), lastAt: iso(u.last_at), createdAt: iso(u.created_at)!, expiresAt: iso(u.expires_at)!, summary: (u.summary as Record<string, unknown>) ?? {} });

export async function listLogUploads(sql: Sql, userId: string, projectId: string): Promise<LogUpload[]> {
  await requireProject(sql, userId, projectId);
  await purgeExpiredLogs(sql);
  return (await sql`SELECT * FROM log_uploads WHERE project_id = ${projectId} ORDER BY created_at DESC LIMIT 100`).map(toUpload);
}

export async function deleteLogUpload(sql: Sql, userId: string, projectId: string, uploadId: string): Promise<void> {
  await requireProject(sql, userId, projectId, 'editor');
  if (!isUuid(uploadId)) throw new InputError('Invalid upload');
  await sql`DELETE FROM log_uploads WHERE id = ${uploadId} AND project_id = ${projectId}`;
}

export async function setLogRetention(sql: Sql, userId: string, projectId: string, uploadId: string, days: number): Promise<void> {
  await requireProject(sql, userId, projectId, 'editor');
  if (!isUuid(uploadId)) throw new InputError('Invalid upload');
  const d = Math.max(1, Math.min(MAX_RETENTION_DAYS, Math.round(days)));
  await sql`UPDATE log_uploads SET expires_at = created_at + make_interval(days => ${d}) WHERE id = ${uploadId} AND project_id = ${projectId}`;
}

/* ------------------------------------------------------------ report */

export interface LogReport {
  uploads: number; from: string | null; to: string | null;
  bots: { bot: string; name: string; owner: string; kind: string; verified: number; failed: number; unverified: number; paths: number; days: number; avgMs: number | null }[];
  daily: { day: string; bot: string; hits: number }[];
  topUrls: { path: string; hits: number; statuses: string; inCrawl: string }[];
  folders: { folder: string; hits: number; paths: number }[];
  statuses: { bot: string; s2xx: number; s3xx: number; s4xx: number; s5xx: number }[];
  errors: { path: string; status: number; hits: number }[];
  parameters: { hits: number; share: number; top: { path: string; hits: number }[] };
  changes: { bot: string; firstHalf: number; secondHalf: number; change: number | null }[];
  notCrawled: { url: string; why: string }[];
  slow: { path: string; avgMs: number; hits: number }[];
  waste: { label: string; hits: number; share: number }[];
  fake: { bot: string; hits: number; paths: number }[];
  crawlDate: string | null;
  notes: string[];
}

const pathOf = (u: string) => { try { const x = new URL(u); return (x.pathname + x.search) || '/'; } catch { return u; } };

export async function logReport(sql: Sql, userId: string, projectId: string, opts: { from?: string | null; to?: string | null; upload?: string | null } = {}): Promise<LogReport> {
  await requireProject(sql, userId, projectId);
  await getProject(sql, userId, projectId);
  await purgeExpiredLogs(sql);
  const isDay = (d: string | null | undefined): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
  const from = isDay(opts.from) ? opts.from : null;
  const to = isDay(opts.to) ? opts.to : null;
  const upload = opts.upload && isUuid(opts.upload) ? opts.upload : null;
  const rows = await sql`SELECT h.day, h.bot, h.verified, h.path, h.status, sum(h.hits)::int AS hits, sum(h.ms_total)::float AS ms_total, sum(h.ms_count)::int AS ms_count
    FROM log_hits h JOIN log_uploads u ON u.id = h.upload_id
    WHERE u.project_id = ${projectId} AND (${upload}::uuid IS NULL OR u.id = ${upload}::uuid) AND (${from}::date IS NULL OR h.day >= ${from}::date) AND (${to}::date IS NULL OR h.day <= ${to}::date)
    GROUP BY h.day, h.bot, h.verified, h.path, h.status`;
  const [{ count: uploads }] = await sql`SELECT count(*)::int AS count FROM log_uploads WHERE project_id = ${projectId}`;
  const hits = rows.map((r) => ({ day: (iso(r.day) ?? '').slice(0, 10), bot: r.bot as string, verified: r.verified as string, path: r.path as string, status: r.status as number, hits: r.hits as number, msTotal: Number(r.ms_total), msCount: r.ms_count as number }));
  const notes: string[] = [];

  // Latest crawl for the join.
  const [run] = await sql`SELECT id, coalesce(completed_at, created_at) AS at FROM crawl_runs WHERE project_id = ${projectId} AND state NOT IN ('queued', 'running', 'paused', 'cancelled', 'failed') ORDER BY coalesce(completed_at, created_at) DESC LIMIT 1`;
  const crawl = new Map<string, { url: string; status: number; indexable: boolean | null; linkScore: number | null; inSitemap: boolean | null }>();
  if (run) for (const u of await sql`SELECT url, status, indexable, link_score, in_sitemap FROM crawl_urls WHERE crawl_id = ${run.id}`) crawl.set(pathOf(u.url as string), { url: u.url as string, status: u.status as number, indexable: (u.indexable as boolean) ?? null, linkScore: (u.link_score as number) ?? null, inSitemap: (u.in_sitemap as boolean) ?? null });
  else notes.push('No saved crawl: log paths cannot be compared with the site’s pages.');

  const searchBot = (b: string) => botById.get(b)?.verify != null;
  const trusted = hits.filter((h) => !searchBot(h.bot) || h.verified === 'verified'); // fakes are reported apart
  const sum = (xs: { hits: number }[]) => xs.reduce((s, x) => s + x.hits, 0);
  const days = [...new Set(hits.map((h) => h.day))].sort();

  const bots: LogReport['bots'] = [];
  for (const b of BOTS) {
    const xs = hits.filter((h) => h.bot === b.id);
    if (!xs.length) continue;
    const ms = xs.reduce((s, x) => s + x.msTotal, 0), mc = xs.reduce((s, x) => s + x.msCount, 0);
    bots.push({ bot: b.id, name: b.name, owner: b.owner, kind: b.kind, verified: sum(xs.filter((x) => x.verified === 'verified')), failed: sum(xs.filter((x) => x.verified === 'failed')), unverified: sum(xs.filter((x) => x.verified === 'unverified')), paths: new Set(xs.map((x) => x.path)).size, days: new Set(xs.map((x) => x.day)).size, avgMs: mc ? Math.round(ms / mc) : null });
  }
  bots.sort((a, b) => b.verified + b.unverified + b.failed - (a.verified + a.unverified + a.failed));

  const daily: LogReport['daily'] = [];
  const dk = new Map<string, number>();
  for (const h of trusted) dk.set(`${h.day}|${h.bot}`, (dk.get(`${h.day}|${h.bot}`) ?? 0) + h.hits);
  for (const [k, v] of dk) { const [day, bot] = k.split('|'); daily.push({ day, bot, hits: v }); }
  daily.sort((a, b) => a.day.localeCompare(b.day) || a.bot.localeCompare(b.bot));

  // Search engine crawlers that passed verification drive the URL-level views.
  const search = hits.filter((h) => searchBot(h.bot) && h.verified === 'verified');
  if (!search.length && hits.some((h) => searchBot(h.bot))) notes.push('No Googlebot or bingbot request was verified; URL-level views below use verified requests only.');
  const byPath = new Map<string, { hits: number; statuses: Map<number, number>; ms: number; mc: number }>();
  for (const h of search) { const e = byPath.get(h.path) ?? { hits: 0, statuses: new Map(), ms: 0, mc: 0 }; e.hits += h.hits; e.statuses.set(h.status, (e.statuses.get(h.status) ?? 0) + h.hits); e.ms += h.msTotal; e.mc += h.msCount; byPath.set(h.path, e); }
  const crawlState = (p: string) => { const c = crawl.get(p); if (!c) return run ? 'not in crawl' : '—'; if (c.status >= 300 && c.status < 400) return 'redirect'; if (c.status >= 400) return `error ${c.status}`; return c.indexable === false ? 'not indexable' : 'indexable'; };
  const topUrls = [...byPath].sort((a, b) => b[1].hits - a[1].hits).slice(0, 200).map(([path, e]) => ({ path, hits: e.hits, statuses: [...e.statuses].sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s}×${n}`).join(', '), inCrawl: crawlState(path) }));
  const fk = new Map<string, { hits: number; paths: Set<string> }>();
  for (const [p, e] of byPath) { const f = p === '(other paths)' ? p : '/' + (p.split('?')[0].split('/')[1] ?? '') + (p.split('?')[0].split('/').length > 2 ? '/' : ''); const x = fk.get(f) ?? { hits: 0, paths: new Set() }; x.hits += e.hits; x.paths.add(p); fk.set(f, x); }
  const folders = [...fk].map(([folder, x]) => ({ folder, hits: x.hits, paths: x.paths.size })).sort((a, b) => b.hits - a.hits).slice(0, 100);

  const statuses = bots.map((b) => { const xs = trusted.filter((h) => h.bot === b.bot); const c = (lo: number) => sum(xs.filter((h) => h.status >= lo && h.status < lo + 100)); return { bot: b.bot, s2xx: c(200), s3xx: c(300), s4xx: c(400), s5xx: c(500) }; }).filter((s) => s.s2xx + s.s3xx + s.s4xx + s.s5xx);
  const ek = new Map<string, number>();
  for (const h of search) if (h.status >= 300) ek.set(`${h.status}|${h.path}`, (ek.get(`${h.status}|${h.path}`) ?? 0) + h.hits);
  const errors = [...ek].map(([k, n]) => { const [s, ...p] = k.split('|'); return { path: p.join('|'), status: Number(s), hits: n }; }).sort((a, b) => b.hits - a.hits).slice(0, 500);

  const searchTotal = sum(search) || 1;
  const param = [...byPath].filter(([p]) => p.includes('?'));
  const parameters = { hits: param.reduce((s, [, e]) => s + e.hits, 0), share: Math.round((param.reduce((s, [, e]) => s + e.hits, 0) / searchTotal) * 1000) / 10, top: param.sort((a, b) => b[1].hits - a[1].hits).slice(0, 50).map(([path, e]) => ({ path, hits: e.hits })) };

  const mid = days[Math.floor(days.length / 2)];
  const changes = days.length >= 4 ? bots.filter((b) => b.verified + b.unverified >= 20).map((b) => {
    const xs = trusted.filter((h) => h.bot === b.bot);
    const firstDays = days.filter((d) => d < mid).length, secondDays = days.length - firstDays;
    const a = sum(xs.filter((h) => h.day < mid)) / Math.max(1, firstDays), c = sum(xs.filter((h) => h.day >= mid)) / Math.max(1, secondDays);
    return { bot: b.bot, firstHalf: Math.round(a * 10) / 10, secondHalf: Math.round(c * 10) / 10, change: a ? Math.round(((c - a) / a) * 100) : null };
  }) : [];
  if (days.length < 4) notes.push('Crawl activity changes need at least four days of logs.');

  const googleSeen = new Set(search.filter((h) => h.bot.startsWith('googlebot')).map((h) => h.path));
  const notCrawled = run ? [...crawl.values()].filter((c) => c.indexable && c.status >= 200 && c.status < 300 && !googleSeen.has(pathOf(c.url)))
    .sort((a, b) => (b.linkScore ?? 0) - (a.linkScore ?? 0)).slice(0, 500).map((c) => ({ url: c.url, why: c.inSitemap ? 'indexable, in the sitemap, not requested by verified Googlebot' : 'indexable, not requested by verified Googlebot' })) : [];
  if (run && !googleSeen.size) notes.push('No verified Googlebot request in the logs, so every page is listed as not requested.');

  const slow = [...byPath].filter(([, e]) => e.mc >= 3).map(([path, e]) => ({ path, avgMs: Math.round(e.ms / e.mc), hits: e.hits })).sort((a, b) => b.avgMs - a.avgMs).slice(0, 100);
  if (!hits.some((h) => h.msCount)) notes.push('The logs have no response time field (Nginx $request_time, Apache %D, Cloudflare OriginResponseDurationMs).');

  const wasteOf = (test: (p: string, s: number) => boolean) => [...byPath].reduce((n, [p, e]) => n + [...e.statuses].filter(([s]) => test(p, s)).reduce((m, [, k]) => m + k, 0), 0);
  const waste = [
    { label: 'Redirects (3xx)', hits: wasteOf((_, s) => s >= 300 && s < 400) },
    { label: 'Client errors (4xx)', hits: wasteOf((_, s) => s >= 400 && s < 500) },
    { label: 'Server errors (5xx)', hits: wasteOf((_, s) => s >= 500) },
    { label: 'URLs with parameters', hits: parameters.hits },
    ...(run ? [{ label: 'Not indexable in the crawl (noindex, canonicalised elsewhere)', hits: wasteOf((p, s) => s < 300 && crawl.get(p)?.indexable === false) }, { label: 'Pages not in the latest crawl (not linked internally, or outside its limits)', hits: wasteOf((p, s) => s < 300 && !crawl.has(p) && !p.includes('?') && p !== '(other paths)' && !/\.(?:css|js|png|jpe?g|gif|webp|svg|ico|woff2?|xml|txt|pdf)$/i.test(p)) }] : []),
  ].map((w) => ({ ...w, share: Math.round((w.hits / searchTotal) * 1000) / 10 }));

  const fake = BOTS.filter((b) => b.verify).map((b) => { const xs = hits.filter((h) => h.bot === b.id && h.verified === 'failed'); return { bot: b.id, hits: sum(xs), paths: new Set(xs.map((x) => x.path)).size }; }).filter((f) => f.hits);

  return { uploads: uploads as number, from: days[0] ?? null, to: days[days.length - 1] ?? null, bots, daily, topUrls, folders, statuses, errors, parameters, changes, notCrawled, slow, waste, fake, crawlDate: run ? iso(run.at) : null, notes };
}
