// lib/fetch/canonicalTarget.ts
//
// Fetches the canonical URL once (without following redirects) to confirm
// Google can use it: it loads, is HTML, indexable, not blocked, and declares
// itself as canonical.
import { requestUrl, type RequestResult } from './request';
import { headSignalsFromHtml, xRobotsTagNoindex } from '../checks/hreflang';
import { canonicalFromLinkHeader } from '../checks/canonical';
import { normalizeUrlForComparison } from '../audit/shared';
import { isAllowed, type ParsedRobots } from '../checks/robots';
import type { CanonicalTargetCheck } from '../audit/types';
import type { Fetcher } from './hreflangCluster';

const header = (h: RequestResult['headers'], name: string) => {
  const v = h[name];
  return Array.isArray(v) ? v.join(', ') : v ?? null;
};

/**
 * @param robots Parsed robots.txt of the audited page's host; used only when
 *   the canonical is on the same host.
 */
export async function checkCanonicalTarget(url: string, pageUrl: string, robots: ParsedRobots | null, fetcher: Fetcher = requestUrl): Promise<CanonicalTargetCheck> {
  const out: CanonicalTargetCheck = { url, status: 0, state: 'unverified' };
  try {
    const target = new URL(url);
    if (robots && target.host === new URL(pageUrl).host) out.blockedByRobots = !isAllowed(robots, target.pathname + target.search);
  } catch {}

  let res: RequestResult;
  try {
    res = await fetcher({ url, method: 'GET', timeout: 8000, followRedirects: false, maxBodySize: 3 * 1024 * 1024 });
  } catch (e) {
    out.error = e instanceof Error ? e.message : 'Connection error';
    return out;
  }
  out.status = res.status;
  if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
    out.state = 'redirect';
    try { out.location = new URL(String(res.headers.location), url).href; } catch { out.location = String(res.headers.location); }
    return out;
  }
  if (res.status === 404 || res.status === 410) { out.state = 'broken'; return out; }
  // 401/403/429/5xx: bot walls and outages say nothing about the page.
  if (res.status < 200 || res.status >= 300) { out.error = `HTTP ${res.status}`; return out; }

  out.state = 'ok';
  out.contentType = header(res.headers, 'content-type');
  out.notHtml = !!out.contentType && !/html/i.test(out.contentType);
  const head = out.notHtml ? null : headSignalsFromHtml(res.body || '');
  out.noindex = /\b(noindex|none)\b/.test(head?.robotsMeta || '') || xRobotsTagNoindex(header(res.headers, 'x-robots-tag'));
  const declared = head?.canonical ?? canonicalFromLinkHeader(header(res.headers, 'link'));
  try { out.canonical = declared ? new URL(declared, url).href : null; } catch { out.canonical = null; }
  out.canonicalIsOther = !!out.canonical && normalizeUrlForComparison(out.canonical) !== normalizeUrlForComparison(url);
  return out;
}
