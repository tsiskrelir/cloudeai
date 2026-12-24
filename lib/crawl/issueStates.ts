// lib/crawl/issueStates.ts
// Issue states between two crawls. An issue is "resolved" only when the
// later crawl observed the URL again and the check ran; a URL that is simply
// missing from the later crawl is "unverified", with the reason.
import type { CheckStatus, Severity } from './scoringTypes';

export type IssueState = 'new' | 'resolved' | 'unchanged' | 'worsened' | 'improved' | 'reappeared' | 'unverified' | 'first_checked' | 'accepted_exception';

/** Why a URL that had an issue cannot confirm the fix in the later crawl. */
export type UnverifiedReason = 'not-rediscovered' | 'skipped-by-limits' | 'blocked' | 'temporarily-unavailable' | 'out-of-scope' | 'check-not-run' | 'crawl-incomplete';

export const UNVERIFIED_LABEL: Record<UnverifiedReason, string> = {
  'not-rediscovered': 'Not found again (removed, or no longer linked)',
  'skipped-by-limits': 'Left out by the URL or depth limit',
  blocked: 'Blocked by robots.txt',
  'temporarily-unavailable': 'Did not answer, or answered a temporary error',
  'out-of-scope': 'Outside the crawl scope',
  'check-not-run': 'The check did not run in the later crawl',
  'crawl-incomplete': 'The later crawl did not finish',
};

export const ISSUE_STATE_LABEL: Record<IssueState, string> = {
  new: 'New', resolved: 'Resolved', unchanged: 'Unchanged', worsened: 'Worsened', improved: 'Improved',
  reappeared: 'Reappeared', unverified: 'Unverified', first_checked: 'First checked', accepted_exception: 'Accepted exception',
};

/** What a crawl snapshot stores per issue. */
export interface IssueSnapshot {
  severity: Severity;
  check: string;
  title: string;
  /** Unique affected URLs (empty for a site-wide issue). */
  urls: string[];
  siteWide?: boolean;
}

/** What a crawl snapshot stores per URL, to explain why an issue could not be re-checked. */
export interface UrlPresence {
  url: string;
  observed: boolean;
  /** Why it was not observed. */
  why?: 'blocked' | 'failed' | 'not-fetched';
}

export interface CrawlIssues {
  id: string;
  complete: boolean;
  issues: Record<string, IssueSnapshot>;
  checks: Record<string, CheckStatus>;
  urls: UrlPresence[];
  /** Scope key: URLs outside the scope of the later crawl are "out-of-scope". */
  inScope?: (url: string) => boolean;
}

export interface IssueChange {
  id: string;
  title: string;
  severity: Severity;
  state: IssueState;
  before: number;
  after: number;
  /** URLs that no longer show the issue and were observed again. */
  fixedUrls: string[];
  /** URLs newly showing the issue (the earlier crawl observed them without it, or was complete and did not have them). */
  newUrls: string[];
  /** URLs showing the issue that the earlier, incomplete crawl never observed: no evidence of a change. */
  firstCheckedUrls: string[];
  /** URLs that had the issue and could not be re-checked, with the reason. */
  unverifiedUrls: { url: string; reason: UnverifiedReason }[];
}

const RANK: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1, advice: 0 };
const ran = (s: CheckStatus | undefined) => s === 'passed' || s === 'failed' || s === 'warning';

function reasonFor(url: string, after: CrawlIssues, presence: Map<string, UrlPresence>, checkRan: boolean): UnverifiedReason | null {
  if (!checkRan) return 'check-not-run';
  const p = presence.get(url);
  if (after.inScope && !after.inScope(url)) return 'out-of-scope';
  if (!p) return after.complete ? 'not-rediscovered' : 'crawl-incomplete';
  if (p.observed) return null;
  if (p.why === 'blocked') return 'blocked';
  if (p.why === 'failed') return 'temporarily-unavailable';
  return 'skipped-by-limits';
}

/**
 * Compares the issues of two crawls. `history` (oldest first, before `before`)
 * lets an issue resolved earlier be reported as "reappeared".
 * `accepted` lists issue ids the user marked as accepted exceptions.
 */
export function compareIssues(before: CrawlIssues, after: CrawlIssues, opts: { history?: CrawlIssues[]; accepted?: Set<string> } = {}): IssueChange[] {
  const presence = new Map(after.urls.map((u) => [u.url, u]));
  const beforePresence = new Map(before.urls.map((u) => [u.url, u]));
  const ids = [...new Set([...Object.keys(before.issues), ...Object.keys(after.issues)])].sort();
  const out: IssueChange[] = [];
  for (const id of ids) {
    const a = before.issues[id], b = after.issues[id];
    const ref = b ?? a!;
    const checkRan = ran(after.checks[ref.check]) || !!b;
    const beforeUrls = new Set(a?.urls ?? []), afterUrls = new Set(b?.urls ?? []);
    const fixedUrls: string[] = [], unverifiedUrls: IssueChange['unverifiedUrls'] = [];
    for (const u of beforeUrls) {
      if (afterUrls.has(u)) continue;
      const why = reasonFor(u, after, presence, checkRan);
      if (why) unverifiedUrls.push({ url: u, reason: why }); else fixedUrls.push(u);
    }
    const added = [...afterUrls].filter((u) => !beforeUrls.has(u));
    // A URL the earlier crawl did not observe says nothing about a change, unless that crawl was complete (a new page).
    const unseenBefore = (u: string) => !before.complete && !beforePresence.get(u)?.observed;
    const newUrls = added.filter((u) => !unseenBefore(u)), firstCheckedUrls = added.filter(unseenBefore);
    const beforeN = a ? (a.siteWide ? 1 : a.urls.length) : 0, afterN = b ? (b.siteWide ? 1 : b.urls.length) : 0;
    const comparableAfterN = b?.siteWide ? afterN : afterN - firstCheckedUrls.length;
    let state: IssueState;
    if (opts.accepted?.has(id)) state = 'accepted_exception';
    else if (!a && b) state = !b.siteWide && newUrls.length === 0 && firstCheckedUrls.length > 0 ? 'first_checked' : opts.history?.some((h) => h.issues[id]) ? 'reappeared' : 'new';
    else if (a && !b) {
      // Resolved only when every URL that had it was observed again (or it was site-wide and the check ran on a complete crawl).
      const siteWideFixed = a.siteWide && checkRan && after.complete;
      state = (a.siteWide ? siteWideFixed : unverifiedUrls.length === 0 && checkRan) ? 'resolved' : 'unverified';
    } else if (RANK[b!.severity] > RANK[a!.severity] || comparableAfterN > beforeN) state = 'worsened';
    else if (afterN < beforeN && fixedUrls.length > 0) state = 'improved';
    else state = 'unchanged';
    out.push({ id, title: ref.title, severity: ref.severity, state, before: beforeN, after: afterN, fixedUrls: fixedUrls.sort(), newUrls: newUrls.sort(), firstCheckedUrls: firstCheckedUrls.sort(), unverifiedUrls: unverifiedUrls.sort((x, y) => x.url.localeCompare(y.url)) });
  }
  return out;
}

export function countStates(changes: IssueChange[]): Record<IssueState, number> {
  const c = { new: 0, resolved: 0, unchanged: 0, worsened: 0, improved: 0, reappeared: 0, unverified: 0, first_checked: 0, accepted_exception: 0 } as Record<IssueState, number>;
  for (const x of changes) c[x.state]++;
  return c;
}
