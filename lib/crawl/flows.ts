// lib/crawl/flows.ts
//
// Redirect paths and canonical clusters as small graphs, for the diagrams in
// the crawl report and in project reports. Works on a minimal URL shape so a
// live crawl (CrawlRecord) and a saved crawl (HistoricUrl) give the same result.

import type { CrawlRecord } from './engine';
import type { HistoricUrl } from './history';
import { normaliseUrl, type ParamHandling } from './url';

export interface FlowHop { url: string; status: number }
export interface FlowUrl {
  url: string;
  status: number;
  /** Where the redirects end (absent or equal to url without redirects). */
  finalUrl?: string | null;
  /** Every redirect hop: the URL and the status it answered, starting with url. */
  redirects?: FlowHop[];
  /** The redirects loop or exceed the hop limit. */
  loop?: boolean;
  /** Canonical of a 200 HTML page (null otherwise). */
  canonical?: string | null;
  observed?: boolean;
  blocked?: boolean;
  noindex?: boolean;
}

export type RedirectProblem = 'loop' | 'broken-target' | 'downgrade' | 'chain' | 'temporary' | 'cross-host';
export const REDIRECT_PROBLEMS: RedirectProblem[] = ['loop', 'broken-target', 'downgrade', 'chain', 'temporary', 'cross-host'];
export const REDIRECT_PROBLEM_LABEL: Record<RedirectProblem, string> = {
  loop: 'Redirect loop', 'broken-target': 'Ends in an error', downgrade: 'HTTPS → HTTP', chain: 'Chain of 2+ redirects', temporary: 'Temporary redirect', 'cross-host': 'Leaves the host',
};

export interface RedirectPath {
  from: string;
  /** Every URL on the way, the destination last. Status 0: not fetched. */
  nodes: FlowHop[];
  problems: RedirectProblem[];
}
export interface RedirectGroup {
  /** Destination URL (for a loop: the URL that starts it). */
  target: string;
  targetStatus: number;
  loop: boolean;
  paths: RedirectPath[];
  problems: RedirectProblem[];
}

const TEMPORARY = new Set([302, 303, 307]);
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const rank = (p: RedirectProblem[]) => Math.min(...p.map((x) => REDIRECT_PROBLEMS.indexOf(x)), REDIRECT_PROBLEMS.length);

/** One path per redirecting URL, grouped by where the redirects end; problems first. */
export function redirectPaths(urls: FlowUrl[]): RedirectGroup[] {
  const statusOf = new Map(urls.map((u) => [u.url, u.status]));
  const groups = new Map<string, RedirectGroup>();
  for (const u of urls) {
    const hops = u.redirects ?? [];
    if (!hops.length) continue;
    const problems: RedirectProblem[] = [];
    let nodes: FlowHop[];
    let target: string;
    let targetStatus: number;
    if (u.loop) {
      nodes = hops.map((h) => ({ ...h }));
      target = u.url;
      targetStatus = 0;
      problems.push('loop');
    } else {
      target = u.finalUrl || hops[hops.length - 1].url;
      targetStatus = statusOf.get(target) ?? 0;
      nodes = [...hops.map((h) => ({ ...h })), { url: target, status: targetStatus }];
      if (targetStatus >= 400) problems.push('broken-target');
    }
    const chain = nodes.map((n) => n.url);
    if (chain.some((x, i) => i > 0 && x.startsWith('http://') && chain[i - 1].startsWith('https://'))) problems.push('downgrade');
    if (hops.length > 1 && !u.loop) problems.push('chain');
    // As the temporary-redirects finding: the first hop, so the old URL stays indexed.
    if (TEMPORARY.has(hops[0].status)) problems.push('temporary');
    if (!u.loop && host(target) && host(target) !== host(u.url)) problems.push('cross-host');
    const key = u.loop ? `loop ${u.url}` : target;
    const g = groups.get(key) ?? { target, targetStatus, loop: !!u.loop, paths: [], problems: [] };
    g.paths.push({ from: u.url, nodes, problems });
    for (const p of problems) if (!g.problems.includes(p)) g.problems.push(p);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    g.problems.sort((a, b) => REDIRECT_PROBLEMS.indexOf(a) - REDIRECT_PROBLEMS.indexOf(b));
    g.paths.sort((a, b) => rank(a.problems) - rank(b.problems) || b.nodes.length - a.nodes.length || a.from.localeCompare(b.from));
  }
  return [...groups.values()].sort((a, b) => rank(a.problems) - rank(b.problems) || b.paths.length - a.paths.length || a.target.localeCompare(b.target));
}

export type CanonicalTargetState = 'indexable' | 'not-crawled' | 'redirect' | 'error' | 'noindex' | 'canonicalised' | 'blocked';
export const CANONICAL_STATE_LABEL: Record<CanonicalTargetState, string> = {
  indexable: 'Indexable', 'not-crawled': 'Not crawled', redirect: 'Redirects', error: 'Error', noindex: 'noindex', canonicalised: 'Canonicalised again', blocked: 'Blocked by robots.txt',
};
export interface CanonicalFlow {
  target: string;
  targetStatus: number;
  targetState: CanonicalTargetState;
  members: string[];
  /** Where the target sends search engines next: its redirect or its own canonical. */
  next: { url: string; via: 'redirect' | 'canonical'; status: number } | null;
}

/** Pages that name another URL as canonical, grouped by target, with the target's state. */
export function canonicalFlows(urls: FlowUrl[], key: (u: string) => string = (u) => u): CanonicalFlow[] {
  const byUrl = new Map(urls.map((u) => [u.url, u]));
  const groups = new Map<string, string[]>();
  for (const u of urls) {
    if (!u.canonical || (u.redirects?.length ?? 0) > 0 || u.status < 200 || u.status >= 300) continue;
    const t = key(u.canonical);
    if (t === u.url) continue;
    (groups.get(t) ?? groups.set(t, []).get(t)!).push(u.url);
  }
  return [...groups].map(([target, members]): CanonicalFlow => {
    const t = byUrl.get(target);
    let state: CanonicalTargetState = 'indexable';
    let next: CanonicalFlow['next'] = null;
    if (!t || (t.observed === false && !t.blocked)) state = 'not-crawled';
    else if (t.blocked) state = 'blocked';
    else if (t.redirects?.length) {
      state = 'redirect';
      const end = t.finalUrl || t.redirects[t.redirects.length - 1].url;
      next = { url: end, via: 'redirect', status: byUrl.get(end)?.status ?? 0 };
    } else if (t.status >= 400 || t.status === 0) state = 'error';
    else if (t.canonical && key(t.canonical) !== t.url) {
      state = 'canonicalised';
      next = { url: key(t.canonical), via: 'canonical', status: byUrl.get(key(t.canonical))?.status ?? 0 };
    } else if (t.noindex) state = 'noindex';
    return { target, targetStatus: t?.status ?? 0, targetState: state, members: members.sort(), next };
  }).sort((a, b) => Number(a.targetState === 'indexable') - Number(b.targetState === 'indexable') || b.members.length - a.members.length || a.target.localeCompare(b.target));
}

/** Words for a status code on a diagram. */
export function statusWord(status: number): string {
  if (!status) return 'not checked';
  if (status === 301 || status === 308) return 'permanent';
  if (TEMPORARY.has(status)) return 'temporary';
  if (status >= 200 && status < 300) return 'OK';
  if (status === 404) return 'not found';
  if (status === 410) return 'gone';
  if (status >= 500) return 'server error';
  if (status >= 400) return 'client error';
  return '';
}
export type StatusTone = 'ok' | 'move' | 'temp' | 'bad' | 'none';
export function statusTone(status: number): StatusTone {
  if (!status) return 'none';
  if (status >= 400) return 'bad';
  if (TEMPORARY.has(status)) return 'temp';
  if (status >= 300) return 'move';
  return 'ok';
}

const LOOP = /redirect loop|too many redirects/i;
/** A live crawl's records. */
export function flowUrlsFromRecords(records: Iterable<CrawlRecord>): FlowUrl[] {
  return [...records].map((r) => {
    const html = r.isHtml && r.status >= 200 && r.status < 300 && !r.redirects.length;
    return { url: r.key, status: r.status, finalUrl: r.finalUrl, redirects: r.redirects.map((h) => ({ url: h.url, status: h.status })), loop: !!r.error && LOOP.test(r.error),
      canonical: html ? r.canonical : null, observed: !!r.ms || !!r.blockedByRobots, blocked: !!r.blockedByRobots, noindex: !!r.noindex };
  });
}
/** A saved crawl's URLs. */
export function flowUrlsFromHistoric(urls: HistoricUrl[]): FlowUrl[] {
  return urls.map((u) => ({ url: u.url, status: u.status, finalUrl: u.finalUrl ?? null, redirects: u.redirects ?? [], loop: !!u.loop,
    canonical: u.canonical, observed: u.observed || u.why === 'blocked', blocked: u.why === 'blocked', noindex: u.indexable === false && (!u.canonical || u.canonical === u.url) }));
}

/**
 * The URL key of a saved crawl, from the parameter rules in its scope
 * (crawlScope: index 7 parameter handling, 8 parameters to strip), so
 * canonical URLs match the keys the crawl's URLs were saved under.
 */
export function historicUrlKey(scope: string): (url: string) => string {
  let rules: { params: ParamHandling; stripParams: string[] } | null = null;
  try {
    const s = JSON.parse(scope) as unknown[];
    const params = s[7], strip = s[8];
    if (typeof params === 'string' && ['keep', 'strip-tracking', 'strip-all', 'skip'].includes(params) && Array.isArray(strip))
      rules = { params: params as ParamHandling, stripParams: strip.filter((x): x is string => typeof x === 'string') };
  } catch { /* not a scope string: compare URLs as written */ }
  const r = rules ?? { params: 'keep' as ParamHandling, stripParams: [] };
  // "skip" refuses URLs with parameters; for matching, compare them as kept.
  const s = r.params === 'skip' ? { ...r, params: 'keep' as ParamHandling } : r;
  return (url) => normaliseUrl(url, s) ?? url;
}
