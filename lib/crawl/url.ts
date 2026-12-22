// lib/crawl/url.ts
// URL normalisation and crawl scope. Runs in the browser and in tests.

export type ParamHandling = 'keep' | 'strip-tracking' | 'strip-all' | 'skip';
export type SubdomainHandling = 'same-host' | 'subdomains';

export interface ScopeSettings {
  startUrl: string;
  subdomains: SubdomainHandling;
  params: ParamHandling;
  /** Extra parameter names to remove, e.g. "sessionid, sort". */
  stripParams: string[];
  include: string[];
  exclude: string[];
}

const TRACKING = /^(utm_[a-z]+|gclid|gbraid|wbraid|fbclid|msclkid|dclid|yclid|mc_[a-z]+|_ga|_gl|igshid|ref_src|srsltid)$/i;

/** host without a leading www. */
export const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, '');

/**
 * The key a URL is stored under: no fragment, lower-case host, no default
 * port, parameters handled as configured and sorted. Returns null for URLs
 * the crawl skips (other schemes, or parameters when set to skip).
 */
export function normaliseUrl(raw: string, s: Pick<ScopeSettings, 'params' | 'stripParams'>): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  u.hash = '';
  u.hostname = u.hostname.toLowerCase();
  if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) u.port = '';
  const strip = new Set(s.stripParams.map((p) => p.trim().toLowerCase()).filter(Boolean));
  const kept: [string, string][] = [];
  for (const [k, v] of u.searchParams) {
    if (s.params === 'strip-all') continue;
    if (strip.has(k.toLowerCase())) continue;
    if (s.params === 'strip-tracking' && TRACKING.test(k)) continue;
    kept.push([k, v]);
  }
  if (s.params === 'skip' && kept.length) return null;
  kept.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  u.search = kept.length ? '?' + kept.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&') : '';
  return u.href;
}

/** A user pattern: "re:" + a regular expression, or text with * wildcards; matched anywhere in the URL. */
export function compilePattern(p: string): RegExp | null {
  const t = p.trim();
  if (!t) return null;
  try {
    if (/^re:/i.test(t)) return new RegExp(t.slice(3).trim(), 'i');
    return new RegExp(t.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*'), 'i');
  } catch {
    return null;
  }
}

export interface Scope {
  /** Same site as the start URL (by host or subdomain setting). */
  isInternal(url: string): boolean;
  /** Internal, and allowed by the include and exclude patterns. */
  shouldCrawl(url: string): boolean;
  /** Patterns that could not be compiled. */
  invalid: string[];
}

export function makeScope(s: ScopeSettings): Scope {
  const start = new URL(s.startUrl);
  const host = start.hostname.toLowerCase();
  const base = bareHost(host);
  const invalid: string[] = [];
  const compile = (list: string[]) => list.map((p) => { const r = compilePattern(p); if (!r && p.trim()) invalid.push(p); return r; }).filter((r): r is RegExp => !!r);
  const include = compile(s.include);
  const exclude = compile(s.exclude);
  const isInternal = (url: string) => {
    let h: string;
    try { h = new URL(url).hostname.toLowerCase(); } catch { return false; }
    if (s.subdomains === 'subdomains') return h === base || h.endsWith('.' + base);
    // www and non-www count as the same host: one usually redirects to the other.
    return bareHost(h) === base;
  };
  return {
    invalid,
    isInternal,
    shouldCrawl(url: string) {
      if (!isInternal(url)) return false;
      if (include.length && !include.some((r) => r.test(url))) return false;
      return !exclude.some((r) => r.test(url));
    },
  };
}
