// lib/crawl/engineStatus.ts
//
// Technical indexability of a URL for Google and for Bing, from what this crawl
// saw: status and redirects, robots.txt for the engine's token, the engine's
// robots meta and X-Robots-Tag, the canonical, soft 404 signals and whether the
// page could be read (and rendered). "Technically indexable" means nothing
// stops the engine from indexing the URL; it is not proof the URL is indexed.
import { isAllowed, type ParsedRobots } from '../checks/robots';
import type { CrawledPage, SearchEngine } from './types';

export type EngineStatus = 'indexable' | 'non-indexable' | 'crawl-blocked' | 'canonicalised' | 'soft-404' | 'inconclusive' | 'not-tested';
export interface EngineVerdict { status: EngineStatus; reason: string }

export const ENGINE_STATUS_LABEL: Record<EngineStatus, string> = {
  indexable: 'Technically indexable',
  'non-indexable': 'Non-indexable',
  'crawl-blocked': 'Crawl blocked',
  canonicalised: 'Canonicalised',
  'soft-404': 'Suspected soft 404',
  inconclusive: 'Inconclusive',
  'not-tested': 'Not tested',
};
export const ENGINE_LABEL: Record<SearchEngine, string> = { google: 'Google', bing: 'Bing' };
export const ENGINE_TOKEN: Record<SearchEngine, string> = { google: 'Googlebot', bing: 'bingbot' };
export const ENGINES: SearchEngine[] = ['google', 'bing'];

export interface EngineContext {
  /** robots.txt per host: a parsed file, null when the host has none (all allowed), absent when unknown. */
  robotsByHost: Map<string, ParsedRobots | null>;
  /** The crawl asked for a JavaScript render. */
  rendered: boolean;
}

type Rec = Pick<CrawledPage, 'url' | 'status' | 'isHtml' | 'noindex' | 'error' | 'redirects' | 'directives' | 'renderIncomplete' | 'renderNotes'> & { key: string; ms: number; blockedByRobots?: boolean };

export function engineVerdict(r: Rec, engine: SearchEngine, ctx: EngineContext, extra: { redirectTo: string | null; canonical: string | null; canonicalised: boolean; soft404: string | null }): EngineVerdict {
  const name = ENGINE_LABEL[engine];
  let robotsKnown = false;
  try {
    const u = new URL(r.key);
    if (ctx.robotsByHost.has(u.host)) {
      robotsKnown = true;
      const robots = ctx.robotsByHost.get(u.host);
      if (robots && !isAllowed(robots, u.pathname + u.search, ENGINE_TOKEN[engine])) return { status: 'crawl-blocked', reason: `robots.txt of ${u.host} disallows ${ENGINE_TOKEN[engine]}` };
    }
  } catch { /* not a URL */ }
  if (r.blockedByRobots) return { status: 'not-tested', reason: `Not fetched: robots.txt blocks the crawl's user agent${robotsKnown ? `, not ${ENGINE_TOKEN[engine]}` : ''}` };
  if (r.ms === 0) return { status: 'not-tested', reason: 'Not crawled' };
  if (!r.status) return { status: 'inconclusive', reason: `The request failed${r.error ? `: ${r.error}` : ''}` };
  if (r.redirects.length || (r.status >= 300 && r.status < 400)) return { status: 'non-indexable', reason: `Redirects${extra.redirectTo ? ` to ${extra.redirectTo}` : ''}` };
  if (r.status === 429 || r.status === 503) return { status: 'inconclusive', reason: `Temporarily unavailable (HTTP ${r.status}); ${name} retries later` };
  if (r.status >= 500) return { status: 'inconclusive', reason: `Server error (HTTP ${r.status}); ${name} drops the URL if it persists` };
  if (r.status >= 400) return { status: 'non-indexable', reason: `HTTP ${r.status}` };
  if (r.status < 200 || r.status >= 300) return { status: 'inconclusive', reason: `HTTP ${r.status}` };
  if (!r.isHtml) return { status: 'not-tested', reason: 'Not an HTML page; files are outside this check' };
  if (r.error) return { status: 'inconclusive', reason: `Answered, but could not be read: ${r.error}` };
  const d = r.directives?.engines?.[engine];
  const noindex = d ? d.noindex : engine === 'google' ? r.noindex : false;
  if (noindex) return { status: 'non-indexable', reason: `noindex for ${name}${d?.sources.length ? ` (${d.sources.filter((s) => /noindex|none/i.test(s)).join('; ')})` : ''}` };
  if (extra.canonicalised) return { status: 'canonicalised', reason: `Canonical to ${extra.canonical}` };
  if (extra.soft404) return { status: 'soft-404', reason: extra.soft404 };
  if (ctx.rendered && r.renderIncomplete) return { status: 'inconclusive', reason: `The render may be incomplete: ${(r.renderNotes ?? []).join('; ')}` };
  if (!d && engine === 'bing') return { status: 'inconclusive', reason: 'Bing directives were not recorded for this page' };
  return { status: 'indexable', reason: `Nothing stops ${name} from indexing it${robotsKnown ? '' : ' (robots.txt of this host not checked)'}; not proof that it is indexed` };
}
