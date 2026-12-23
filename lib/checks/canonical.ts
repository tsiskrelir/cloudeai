// lib/checks/canonical.ts
//
// Canonical validation. Google treats rel=canonical as a strong hint, and
// ignores it when the signals conflict: several different canonicals, a
// canonical outside <head>, one that redirects, is broken, noindex or
// blocked, or one that disagrees with the HTTP Link header. These checks
// look for exactly those cases.
import type { AuditIssue, CanonicalData, CanonicalTargetCheck } from '../audit/types';
import { normalizeUrlForComparison } from '../audit/shared';

const TRACKING_PARAM = /^(utm_[a-z]+|gclid|gbraid|wbraid|fbclid|msclkid|dclid|yclid|mc_cid|mc_eid|_ga|_gl|igshid|ref|sessionid|sid|phpsessid|jsessionid|aspsessionid\w*)$/i;
const PAGINATION_PARAM = /^(page|p|pg|paged|seite|pagina|strana|start|offset)$/i;
const PAGINATION_PATH = /\/(?:page|seite|pagina|strana|p)\/(\d+)\/?$/i;

const isRel = (rel: string | null, token: string) => !!rel && rel.toLowerCase().split(/\s+/).includes(token);

/** First rel=canonical URL in an HTTP Link header. */
export function canonicalFromLinkHeader(value: string | string[] | null | undefined): string | null {
  if (!value) return null;
  const text = Array.isArray(value) ? value.join(', ') : value;
  for (const m of text.matchAll(/<([^>]*)>([^<]*)/g)) {
    const rel = m[2].match(/;\s*rel\s*=\s*(?:"([^"]*)"|([^;,\s]*))/i);
    if (rel && isRel(rel[1] ?? rel[2] ?? '', 'canonical')) return m[1].trim();
  }
  return null;
}

const resolve = (href: string | null | undefined, base: string): string | null => {
  if (!href) return null;
  try {
    const u = new URL(href, base);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
};

const stripWww = (host: string) => host.replace(/^www\./i, '').toLowerCase();

/** The page number a URL shows, when it looks like page 2 or later of a series. */
export function paginationPage(url: string): number | null {
  try {
    const u = new URL(url);
    for (const [k, v] of u.searchParams) if (PAGINATION_PARAM.test(k) && /^\d+$/.test(v) && Number(v) > 1) return k.toLowerCase() === 'start' || k.toLowerCase() === 'offset' ? 2 : Number(v);
    const m = u.pathname.match(PAGINATION_PATH);
    return m && Number(m[1]) > 1 ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

/**
 * @param sourceUrl The page's real URL, or '' / 'pasted-html' when unknown:
 *   then checks that compare the canonical with the page are skipped.
 */
export function analyzeCanonical(doc: Document, sourceUrl: string, linkHeader: string | string[] | null | undefined): CanonicalData {
  const pageUrl = /^https?:\/\//i.test(sourceUrl) ? sourceUrl : null;
  // Relative URLs in the HTML resolve against <base href> when there is one (doc.baseURI
  // includes it); the Link header always resolves against the response URL.
  const docBase = /^https?:\/\//i.test(doc.baseURI || '') ? doc.baseURI : null;
  const base = (doc.querySelector('base[href]') && docBase) || pageUrl || doc.baseURI;
  const headerBase = pageUrl || doc.baseURI;
  const all = Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel]')).filter((l) => isRel(l.getAttribute('rel'), 'canonical'));
  const inHead = all.filter((l) => !!l.closest('head'));
  const bodyCount = all.length - inHead.length;
  const htmlHrefs = inHead.map((l) => (l.getAttribute('href') || '').trim());
  const headerHref = canonicalFromLinkHeader(linkHeader);

  // Google uses the HTML canonical in <head>; the Link header counts too, mostly for non-HTML files.
  const href = htmlHrefs[0] ?? headerHref ?? null;
  const source = htmlHrefs.length ? 'html' : headerHref ? 'header' : null;
  const resolved = source === 'header' ? resolve(href, headerBase) : resolve(href, base);
  // Trailing slashes are kept: /page and /page/ are different URLs.
  const distinct = [...new Set([
    ...htmlHrefs.map((h) => normalizeUrlForComparison(resolve(h, base)) || h),
    ...(headerHref ? [normalizeUrlForComparison(resolve(headerHref, headerBase)) || headerHref] : []),
  ])];

  let isCrossDomain = false;
  let isSelf: boolean | null = null;
  if (resolved && pageUrl) {
    try {
      isCrossDomain = stripWww(new URL(resolved).hostname) !== stripWww(new URL(pageUrl).hostname);
    } catch {}
    isSelf = normalizeUrlForComparison(resolved) === normalizeUrlForComparison(pageUrl);
  }
  const ogUrl = doc.querySelector('head meta[property="og:url" i]')?.getAttribute('content')?.trim() || null;

  return {
    href,
    count: htmlHrefs.length,
    valid: !!resolved,
    isCrossDomain,
    resolved,
    source,
    headerHref,
    bodyCount,
    distinctCount: distinct.length,
    isSelf,
    relative: !!href && !/^https?:\/\//i.test(href),
    ogUrl: resolve(ogUrl, base),
  };
}

type Ctx = { sourceUrl: string; noindex: boolean };
const issue = (id: string, severity: AuditIssue['severity'], issueText: string, fix: string, details: string, location = '<head>', warning = false): AuditIssue =>
  ({ id, severity, ...(warning ? { status: 'warning' as const } : {}), category: 'Technical', issue: issueText, location, fix, details });

export function canonicalIssues(c: CanonicalData, { sourceUrl, noindex }: Ctx): AuditIssue[] {
  const out: AuditIssue[] = [];
  const pageUrl = /^https?:\/\//i.test(sourceUrl) ? sourceUrl : null;
  const tag = c.href ? `<link rel="canonical" href="${c.href}">` : '<head>';

  // An empty href="" is a declared but invalid canonical, not a missing one.
  if (c.href == null) {
    if (c.bodyCount) {
      out.push(issue('canonical-in-body', 'high', 'Canonical is outside <head> and ignored', 'Move <link rel="canonical"> into <head>, before any element that is not allowed there (an <img>, <div> or text in <head> ends it early).',
        'Google only reads rel=canonical in <head>. Often the tag is in the source <head>, but an element that is not allowed there (an image, a <div>, stray text, a <noscript> with content) closes the head early, so everything after it counts as <body>.', '<body>'));
    } else {
      out.push(issue('no-canonical', 'low', 'Missing canonical tag', 'Add <link rel="canonical" href="..."> with the URL you want indexed.',
        'Medium priority. Without a canonical, Google picks one itself from duplicates (tracking parameters, trailing slash, http/https, www). A self-referencing canonical makes the choice explicit.', '<head>', true));
    }
    return out;
  }

  if (!c.valid) {
    out.push(issue('invalid-canonical', 'high', 'Invalid or empty canonical URL', 'Declare one valid http(s) canonical URL.', `The canonical "${c.href}" is not a valid http(s) URL, so Google ignores it.`, tag));
    return out;
  }

  if ((c.distinctCount ?? 1) > 1) {
    out.push(issue('multi-canonical', 'high', `Conflicting canonicals (${c.distinctCount} different URLs)`, 'Keep one canonical, in <head> or the Link header, pointing to one URL.',
      `High priority! When a page declares different canonical URLs${c.headerHref && c.count ? ' (here the HTML tag and the HTTP Link header disagree)' : ''}, Google ignores all of them. HTML: ${c.count ? `"${c.href}"` : 'none'}; Link header: ${c.headerHref ? `"${c.headerHref}"` : 'none'}.`, tag));
  } else if (c.count > 1) {
    out.push(issue('duplicate-canonical-tags', 'low', `Canonical declared ${c.count} times`, 'Keep a single <link rel="canonical">.', 'All copies point to the same URL, so Google can use it; a second tag is usually a plugin or theme adding its own.', tag, true));
  }
  if (c.bodyCount) {
    out.push(issue('canonical-in-body', 'medium', 'Extra canonical outside <head>', 'Remove the canonical from <body>.', `Google ignores ${c.bodyCount} canonical tag(s) in <body>. A canonical there often means the <head> was closed early by an element not allowed in it.`, '<body>'));
  }

  const u = new URL(c.resolved!);
  if (c.href.includes('#')) out.push(issue('canonical-fragment', 'low', 'Canonical contains a #fragment', 'Remove the fragment from the canonical URL.', 'Google drops the fragment; the canonical should be the clean URL.', tag, true));
  const tracking = [...u.searchParams.keys()].filter((k) => TRACKING_PARAM.test(k));
  if (tracking.length) out.push(issue('canonical-tracking-params', 'medium', 'Canonical contains tracking or session parameters', 'Point the canonical to the URL without tracking and session parameters.', `Parameters: ${tracking.join(', ')}. Each visitor or campaign would declare a different "main" URL.`, tag));
  if (c.relative) out.push(issue('canonical-relative', 'low', 'Canonical uses a relative URL', 'Use an absolute URL including https:// and the host.', `"${c.href}" is resolved against the address it was fetched from, so the page served on another host or protocol (staging, http, www) declares that host as canonical.`, tag, true));

  if (pageUrl) {
    const page = new URL(pageUrl);
    if (page.protocol === 'https:' && u.protocol === 'http:' && stripWww(page.hostname) === stripWww(u.hostname)) {
      out.push(issue('canonical-http', 'high', 'Canonical points to the http:// version', 'Use the https:// URL as canonical.', 'The page is served over HTTPS but declares the insecure http:// URL as the one to index. Google usually prefers HTTPS and may ignore the hint, or index http.', tag));
    }
    if (!c.isCrossDomain && page.hostname.toLowerCase() !== u.hostname.toLowerCase()) {
      out.push(issue('canonical-host-variant', 'low', `Canonical points to ${u.hostname}, the page is on ${page.hostname}`, 'Redirect the other host variant (301) instead of serving duplicate pages with a canonical.', 'Serving the same page on www and without www (or similar) splits signals; a canonical helps, a redirect fixes it.', tag, true));
    }
    if (c.isCrossDomain) {
      out.push(issue('cross-domain-canonical', 'low', `Canonical points to another domain (${u.hostname})`, 'Check this is intended (syndicated content, a moved site).', `Google will usually index ${c.resolved} instead of this page. Cross-domain canonicals are valid for syndicated content; otherwise this page drops out of search.`, tag, true));
    }
    const pageNo = paginationPage(pageUrl);
    if (pageNo && !c.isSelf && paginationPage(c.resolved!) === null) {
      out.push(issue('canonical-pagination', 'medium', `Page ${pageNo} of a series canonicalises to the first page`, 'Give each page of a series its own self-referencing canonical.',
        'Google: do not use the first page as canonical for later pages. Their content differs, so the hint is likely ignored, and items only linked from later pages may not be found.', tag));
    }
    if (c.isSelf === false && !c.isCrossDomain) {
      out.push(issue('canonicalised-elsewhere', 'low', 'This URL declares another URL as canonical', 'Audit the canonical URL, or make this page self-canonical if it should be indexed.', `Google will usually index ${c.resolved} instead of this URL. Normal for variants (tracking parameters, sorting, print views); a problem if this is the page you want to rank.`, tag, true));
    }
    if (noindex && c.isSelf === false) {
      out.push(issue('canonical-noindex', 'medium', 'Conflicting signals: noindex and a canonical to another URL', 'Use one of them: canonical to consolidate duplicates, or noindex to keep the page out.', 'Google advises against combining noindex with rel=canonical to another URL: noindex can be passed on to the canonical target.', tag));
    }
  }
  if (c.ogUrl && normalizeUrlForComparison(c.ogUrl) !== normalizeUrlForComparison(c.resolved)) {
    out.push(issue('og-url-mismatch', 'low', 'og:url differs from the canonical', 'Set og:url to the canonical URL.', `og:url "${c.ogUrl}" vs canonical "${c.resolved}". Social shares then count for a different URL than the one you index.`, '<meta property="og:url">', true));
  }
  return out;
}

/** Issues from fetching the canonical URL (URL audits, when it is not this page). */
export function canonicalTargetIssues(t: CanonicalTargetCheck): { issues: AuditIssue[]; passed: string[] } {
  const tag = `<link rel="canonical" href="${t.url}">`;
  if (t.state === 'redirect') return { passed: [], issues: [issue('canonical-redirects', 'high', `Canonical URL redirects (HTTP ${t.status})`, 'Point the canonical to the final URL.', `${t.url} redirects to ${t.location || 'another URL'}. Google treats a canonical that redirects as a weak or conflicting signal.`, tag)] };
  if (t.state === 'broken') return { passed: [], issues: [issue('canonical-broken', 'critical', `Canonical URL returns HTTP ${t.status}`, 'Point the canonical to a live page (or to this page).', `${t.url} does not exist. Google ignores the canonical, and if it ever followed it, the page would drop out of search.`, tag)] };
  if (t.state !== 'ok') return { passed: [], issues: [] };
  const out: AuditIssue[] = [];
  if (t.notHtml) out.push(issue('canonical-not-html', 'medium', 'Canonical URL is not an HTML page', 'Point the canonical to the HTML version of the content.', `${t.url} returned ${t.contentType || 'a non-HTML type'}.`, tag));
  if (t.noindex) out.push(issue('canonical-target-noindex', 'high', 'Canonical URL is noindex', 'Remove noindex from the canonical URL, or choose an indexable canonical.', `${t.url} asks not to be indexed. Neither page may then appear in search.`, tag));
  if (t.blockedByRobots) out.push(issue('canonical-blocked', 'high', 'Canonical URL is blocked by robots.txt', 'Allow crawling of the canonical URL in robots.txt.', `Google cannot fetch ${t.url}, so it cannot confirm it as canonical.`, tag));
  if (t.canonicalIsOther) out.push(issue('canonical-chain', 'medium', 'Canonical URL declares yet another canonical', 'Point every duplicate straight at the final canonical URL.', `${t.url} → ${t.canonical}. Chains weaken the hint; Google may pick its own canonical.`, tag));
  return out.length ? { issues: out, passed: [] } : { issues: [], passed: [`Canonical target loads (HTTP ${t.status}), is indexable and self-canonical ✓`] };
}
