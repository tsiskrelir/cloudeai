// lib/visibility/search.ts
//
// Public search visibility without webmaster access: search links a person
// opens in Google or Bing, and the outcome they record. Nothing here scrapes a
// search engine. Absence from a site: search is never proof that a URL is not
// indexed: site: results are a sample and change by location and time.

export type VisibilityEngine = 'google' | 'bing';
export type VisibilityKind = 'url-site' | 'exact-url' | 'title' | 'domain-site';
export type VisibilityOutcome = 'found-exact' | 'found-other' | 'not-observed' | 'failed' | 'not-checked';

export interface VisibilityQuery { engine: VisibilityEngine; kind: VisibilityKind; label: string; query: string; href: string }
export interface VisibilityRecord {
  url: string;
  engine: VisibilityEngine;
  kind: VisibilityKind;
  query: string;
  outcome: VisibilityOutcome;
  /** The URL the engine showed (another URL or the canonical) when not the exact one. */
  returnedUrl?: string;
  /** ISO time the check was recorded. */
  at: string;
  /** What was seen: a note, a result snippet, or the provider's answer. */
  evidence?: string;
  source: 'manual' | 'provider';
  /** For site: searches: the number of results the engine estimated (an estimate, not an index count). */
  count?: number;
}

export const OUTCOME_LABEL: Record<VisibilityOutcome, string> = {
  'found-exact': 'Exact URL found',
  'found-other': 'Different URL or canonical found',
  'not-observed': 'Not observed',
  failed: 'Request failed',
  'not-checked': 'Not checked',
};
export const OUTCOME_NOTE: Record<VisibilityOutcome, string> = {
  'found-exact': 'The engine showed this exact URL: it is in the index.',
  'found-other': 'The engine showed a different URL for this content (often the canonical or another version).',
  'not-observed': 'Not seen in the results checked. This does not prove the URL is not indexed: site: searches show a sample.',
  failed: 'The search could not be completed (blocked, rate limited, or an error).',
  'not-checked': 'No search has been recorded.',
};
export const KIND_LABEL: Record<VisibilityKind, string> = { 'url-site': 'site: this URL', 'exact-url': 'Exact URL', title: 'Exact title on this site', 'domain-site': 'site: whole domain' };
export const ENGINE_NAME: Record<VisibilityEngine, string> = { google: 'Google', bing: 'Bing' };

const SEARCH: Record<VisibilityEngine, string> = { google: 'https://www.google.com/search?q=', bing: 'https://www.bing.com/search?q=' };

export function searchHref(engine: VisibilityEngine, query: string): string {
  return SEARCH[engine] + encodeURIComponent(query);
}

/** The searches for one URL (and its domain) in both engines. */
export function visibilityQueries(url: string, title?: string | null): VisibilityQuery[] {
  let u: URL;
  try { u = new URL(url); } catch { return []; }
  const bare = (u.host + u.pathname + u.search).replace(/\/$/, u.pathname === '/' ? '' : '/');
  const qs: [VisibilityKind, string][] = [
    ['url-site', `site:${bare}`],
    ['exact-url', `"${u.href}"`],
  ];
  const t = (title ?? '').replace(/["\s]+/g, ' ').trim();
  if (t) qs.push(['title', `"${t.slice(0, 120)}" site:${u.host}`]);
  qs.push(['domain-site', `site:${u.host}`]);
  const out: VisibilityQuery[] = [];
  for (const engine of ['google', 'bing'] as VisibilityEngine[]) for (const [kind, query] of qs) out.push({ engine, kind, label: `${ENGINE_NAME[engine]}: ${KIND_LABEL[kind]}`, query, href: searchHref(engine, query) });
  return out;
}

/** Same page, compared loosely: scheme, "www.", a trailing slash and the fragment do not count. */
export function sameUrl(a: string, b: string): boolean {
  const n = (x: string) => { try { const u = new URL(x); return (u.host.replace(/^www\./, '') + u.pathname.replace(/\/$/, '') + u.search).toLowerCase(); } catch { return x.toLowerCase(); } };
  return n(a) === n(b);
}

/** Outcome from a list of result URLs (a provider's answer). */
export function outcomeFromResults(url: string, results: string[]): { outcome: VisibilityOutcome; returnedUrl?: string } {
  const exact = results.find((r) => sameUrl(r, url));
  if (exact) return { outcome: 'found-exact', returnedUrl: exact };
  let host = '';
  try { host = new URL(url).host.replace(/^www\./, ''); } catch { /* none */ }
  const path = (() => { try { return new URL(url).pathname.replace(/\/$/, ''); } catch { return ''; } })();
  // A result on the same host whose path starts like this URL: likely another version of it.
  const other = results.find((r) => { try { const x = new URL(r); return x.host.replace(/^www\./, '') === host && !!path && x.pathname.replace(/\/$/, '').startsWith(path.split('/').slice(0, -1).join('/') || '/') && x.pathname.length > 1; } catch { return false; } });
  return other ? { outcome: 'found-other', returnedUrl: other } : { outcome: 'not-observed' };
}

/** The latest record per URL, engine and kind. */
export function latest(records: VisibilityRecord[]): Map<string, VisibilityRecord> {
  const m = new Map<string, VisibilityRecord>();
  for (const r of records) {
    const k = `${r.url}\u0000${r.engine}\u0000${r.kind}`;
    const prev = m.get(k);
    if (!prev || prev.at < r.at) m.set(k, r);
  }
  return m;
}

/** Latest site:domain record for a host in one engine (the one holding the result estimate). */
export function domainRecord(records: VisibilityRecord[], host: string, engine: VisibilityEngine): VisibilityRecord | null {
  const url = `https://${host}/`;
  return latest(records).get(`${url}\u0000${engine}\u0000domain-site`) ?? null;
}

/**
 * Outcome of a site:domain search: any result is a page of the domain. An
 * unknown estimate (null) is not zero: then the returned results decide.
 */
export function domainOutcome(a: { outcome: VisibilityOutcome; total?: number | null; results?: string[] }): VisibilityOutcome {
  if (a.outcome === 'failed') return 'failed';
  if (typeof a.total === 'number') return a.total > 0 ? 'found-exact' : 'not-observed';
  return (a.results?.length ?? 0) > 0 || a.outcome === 'found-exact' || a.outcome === 'found-other' ? 'found-exact' : 'not-observed';
}

/** "about 1,230" style label for a site: estimate. */
export function countLabel(n: number | undefined): string {
  if (n === undefined) return 'Not checked';
  if (n === 0) return 'None shown';
  return `About ${n.toLocaleString('en')}`;
}

/** Summary outcome of a URL in one engine: the most positive of its latest checks. */
export function urlOutcome(records: VisibilityRecord[], url: string, engine: VisibilityEngine): VisibilityRecord | null {
  const order: VisibilityOutcome[] = ['found-exact', 'found-other', 'not-observed', 'failed', 'not-checked'];
  const mine = [...latest(records).values()].filter((r) => r.url === url && r.engine === engine && r.kind !== 'domain-site');
  mine.sort((a, b) => order.indexOf(a.outcome) - order.indexOf(b.outcome));
  return mine[0] ?? null;
}
