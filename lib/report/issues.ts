// lib/report/issues.ts
// One issue table for the project page, the reports and their exports: the
// same issue ids, severities, counts and states everywhere.
import type { HistoricCrawl } from '../crawl/history';
import { compareHealth } from '../crawl/history';
import { ISSUE_STATE_LABEL, UNVERIFIED_LABEL, type IssueState } from '../crawl/issueStates';
import type { Severity } from '../crawl/scoringTypes';
import { toCsv } from '../../app/components/utils';

export const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'advice'];
export const SEVERITY_LABEL: Record<Severity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', advice: 'Advice' };

export interface IssueRow {
  id: string; title: string; severity: Severity; check: string;
  /** Unique affected URLs in the latest crawl (0 for a site-wide issue). */
  count: number; siteWide: boolean; urls: string[];
  /** State against the previous comparable crawl; null without one (or for crawls saved before 2.0). */
  state: IssueState | null; stateLabel: string | null; before: number | null;
  fixed: string[]; added: string[]; unverified: { url: string; reason: string }[];
  accepted: boolean; note: string | null;
}

export interface IssueTable { crawlId: string; previousId: string | null; rows: IssueRow[]; resolved: IssueRow[]; comparable: boolean }

/**
 * Issues of the latest crawl, with their state against `previous` (same host
 * and scope, both complete). Issues fixed since appear in `resolved`.
 */
export function issueTable(latest: HistoricCrawl, previous: HistoricCrawl | null, accepted: Map<string, string | null>): IssueTable {
  const changes = previous ? compareHealth(previous, latest).issues : null;
  const byId = new Map((changes ?? []).map((c) => [c.id, c]));
  const row = (id: string): IssueRow => {
    const now = latest.issues?.[id];
    const before = previous?.issues?.[id];
    const ref = now ?? before!;
    const c = byId.get(id);
    const isAccepted = accepted.has(id) && !!now;
    const state: IssueState | null = c ? (isAccepted ? 'accepted_exception' : c.state) : (isAccepted ? 'accepted_exception' : null);
    return {
      id, title: ref.title, severity: ref.severity, check: ref.check, count: now?.urls.length ?? 0, siteWide: !!ref.siteWide, urls: now?.urls ?? [],
      state, stateLabel: state ? ISSUE_STATE_LABEL[state] : null, before: c ? c.before : null,
      fixed: c?.fixedUrls ?? [], added: c?.newUrls ?? [], unverified: (c?.unverifiedUrls ?? []).map((u) => ({ url: u.url, reason: UNVERIFIED_LABEL[u.reason] })),
      accepted: isAccepted, note: isAccepted ? accepted.get(id) ?? null : null,
    };
  };
  const sort = (a: IssueRow, b: IssueRow) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || b.count - a.count || a.id.localeCompare(b.id);
  const rows = Object.keys(latest.issues ?? {}).map(row).sort(sort);
  const resolved = (changes ?? []).filter((c) => !latest.issues?.[c.id]).map((c) => row(c.id)).sort(sort);
  return { crawlId: latest.id, previousId: previous?.id ?? null, rows, resolved, comparable: !!changes };
}

/** The previous crawl comparable with `latest` from a newest-first list of saved crawls. */
export function comparableBefore<T extends { id: string; state: string; configurationHash: string }>(crawls: T[], latestId: string): T | null {
  const i = crawls.findIndex((c) => c.id === latestId);
  if (i < 0) return null;
  return crawls.slice(i + 1).find((c) => c.configurationHash === crawls[i].configurationHash && c.state === 'complete') ?? null;
}

/** Every issue with every URL, one row per URL (the same export in the app and the report). */
export function issuesCsv(t: IssueTable | null): string {
  const rows: string[][] = [['Issue ID', 'Issue', 'Severity', 'Affected URLs', 'State', 'Before', 'Accepted exception', 'Note', 'URL', 'URL status']];
  for (const r of t ? [...t.rows, ...t.resolved] : []) {
    const base = [r.id, r.title, SEVERITY_LABEL[r.severity], String(r.count), r.stateLabel ?? '', r.before == null ? '' : String(r.before), r.accepted ? 'yes' : '', r.note ?? ''];
    if (!r.urls.length && !r.fixed.length && !r.unverified.length) rows.push([...base, '', r.siteWide ? 'site-wide' : '']);
    const added = new Set(r.added);
    for (const u of r.urls) rows.push([...base, u, added.has(u) ? 'affected (new)' : 'affected']);
    for (const u of r.fixed) rows.push([...base, u, 'fixed']);
    for (const u of r.unverified) rows.push([...base, u.url, `not re-checked: ${u.reason}`]);
  }
  return toCsv(rows);
}
