// lib/crawl/findings.ts
// Turns a crawl and its analysis into a ranked list of findings, each with
// the affected URLs as a table (also used for the CSV export).
import type { HreflangReport } from './hreflang';
import type { CrawlRecord } from './engine';
import type { SiteAnalysis, LinkProblem } from './analyze';
import type { ResourceCheck, ResourceKind } from './types';
import { clustersAt, pairsAt, type ContentDuplicates } from './duplicates';
import { pairStatus } from './dupExport';
import { PROBE_LABEL } from './soft404';
import { ENGINE_STATUS_LABEL } from './engineStatus';
import { metaOverview, META_LIMITS, type MetaProblem } from './overview';
import { structuredReport, missingAltReport, redirectReport } from './diagnostics';

export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low' | 'advice';
export type FindingGroup = 'links' | 'duplicates' | 'indexing' | 'content' | 'resources' | 'international';

export interface Finding {
  id: string;
  severity: FindingSeverity;
  group: FindingGroup;
  title: string;
  fix: string;
  why: string;
  count: number;
  columns: string[];
  rows: string[][];
  /** When count is not the number of rows: what one row is ("link", "URL in a group"). */
  rowUnit?: string;
}

export const LARGE_IMAGE = 500 * 1024;
/** Pages a file is used on; the list keeps the first RESOURCE_PAGES, the total says how many there are. */
const usedOn = (r: { from: string[]; usedOn?: number }) => r.from.join('\n') + ((r.usedOn ?? 0) > r.from.length ? `\n(${r.from.length} of ${r.usedOn} pages listed)` : '');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "1 internal link points" / "3 internal links point". */
const verb = (n: number, one: string, many: string) => (n === 1 ? one : many);
const linkRows = (list: LinkProblem[], withTarget = false) => list.map((p) => [p.from, p.to, p.anchor || '(no anchor text)', withTarget ? p.target ?? '' : String(p.status || '')]);

export function buildFindings(records: CrawlRecord[], a: SiteAnalysis, resources: (ResourceCheck & { kind: ResourceKind; from: string[]; usedOn?: number })[], opts: { mode: 'spider' | 'sitemap' | 'list'; dup?: { result: ContentDuplicates; threshold: number } | null; hreflang?: HreflangReport }): Finding[] {
  const out: Finding[] = [];
  const add = (f: Omit<Finding, 'count'> & { count?: number }) => { const count = f.count ?? f.rows.length; if (count > 0) out.push({ ...f, count }); };
  const rowOf = new Map(a.rows.map((r) => [r.url, r]));
  const fetched = records.filter((r) => r.ms !== 0 && !r.blockedByRobots);
  const html = fetched.filter((r) => r.isHtml && r.status >= 200 && r.status < 300);
  const indexable = html.filter((r) => rowOf.get(r.key)?.indexable);
  // Pages served over plain HTTP (not redirected to HTTPS).
  const insecure = html.filter((r) => /^http:\/\//i.test(r.finalUrl || r.url));
  add({ id: 'http-pages', severity: 'high', group: 'indexing', title: `${plural(insecure.length, 'page')} served over HTTP without HTTPS`, fix: 'Serve every page over HTTPS and redirect HTTP to HTTPS with a 301', why: 'Browsers mark HTTP pages as not secure, Google prefers the HTTPS version, and anything sent over HTTP can be read or changed on the way.', columns: ['URL'], rows: insecure.map((r) => [r.url]) });

  // Exact URL, language and target evidence, including unverified declarations.
  for (const code of new Set(opts.hreflang?.problems.map(p => p.code) ?? [])) {
    const problems = opts.hreflang!.problems.filter(p => p.code === code);
    for (const severity of new Set(problems.map(p => p.severity))) {
      const rows = problems.filter(p => p.severity === severity);
      add({ id: 'hreflang-' + code + '-' + severity, severity, group: 'international', title: 'Hreflang: ' + code.replaceAll('-', ' '), fix: 'Review the source, language and target; use reciprocal, self-referencing, canonical indexable URLs. Verify unknown targets in an appropriate crawl.', why: 'Search engines can ignore inconsistent or invalid alternate-language declarations.', columns: ['Source URL', 'Language', 'Target URL', 'Evidence'], rows: rows.map(p => [p.page, p.lang, p.target, p.detail]) });
    }
  }
  // ---- status and indexing ----
  const server = fetched.filter((r) => r.status >= 500);
  add({ id: 'server-errors', severity: 'critical', group: 'indexing', title: `${plural(server.length, 'URL')} answer with a server error (5xx)`, fix: 'Check the server logs and fix the errors', why: 'Google slows down crawling of a site that returns server errors and drops URLs that keep failing.', columns: ['URL', 'Status'], rows: server.map((r) => [r.key, String(r.status)]) });
  const failed = fetched.filter((r) => !r.status && r.error);
  add({ id: 'no-response', severity: 'high', group: 'indexing', title: `${plural(failed.length, 'URL')} did not answer`, fix: 'Check that these URLs load; time-outs and refused connections look like server errors to Google', why: 'A crawler that gets no answer cannot index the page.', columns: ['URL', 'Error'], rows: failed.map((r) => [r.key, r.error || '']) });
  const unread = fetched.filter((r) => r.status >= 200 && r.status < 300 && r.error);
  add({ id: 'not-read', severity: 'medium', group: 'indexing', title: `${plural(unread.length, 'page')} answered but could not be read`, fix: 'Crawl these pages again; if it repeats, check for scripts that reload or redirect the page after it loads', why: 'Their links and content are missing from this crawl, so linking and duplicate results for them are incomplete.', columns: ['URL', 'Error'], rows: unread.map((r) => [r.key, r.error || '']) });
  // ---- soft 404s and conflicting directives ----
  const ix = a.indexability;
  const mp = ix.missingPages;
  const probeRows = mp.probes.map((p) => [p.url, PROBE_LABEL[p.cls], String(p.status || ''), p.finalUrl, p.chain.join(' → '), p.detail]);
  const probeCols = ['Test URL', 'Result', 'Status', 'Final URL', 'Redirect chain', 'Detail'];
  if (mp.verdict === 'soft-404') add({ id: 'soft-404-site', severity: 'critical', group: 'indexing', title: 'URLs that cannot exist answer 200 instead of 404', fix: 'Make the server answer 404 (or 410) for URLs that do not exist', why: 'Every mistyped or deleted URL then looks like a real page: Google reports them as soft 404s and wastes crawling on them, and broken links stay invisible.', columns: probeCols, rows: probeRows });
  else if (mp.verdict === 'redirect-home' || mp.verdict === 'redirect') add({ id: 'soft-404-site', severity: 'high', group: 'indexing', title: mp.verdict === 'redirect-home' ? 'URLs that cannot exist redirect to the home page' : 'URLs that cannot exist redirect to an unrelated page', fix: 'Answer 404 or 410 for URLs that do not exist; redirect a removed page only to its closest replacement', why: 'Google treats redirects of missing pages to unrelated pages as soft 404s; visitors land somewhere else without knowing why.', columns: probeCols, rows: probeRows });
  else if (mp.verdict === 'inconclusive') add({ id: 'soft-404-site-inconclusive', severity: 'advice', group: 'indexing', title: 'The missing-page test was inconclusive', fix: 'Check how the server answers a URL that does not exist (it should be 404 or 410); allow the crawler through bot protection, or test again later', why: 'Access restrictions (401/403), rate limits (429), server errors (5xx) and timeouts hide how the site answers a missing page. This is not a pass.', columns: probeCols, rows: probeRows });
  add({ id: 'soft-404', severity: 'high', group: 'indexing', title: `${plural(ix.soft404.length, 'page')} answer 200 but look like error pages (soft 404)`, fix: 'Answer 404 or 410 for pages that no longer exist (or redirect them to a close replacement); give real pages real content', why: 'Google drops soft 404s from the index and reports them in Search Console. Detected by this tool from several signals, not confirmed by a search engine: check each page.', columns: ['URL', 'Level', 'Confidence', 'Signals', 'Similarity to the error page', 'Words', 'Fix'], rows: ix.soft404.map((x) => [x.url, x.level === 'probable' ? 'Probable' : 'Suspected', `${Math.round(x.confidence * 100)}%`, x.signals.join('\n'), x.templateSimilarity === null ? '' : `${Math.round(x.templateSimilarity * 100)}%`, String(x.wordCount), x.fix]), count: ix.soft404.length });
  add({ id: 'redirect-to-home', severity: 'medium', group: 'indexing', title: `${plural(ix.toHome.length, 'URL')} redirect to the home page`, fix: 'Redirect each removed page to its closest replacement (a similar page, the category), or answer 410', why: 'Google treats a redirect from a removed page to the home page as a soft 404, so the old page’s signals are lost. The listed URLs are the problem, not the home page.', columns: ['URL', 'Status', 'Redirect chain'], rows: ix.toHome.map((x) => [x.url, String(x.status), x.chain]), count: ix.toHome.length });
  // ---- Google and Bing ----
  add({ id: 'engine-differences', severity: 'medium', group: 'indexing', title: `${plural(ix.engineDifferences.length, 'URL')} treated differently for Google and Bing`, fix: 'Check that engine-specific rules (robots.txt groups for Googlebot or bingbot, googlebot or bingbot meta tags, prefixed X-Robots-Tag values) are intended', why: 'An engine-specific rule left over from a test or plugin can keep a page out of one search engine while it looks fine in the other.', columns: ['URL', 'Google', 'Why (Google)', 'Bing', 'Why (Bing)'], rows: ix.engineDifferences.map((d) => [d.url, ENGINE_STATUS_LABEL[d.google.status], d.google.reason, ENGINE_STATUS_LABEL[d.bing.status], d.bing.reason]) });
  const robotsConflicts = ix.conflicts.filter((c) => c.kind === 'robots');
  add({ id: 'robots-conflicts', severity: 'high', group: 'indexing', title: `${plural(new Set(robotsConflicts.map((c) => c.url)).size, 'page')} with conflicting robots directives`, fix: 'Keep one clear instruction per page: index or noindex, and no canonical to another URL on a noindex page', why: 'With mixed signals Google applies the most restrictive one, so pages meant to rank can drop out, and a noindex with a canonical sends opposite instructions.', columns: ['URL', 'Conflict'], rows: robotsConflicts.map((c) => [c.url, c.detail]), count: new Set(robotsConflicts.map((c) => c.url)).size , rowUnit: 'conflict' });
  const canonConflicts = ix.conflicts.filter((c) => c.kind === 'canonical');
  add({ id: 'canonical-conflicts', severity: 'medium', group: 'indexing', title: `${plural(new Set(canonConflicts.map((c) => c.url)).size, 'page')} with canonical problems`, fix: 'Give each page one canonical in <head> that points to an indexable URL answering 200', why: 'Google ignores canonicals that conflict, sit in <body> or point to redirects, errors or noindex pages, and picks a canonical itself.', columns: ['URL', 'Problem'], rows: canonConflicts.map((c) => [c.url, c.detail]), count: new Set(canonConflicts.map((c) => c.url)).size , rowUnit: 'conflict' });
  const refresh = ix.conflicts.filter((c) => c.kind === 'refresh');
  add({ id: 'meta-refresh', severity: 'low', group: 'indexing', title: `${plural(refresh.length, 'page')} use a meta refresh`, fix: 'Use a 301 redirect on the server instead', why: 'Search engines follow meta refreshes less reliably than server redirects, and they confuse visitors and assistive technology.', columns: ['URL', 'Refresh'], rows: refresh.map((c) => [c.url, c.detail]) });
  add({ id: 'broken-links', severity: 'high', group: 'links', title: `${plural(a.internal.toBroken.length, 'internal link')} ${verb(a.internal.toBroken.length, 'points', 'point')} to broken pages`, fix: 'Update the links or redirect the missing pages to the best match', why: 'Broken internal links waste crawl budget, lose link equity and send visitors to error pages.', columns: ['Linked from', 'Broken URL', 'Anchor text', 'Status'], rows: linkRows(a.internal.toBroken), count: a.internal.toBroken.length });
  const chains = records.filter((r) => r.redirects.length > 1);
  add({ id: 'redirect-chains', severity: 'medium', group: 'links', title: `${plural(chains.length, 'redirect chain')}`, fix: 'Redirect straight to the final URL', why: 'Each hop costs time and crawl budget; Google follows up to 10 hops and may give up on longer chains.', columns: ['URL', 'Hops', 'Final URL'], rows: chains.map((r) => [r.key, r.redirects.map((h) => `${h.status}`).join(' → '), r.finalUrl]) });
  add({ id: 'links-to-redirects', severity: 'medium', group: 'links', title: `${plural(a.internal.toRedirects.length, 'internal link')} ${verb(a.internal.toRedirects.length, 'points', 'point')} to redirects`, fix: 'Link to the final URL directly', why: 'Internal links through redirects slow crawling and pass link equity less reliably.', columns: ['Linked from', 'Redirecting URL', 'Anchor text', 'Redirects to'], rows: linkRows(a.internal.toRedirects, true), count: a.internal.toRedirects.length });
  add({ id: 'links-to-canonicalised', severity: 'low', group: 'links', title: `${plural(a.internal.toCanonicalised.length, 'internal link')} ${verb(a.internal.toCanonicalised.length, 'points', 'point')} to canonicalised pages`, fix: 'Link to the canonical URL instead', why: 'Linking to a URL whose canonical is another page sends mixed signals about which URL to index.', columns: ['Linked from', 'Linked URL', 'Anchor text', 'Its canonical'], rows: linkRows(a.internal.toCanonicalised, true), count: a.internal.toCanonicalised.length });
  add({ id: 'links-to-noindex', severity: 'low', group: 'links', title: `${plural(a.internal.toNoindex.length, 'internal link')} ${verb(a.internal.toNoindex.length, 'points', 'point')} to noindex pages`, fix: 'Check that these pages should really stay out of the index, or link elsewhere', why: 'Prominent links to pages excluded from the index are often a sign of a mistake.', columns: ['Linked from', 'noindex URL', 'Anchor text', 'Status'], rows: linkRows(a.internal.toNoindex), count: a.internal.toNoindex.length });

  const orphanRows = a.internal.orphans.map((u) => [u, rowOf.get(u) ? (rowOf.get(u)!.indexable ? 'Indexable' : rowOf.get(u)!.reason || '') : 'Not crawled: no crawled page links to it']);
  add({ id: 'not-reached', severity: 'advice', group: 'links', title: `${plural(a.internal.notReached.length, 'orphan candidate')}: sitemap URLs not verified`, fix: 'Let the crawl finish, or raise the URL or depth limit, to check whether these pages are linked', why: 'The crawl stopped before it could fetch these URLs or every page that might link to them, so they are candidates, not confirmed orphans.', columns: ['URL'], rows: a.internal.notReached.map((u) => [u]) });
  add({ id: 'orphans', severity: 'medium', group: 'links', title: `${plural(orphanRows.length, 'confirmed orphan page')}: in the ${opts.mode === 'list' ? 'list' : 'sitemap'}, answer 200, and no crawled page links to them`, fix: 'Link to them from related pages (categories, related items, articles), or remove them from the sitemap', why: 'Search engines find and value pages mostly through internal links. A page only in the sitemap gets little link equity.', columns: ['URL', 'State'], rows: orphanRows });
  if (opts.mode === 'spider') {
    const deep = a.internal.deepPages;
    add({ id: 'deep-pages', severity: deep.length > html.length * 0.1 ? 'medium' : 'low', group: 'links', title: `${plural(deep.length, 'indexable page')} more than 3 clicks from the start page`, fix: 'Link to important pages from higher up: menus, hub pages, categories, related content', why: 'Pages deep in the site get crawled less often and receive less internal link equity.', columns: ['URL', 'Depth', 'Unique inlinks'], rows: deep.map((u) => [u, String(rowOf.get(u)?.depth ?? ''), String(rowOf.get(u)?.uniqueInlinks ?? '')]) });
    add({ id: 'unreachable', severity: 'low', group: 'links', title: `${plural(a.internal.unreachable.length, 'indexable page')} cannot be reached through followed links`, fix: 'Add normal (followed) links to them', why: 'They were found only through nofollow links, canonicals or redirects.', columns: ['URL'], rows: a.internal.unreachable.map((u) => [u]) });
  }
  add({ id: 'nofollow-internal', severity: 'low', group: 'links', title: `${plural(a.internal.nofollowInternal.length, 'internal link')} marked nofollow`, fix: 'Remove nofollow from internal links; to keep pages out of the index use noindex', why: 'nofollow on internal links does not save crawl budget; it only stops link equity from flowing.', columns: ['Linked from', 'Linked URL', 'Anchor text', 'Status'], rows: linkRows(a.internal.nofollowInternal), count: a.internal.nofollowInternal.length });
  const weak = a.internal.orphanCandidates.filter((c) => !c.why.startsWith('No internal links'));
  add({ id: 'orphan-candidates', severity: 'medium', group: 'links', title: `${plural(weak.length, 'indexable page')} that internal links barely reach`, fix: 'Link to these pages with normal (followed) links from related indexable pages, such as categories, hubs and related pages', why: 'Links with nofollow, links from noindex pages and links from deep pagination pass little or nothing; to search engines these pages are close to orphans.', columns: ['URL', 'Why'], rows: weak.map((c) => [c.url, c.why]), count: weak.length });
  add({ id: 'only-generic-anchors', severity: 'low', group: 'links', title: `${plural(a.anchors.onlyGeneric.length, 'indexable page')} linked only with generic or empty anchor text`, fix: 'Use the page’s topic as link text in at least some links ("waterproof hiking boots", "tax advice for freelancers")', why: 'Anchor text is one of the main signals of what a linked page is about; these pages get none.', columns: ['URL'], rows: a.anchors.onlyGeneric.map((u) => [u]), count: a.anchors.onlyGeneric.length });
  add({ id: 'shared-anchors', severity: 'advice', group: 'links', title: `${plural(a.anchors.shared.length, 'anchor text')} pointing to different pages`, fix: 'Use each descriptive anchor for one target page, the one that should rank for it', why: 'The same link text for several pages blurs which page is the best match for that topic, a common sign of keyword cannibalisation.', columns: ['Anchor text', 'Links', 'Target pages'], rows: a.anchors.shared.map((x) => [x.text, String(x.links), x.targets.join('\n')]), count: a.anchors.shared.length });
  add({ id: 'single-inlink', severity: 'advice', group: 'links', title: `${plural(a.internal.singleLinkPages.length, 'indexable page')} linked from only one page`, fix: 'Add contextual links from related pages', why: 'More internal links from relevant pages help search engines understand a page’s importance and topic.', columns: ['URL', 'Linked from'], rows: a.internal.singleLinkPages.map((u) => [u, rowOf.get(u)?.sources[0] ?? '']) });
  add({ id: 'generic-anchors', severity: 'advice', group: 'links', title: `${plural(a.internal.genericAnchors.length, 'internal link')} with empty or generic anchor text`, fix: 'Describe the target: "pricing for small teams" rather than "read more"', why: 'Anchor text tells search engines and screen-reader users what the linked page is about.', columns: ['Linked from', 'Linked URL', 'Anchor text', 'Status'], rows: linkRows(a.internal.genericAnchors), count: a.internal.genericAnchors.length });

  // ---- sitemap hygiene ----
  const inSitemap = records.filter((r) => r.inSitemap);
  const badSitemap = inSitemap.filter((r) => r.ms !== 0 && (r.blockedByRobots || !rowOf.get(r.key)?.indexable));
  add({ id: 'sitemap-non-indexable', severity: 'medium', group: 'indexing', title: `${plural(badSitemap.length, 'sitemap URL')} cannot be indexed`, fix: 'List only indexable, canonical URLs that answer 200 in the sitemap', why: 'Redirects, errors, noindex and canonicalised URLs in the sitemap make it less trustworthy for Google.', columns: ['URL', 'Reason'], rows: badSitemap.map((r) => [r.key, rowOf.get(r.key)?.reason || 'Blocked by robots.txt']) });

  // ---- titles, descriptions, headings ----
  const noTitle = html.filter((r) => !r.title);
  add({ id: 'missing-title', severity: 'high', group: 'content', title: `${plural(noTitle.length, 'page')} without a title`, fix: 'Give every page a unique, descriptive title', why: 'The title is the main text of a search result.', columns: ['URL'], rows: noTitle.map((r) => [r.key]) });
  const dupT = a.duplicates.titles;
  add({ id: 'duplicate-titles', severity: 'medium', group: 'duplicates', title: `${plural(dupT.reduce((n, g) => n + g.urls.length, 0), 'indexable page')} share a title with another page`, fix: 'Write a unique title for each page', why: 'Identical titles make pages compete with each other and leave searchers unable to tell them apart.', columns: ['Title', 'Pages', 'URLs'], rows: dupT.map((g) => [g.value, String(g.urls.length), g.urls.join('\n')]), count: dupT.reduce((n, g) => n + g.urls.length, 0) , rowUnit: 'group of pages with the same title' });
  const noDesc = indexable.filter((r) => !r.metaDescription);
  add({ id: 'missing-description', severity: 'low', group: 'content', title: `${plural(noDesc.length, 'indexable page')} without a meta description`, fix: 'Write a description that sums up the page', why: 'Without one, Google picks a snippet from the page, which may not sell the click.', columns: ['URL'], rows: noDesc.map((r) => [r.key]) });
  const dupD = a.duplicates.descriptions;
  add({ id: 'duplicate-descriptions', severity: 'low', group: 'duplicates', title: `${plural(dupD.reduce((n, g) => n + g.urls.length, 0), 'indexable page')} share a meta description`, fix: 'Write a unique description for each page', why: 'Repeated descriptions are usually replaced by Google and suggest template text.', columns: ['Description', 'Pages', 'URLs'], rows: dupD.map((g) => [g.value, String(g.urls.length), g.urls.join('\n')]), count: dupD.reduce((n, g) => n + g.urls.length, 0) , rowUnit: 'group of pages with the same description' });
  const noH1 = indexable.filter((r) => !r.h1.length);
  add({ id: 'missing-h1', severity: 'low', group: 'content', title: `${plural(noH1.length, 'indexable page')} without an H1`, fix: 'Add one main heading that names the topic', why: 'The main heading helps readers and search engines confirm what the page is about.', columns: ['URL'], rows: noH1.map((r) => [r.key]) });
  // Lengths, with the same limits as the single-page audit and the Titles and meta descriptions section.
  const meta = metaOverview(indexable, () => true);
  const L = META_LIMITS;
  const withProblem = (field: 'titleProblems' | 'descriptionProblems', p: MetaProblem) => meta.rows.filter((r) => r[field].includes(p));
  const longT = withProblem('titleProblems', 'too-long'), shortT = withProblem('titleProblems', 'too-short');
  const longD = withProblem('descriptionProblems', 'too-long'), shortD = withProblem('descriptionProblems', 'too-short'), sameD = withProblem('descriptionProblems', 'same-as-title');
  add({ id: 'long-titles', severity: 'low', group: 'content', title: `${plural(longT.length, 'indexable page')} with a title over ${L.titleMax} characters`, fix: 'Put the topic and the brand first and keep the title within about 60 characters', why: 'Google cuts titles by pixel width (around 600 px) and often rewrites long ones; the end of the title is then lost.', columns: ['URL', 'Title', 'Characters'], rows: longT.map((r) => [r.url, r.title ?? '', String(r.titleLength)]) });
  add({ id: 'short-titles', severity: 'advice', group: 'content', title: `${plural(shortT.length, 'indexable page')} with a title under ${L.titleMin} characters`, fix: 'Describe the page more fully: topic, qualifier and brand', why: 'Very short titles often say too little to win the click, and Google may replace them with text from the page.', columns: ['URL', 'Title', 'Characters'], rows: shortT.map((r) => [r.url, r.title ?? '', String(r.titleLength)]) });
  add({ id: 'long-descriptions', severity: 'advice', group: 'content', title: `${plural(longD.length, 'indexable page')} with a meta description over ${L.descMax} characters`, fix: 'Put the key information in the first 150 characters', why: 'Google shows roughly 150-160 characters on desktop and fewer on phones; the rest is cut.', columns: ['URL', 'Description', 'Characters'], rows: longD.map((r) => [r.url, r.description ?? '', String(r.descriptionLength)]) });
  add({ id: 'short-descriptions', severity: 'advice', group: 'content', title: `${plural(shortD.length, 'indexable page')} with a meta description under ${L.descMin} characters`, fix: 'Sum up what the page offers and why to click, in about 120-160 characters', why: 'Short descriptions are often replaced by Google with text taken from the page.', columns: ['URL', 'Description', 'Characters'], rows: shortD.map((r) => [r.url, r.description ?? '', String(r.descriptionLength)]) });
  add({ id: 'description-same-as-title', severity: 'advice', group: 'content', title: `${plural(sameD.length, 'indexable page')} whose meta description repeats the title`, fix: 'Write a description that adds to the title: what the page offers and why to click', why: 'A description identical to the title wastes the snippet and is usually rewritten by Google.', columns: ['URL', 'Text'], rows: sameD.map((r) => [r.url, r.title ?? '']) });
  const dupH = a.duplicates.h1s;
  add({ id: 'duplicate-h1', severity: 'low', group: 'duplicates', title: `${plural(dupH.reduce((n, g) => n + g.urls.length, 0), 'indexable page')} share an H1`, fix: 'Make the main heading specific to each page', why: 'Identical main headings on different pages blur which page answers which query.', columns: ['H1', 'Pages', 'URLs'], rows: dupH.map((g) => [g.value, String(g.urls.length), g.urls.join('\n')]), count: dupH.reduce((n, g) => n + g.urls.length, 0) , rowUnit: 'group of pages with the same H1' });

  // ---- duplicate content ----
  if (opts.dup) {
    const { result: dup, threshold } = opts.dup;
    const pct = Math.round(threshold * 100);
    // Exact copies: a group is a problem when at least two of its pages are indexable and none points to another.
    const exactRows: string[][] = [];
    let exactPages = 0;
    dup.exactGroups.forEach((g, i) => {
      const states = g.urls.map((u) => rowOf.get(u));
      const open = states.filter((r) => r?.indexable && !r.canonicalised).length;
      if (open >= 2) exactPages += g.urls.length;
      if (open < 2) return; // handled with canonicals or noindex: listed in the Duplicate content section
      for (const [n, u] of g.urls.entries()) exactRows.push([String(i + 1), u, states[n]?.indexable ? 'Indexable' : states[n]?.reason ?? 'Not crawled', states[n]?.canonical ?? '']);
    });
    add({ id: 'exact-duplicates', severity: 'high', group: 'duplicates', title: `${plural(exactPages, 'indexable page')} have exactly the same main content as another`, fix: 'Merge the pages, or point the copies to the original with a canonical or a 301', why: 'Google indexes one version and filters the rest; you decide which only if you say so.', columns: ['Group', 'URL', 'Indexability', 'Canonical'], rows: exactRows, count: exactPages });
    const near = pairsAt(dup, threshold).filter((p) => p.kind === 'near' && pairStatus(rowOf.get(p.a), rowOf.get(p.b)) === 'issue');
    const clusterOf = new Map<string, number>();
    for (const c of clustersAt(dup, threshold)) for (const u of c.urls) clusterOf.set(u, c.id);
    const nearUrls = new Set(near.flatMap((p) => [p.a, p.b]));
    const nearClusters = new Set(near.map((p) => clusterOf.get(p.a)));
    add({ id: 'near-duplicates', severity: 'medium', group: 'duplicates', title: `${plural(nearUrls.size, 'indexable page')} with near-duplicate content: ${plural(near.length, 'pair')} in ${plural(nearClusters.size, 'group')} (${pct}% similar or more)`, fix: 'Make each page clearly different (specific details, data, media, FAQs), consolidate the pages, or point the copies to the main version with a canonical', why: 'Pages whose main text is mostly the same are often treated as duplicates: search engines index one and filter the others. This is not the same as keyword cannibalisation, which needs search-query data to confirm.', columns: ['Page', 'Similar page', 'Similarity', 'Group'], rows: near.map((p) => [p.a, p.b, `${(p.similarity * 100).toFixed(1)}%${p.method === 'estimate' ? ' (estimated)' : ''}`, String(clusterOf.get(p.a) ?? '')]), count: near.length });
    const copied = dup.shared.filter((x) => x.kind === 'content');
    add({ id: 'copied-passages', severity: 'advice', group: 'duplicates', title: `${plural(copied.length, 'paragraph')} copied between pages`, fix: 'Write the text for each page, or keep the shared part short', why: 'Shared navigation, legal text, booking conditions and specification tables are set aside; these paragraphs are main content repeated on a few pages.', columns: ['Text', 'Pages', 'URLs'], rows: copied.map((x) => [x.text, String(x.urls.length), x.urls.join('\n')]) });
  }
  add({ id: 'param-variants', severity: 'low', group: 'duplicates', title: `${plural(a.duplicates.paramVariants.length, 'path')} linked with URL parameters`, fix: 'Link to the clean URL; give parameter versions a canonical to it', why: 'Parameter variants (sorting, tracking, sessions) create duplicate URLs and spread crawling over copies.', columns: ['Path', 'Variants', 'Examples'], rows: a.duplicates.paramVariants.map((v) => [v.path, String(v.variants.length), v.variants.join('\n')]) });
  add({ id: 'case-slash-variants', severity: 'low', group: 'duplicates', title: `${plural(a.duplicates.caseOrSlashVariants.length, 'URL')} also linked with different case or trailing slash`, fix: 'Use one form everywhere and redirect the others', why: 'Servers usually treat these as different URLs, which creates duplicates.', columns: ['URL shape', 'Variants'], rows: a.duplicates.caseOrSlashVariants.map((v) => [v.path, v.variants.join('\n')]) });
  add({ id: 'cannibalisation', severity: 'advice', group: 'duplicates', title: `${plural(a.duplicates.cannibalisation.length, 'group')} of pages that may target the same topic`, fix: 'A hypothesis only: check in Search Console whether several of these URLs rank for the same queries before you merge or re-target them', why: 'Their titles and H1s share most of their keywords. Only search-query and ranking data can show whether they actually compete.', columns: ['Shared words', 'URLs', 'Titles'], rows: a.duplicates.cannibalisation.map((c) => [c.shared.join(', '), c.urls.join('\n'), c.titles.join('\n')]) });

  // ---- content and speed ----
  const thin = indexable.filter((r) => r.wordCount > 0 && r.wordCount < 150);
  add({ id: 'thin', severity: 'advice', group: 'content', title: `${plural(thin.length, 'indexable page')} with fewer than 150 words of main content`, fix: 'Check that these pages meet the search intent; word count alone says little', why: 'Very short pages are often thin category, tag or placeholder pages.', columns: ['URL', 'Words'], rows: thin.map((r) => [r.key, String(r.wordCount)]) });
  const slow = html.filter((r) => r.ms > 1500 && !r.rendered);
  add({ id: 'slow', severity: 'low', group: 'indexing', title: `${plural(slow.length, 'page')} took over 1.5 s to download`, fix: 'Check server response time (caching, hosting)', why: 'Slow responses reduce how much Google crawls and delay the page for visitors.', columns: ['URL', 'Time (ms)'], rows: slow.sort((x, y) => y.ms - x.ms).map((r) => [r.key, String(r.ms)]) });

  // ---- resources ----
  const brokenRes = resources.filter((r) => r.status >= 400 || (!!r.error && !r.status));
  add({ id: 'broken-resources', severity: 'medium', group: 'resources', title: `${plural(brokenRes.length, 'linked file')} broken (images, PDFs …)`, fix: 'Replace or remove the files', why: 'Missing images and documents look broken to visitors and waste crawl requests.', columns: ['File', 'Type', 'Status', 'Used on'], rows: brokenRes.map((r) => [r.url, r.kind, r.status ? String(r.status) : r.error || '', usedOn(r)]) });
  const large = resources.filter((r) => r.kind === 'image' && (r.bytes ?? 0) > LARGE_IMAGE);
  add({ id: 'large-images', severity: 'medium', group: 'resources', title: `${plural(large.length, 'image')} larger than 500 KB`, fix: 'Compress to WebP or AVIF and serve smaller sizes to phones with srcset', why: 'Large images slow pages down, above all on mobile data, and hurt LCP.', columns: ['Image', 'Size (KB)', 'Used on'], rows: large.sort((x, y) => (y.bytes ?? 0) - (x.bytes ?? 0)).map((r) => [r.url, String(Math.round((r.bytes ?? 0) / 1024)), usedOn(r)]) });
  const resRedirect = resources.filter((r) => r.redirects > 0 && r.status < 400);
  add({ id: 'redirecting-resources', severity: 'advice', group: 'resources', title: `${plural(resRedirect.length, 'file')} served through a redirect`, fix: 'Reference the final URL', why: 'Each redirect adds a round trip before the file loads.', columns: ['File', 'Final URL'], rows: resRedirect.map((r) => [r.url, r.finalUrl]) });

  const order: Record<FindingSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3, advice: 4 };
  // ---- structured data (records from 2.0 on carry it) ----
  if (html.some((r) => r.structured)) {
    const sd = structuredReport(records, new Set(indexable.map((r) => r.key)));
    add({ id: 'schema-invalid', severity: 'medium', group: 'content', title: `${plural(sd.invalid.length, 'page')} with invalid structured data`, fix: 'Fix the JSON-LD syntax and add the properties Google requires for the type (see the single-page audit for one page in detail)', why: 'Google ignores a JSON-LD block it cannot parse, and items without required properties are not eligible for rich results.', columns: ['URL', 'Invalid JSON blocks', 'Items with errors', 'First problems'], rows: sd.invalid.map((x) => [x.url, String(x.parseErrors), String(x.invalid), x.errors.join('\n')]) });
    add({ id: 'schema-warnings', severity: 'advice', group: 'content', title: `${plural(sd.warnings.length, 'page')} with structured data warnings`, fix: 'Add the recommended properties where they are true for the page', why: 'Recommended properties are optional, but complete items are more likely to be shown with rich features.', columns: ['URL', 'Items with warnings'], rows: sd.warnings.map((x) => [x.url, String(x.count)]) });
    add({ id: 'schema-deprecated', severity: 'low', group: 'content', title: `${plural(sd.deprecated.length, 'page')} use deprecated types or retired rich results`, fix: 'Replace deprecated types; markup for retired rich results can stay but brings no search feature', why: 'Google no longer shows these rich results, so effort spent on them has no visible effect.', columns: ['URL', 'Deprecated or retired'], rows: sd.deprecated.map((x) => [x.url, x.items.join('\n')]) });
    add({ id: 'schema-inconsistent', severity: 'low', group: 'content', title: `${plural(new Set(sd.inconsistent.map((x) => x.url)).size, 'page')} lack structured data that similar pages have`, fix: 'Check whether these pages are the same kind as the rest of their section; if so, give them the same markup', why: 'When most pages of a section carry a type (e.g. Product or Article) and a few do not, it usually means a template or plugin misses them.', columns: ['URL', 'Section', 'Missing type', 'Share of the section with it'], rows: sd.inconsistent.map((x) => [x.url, x.segment, x.missing, `${x.share} %`]), count: new Set(sd.inconsistent.map((x) => x.url)).size, rowUnit: 'missing type' });
  }
  // ---- images without alt text ----
  if (html.some((r) => r.images)) {
    const alt = missingAltReport(records);
    add({ id: 'images-missing-alt', severity: 'low', group: 'content', title: `${plural(alt.length, 'page')} with images that have no alt attribute`, fix: 'Describe informative images in alt; give purely decorative images alt="" so screen readers skip them', why: 'Image search and screen readers rely on alt text. A missing attribute is an accessibility failure (WCAG 1.1.1).', columns: ['URL', 'Images without alt', 'Images on the page'], rows: alt.map((x) => [x.url, x.images.join('\n'), String(x.total)]) });
  }
  // ---- redirects ----
  const rd = redirectReport(records);
  add({ id: 'redirect-loops', severity: 'high', group: 'links', title: `${plural(rd.loops.length, 'URL')} end in a redirect loop or too many redirects`, fix: 'Fix the redirect rules so each URL reaches a final page in one hop', why: 'Search engines and visitors never reach a page behind a loop.', columns: ['URL', 'Error', 'Hops'], rows: rd.loops.map((x) => [x.url, x.error, x.hops]) });
  add({ id: 'temporary-redirects', severity: 'low', group: 'links', title: `${plural(rd.temporary.length, 'URL')} redirect temporarily (302, 303 or 307)`, fix: 'Use 301 or 308 for moves that are permanent', why: 'With a temporary redirect, search engines may keep the old URL in the index and its signals are consolidated more slowly.', columns: ['URL', 'Status', 'Redirects to'], rows: rd.temporary.map((x) => [x.url, String(x.status), x.to]) });
  add({ id: 'redirect-downgrade', severity: 'high', group: 'indexing', title: `${plural(rd.downgrade.length, 'URL')} redirect from HTTPS to HTTP`, fix: 'Redirect to the HTTPS version of the target', why: 'A downgrade exposes visitors to an insecure connection and sends mixed signals about the preferred protocol.', columns: ['URL', 'Hops', 'Final URL'], rows: rd.downgrade.map((x) => [x.url, x.hops, x.finalUrl]) });
  return out.sort((x, y) => order[x.severity] - order[y.severity] || y.count - x.count);
}
