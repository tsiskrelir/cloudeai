// lib/crawl/issueRegistry.ts
// Which check and category every crawl finding belongs to, which pages it is
// measured against, which column of its table names the affected URL, how
// reliable its detection is, and which root cause it shares with others.
// Findings not listed here fall back to their group (see ruleFor).
import type { Population, SiteCategory } from './scoringTypes';

/** What the scoring engine knows about the crawl, to decide which checks ran. */
export interface ScoringContext {
  mode: 'spider' | 'sitemap' | 'list';
  observed: number;
  html: number;
  indexable: number;
  /** Robots.txt of the start host was read (or is absent: 404 counts as read). */
  robotsRead: boolean;
  /** Sitemaps were read for this crawl. */
  sitemapRead: boolean;
  /** Missing-page (soft 404) probe verdict. */
  probeVerdict: 'untested' | 'inconclusive' | 'decided';
  /** Near-duplicate analysis finished for this crawl. */
  duplicatesAnalysed: boolean;
  /** Linked files (images, PDFs, …) were checked. */
  resourcesChecked: boolean;
  /** Any page declares hreflang, or the hreflang report has declarations. */
  hasHreflang: boolean;
  /** More than one language was detected in <html lang>. */
  multipleLanguages: boolean;
  /** Optional site-wide measurements added by later analyses (Phase 4). */
  measured: { coreWebVitals?: boolean; structuredData?: boolean; mobile?: boolean; accessibility?: boolean; imageAlt?: boolean; rendering?: boolean };
}

export interface CheckDef {
  id: string;
  category: SiteCategory;
  label: string;
  /** Share of the category's coverage (weights within a category add up to 1). */
  weight: number;
  /** Whether the check ran in this crawl; a string explains why not. */
  tested: (c: ScoringContext) => true | string;
  /** Whether the check applies to this site at all. */
  applies?: (c: ScoringContext) => boolean;
}

export interface IssueRule {
  check: string;
  population: Population;
  /** Header names of the columns that hold affected URLs (cells may hold several, one per line). */
  urlColumns: string[];
  /** 0-1: detection reliability. Heuristics count less. */
  confidence: number;
  rootCause?: string;
  /** The finding describes the whole site (e.g. how missing URLs answer), not single pages. */
  siteWide?: boolean;
  /** Reported as inconclusive: the check ran but could not decide (never scored). */
  inconclusive?: boolean;
}

const always = () => true as const;
const spider = (c: ScoringContext) => c.mode === 'spider' || 'Only a crawl that follows links can measure link structure';

export const CHECKS: CheckDef[] = [
  // Crawlability and indexability
  { id: 'http-status', category: 'crawlability', label: 'HTTP status of crawled URLs', weight: 0.28, tested: (c) => c.observed > 0 || 'No URL answered' },
  { id: 'soft-404', category: 'crawlability', label: 'Soft 404s and missing-page handling', weight: 0.22, tested: (c) => c.probeVerdict === 'decided' || c.html > 0 || 'No HTML page and no missing-page test' },
  { id: 'directives', category: 'crawlability', label: 'Robots directives and engine differences', weight: 0.22, tested: (c) => (c.observed > 0 && c.robotsRead) || 'robots.txt could not be read' },
  { id: 'sitemap-indexability', category: 'crawlability', label: 'Sitemap URLs are indexable', weight: 0.18, tested: (c) => c.sitemapRead || 'No sitemap was read in this crawl' },
  { id: 'rendering', category: 'crawlability', label: 'Signals that depend on JavaScript (sampled)', weight: 0.1, tested: (c) => !!c.measured.rendering || 'Raw and rendered HTML were not compared for this crawl' },
  // Canonicalisation and URL integrity
  { id: 'canonical-signals', category: 'canonical', label: 'Canonical tags and headers', weight: 0.35, tested: (c) => c.html > 0 || 'No HTML page' },
  { id: 'redirects', category: 'canonical', label: 'Redirect chains and links to redirects', weight: 0.3, tested: (c) => c.observed > 0 || 'No URL answered' },
  { id: 'canonical-links', category: 'canonical', label: 'Links to canonicalised URLs', weight: 0.15, tested: spider },
  { id: 'url-variants', category: 'canonical', label: 'Parameter, case and slash variants', weight: 0.2, tested: (c) => c.observed > 0 || 'No URL answered' },
  // On-page SEO and metadata
  { id: 'titles', category: 'onpage', label: 'Titles', weight: 0.45, tested: (c) => c.indexable > 0 || 'No indexable page' },
  { id: 'descriptions', category: 'onpage', label: 'Meta descriptions', weight: 0.3, tested: (c) => c.indexable > 0 || 'No indexable page' },
  { id: 'headings', category: 'onpage', label: 'H1 headings', weight: 0.25, tested: (c) => c.indexable > 0 || 'No indexable page' },
  // Content quality and duplication
  { id: 'exact-duplicates', category: 'content', label: 'Exact duplicate content', weight: 0.35, tested: (c) => c.indexable > 0 || 'No indexable page' },
  { id: 'near-duplicates', category: 'content', label: 'Near-duplicate content', weight: 0.35, tested: (c) => c.duplicatesAnalysed || 'The near-duplicate analysis has not finished' },
  { id: 'thin', category: 'content', label: 'Thin content', weight: 0.3, tested: (c) => c.indexable > 0 || 'No indexable page' },
  // Internal linking and architecture
  { id: 'broken-links', category: 'links', label: 'Broken internal links', weight: 0.35, tested: (c) => (c.mode === 'spider' && c.html > 0) || 'Only a crawl that follows links finds broken links' },
  { id: 'orphans', category: 'links', label: 'Orphan and weakly linked pages', weight: 0.25, tested: spider },
  { id: 'depth', category: 'links', label: 'Click depth', weight: 0.2, tested: spider },
  { id: 'link-attributes', category: 'links', label: 'Nofollow and noindex link targets', weight: 0.1, tested: spider },
  { id: 'anchors', category: 'links', label: 'Anchor texts', weight: 0.1, tested: spider },
  // Performance and Core Web Vitals
  { id: 'server-response', category: 'performance', label: 'Server response time', weight: 0.2, tested: (c) => c.observed > 0 || 'No URL answered' },
  { id: 'page-weight', category: 'performance', label: 'Image weight', weight: 0.15, tested: (c) => c.resourcesChecked || 'Linked files were not checked' },
  { id: 'core-web-vitals', category: 'performance', label: 'Core Web Vitals (field and lab)', weight: 0.65, tested: (c) => !!c.measured.coreWebVitals || 'Core Web Vitals were not measured for this crawl' },
  // Structured data
  { id: 'schema', category: 'structured', label: 'Structured data validity and consistency', weight: 1, tested: (c) => !!c.measured.structuredData || 'Structured data was not analysed site-wide for this crawl' },
  // International SEO
  { id: 'hreflang', category: 'international', label: 'hreflang annotations', weight: 1, tested: always, applies: (c) => c.hasHreflang || c.multipleLanguages },
  // Mobile usability and accessibility
  { id: 'image-alt', category: 'mobile', label: 'Image alt attributes', weight: 0.25, tested: (c) => !!c.measured.imageAlt || 'Image alt attributes were not recorded for this crawl' },
  { id: 'mobile', category: 'mobile', label: 'Mobile rendering and parity', weight: 0.45, tested: (c) => !!c.measured.mobile || 'Mobile rendering was not compared site-wide for this crawl' },
  { id: 'accessibility', category: 'mobile', label: 'Automated accessibility checks', weight: 0.3, tested: (c) => !!c.measured.accessibility || 'Accessibility was not tested for this crawl' },
  // Security and technical infrastructure
  { id: 'https', category: 'security', label: 'HTTPS', weight: 0.6, tested: (c) => c.observed > 0 || 'No URL answered' },
  { id: 'resources', category: 'security', label: 'Broken and redirecting files', weight: 0.4, tested: (c) => c.resourcesChecked || 'Linked files were not checked' },
];

const URL = ['URL'];
const FROM = ['Linked from'];

export const ISSUE_RULES: Record<string, IssueRule> = {
  'server-errors': { check: 'http-status', population: 'observed', urlColumns: URL, confidence: 1, rootCause: 'error-response' },
  'no-response': { check: 'http-status', population: 'observed', urlColumns: URL, confidence: 0.9, rootCause: 'error-response' },
  'not-read': { check: 'http-status', population: 'observed', urlColumns: URL, confidence: 0.8, rootCause: 'error-response' },
  'soft-404-site': { check: 'soft-404', population: 'html', urlColumns: [], confidence: 1, siteWide: true },
  'soft-404-site-inconclusive': { check: 'soft-404', population: 'html', urlColumns: [], confidence: 0, siteWide: true, inconclusive: true },
  'soft-404': { check: 'soft-404', population: 'html', urlColumns: URL, confidence: 0.6, rootCause: 'error-response' },
  'redirect-to-home': { check: 'soft-404', population: 'observed', urlColumns: URL, confidence: 0.9, rootCause: 'error-response' },
  'robots-conflicts': { check: 'directives', population: 'html', urlColumns: URL, confidence: 1 },
  'engine-differences': { check: 'directives', population: 'html', urlColumns: URL, confidence: 0.9 },
  'meta-refresh': { check: 'directives', population: 'html', urlColumns: URL, confidence: 1 },
  'sitemap-non-indexable': { check: 'sitemap-indexability', population: 'observed', urlColumns: URL, confidence: 1 },
  'not-reached': { check: 'sitemap-indexability', population: 'observed', urlColumns: URL, confidence: 0 },

  'canonical-conflicts': { check: 'canonical-signals', population: 'html', urlColumns: URL, confidence: 1 },
  'redirect-chains': { check: 'redirects', population: 'observed', urlColumns: URL, confidence: 1, rootCause: 'redirect' },
  'links-to-redirects': { check: 'redirects', population: 'html', urlColumns: FROM, confidence: 1, rootCause: 'redirect' },
  'links-to-canonicalised': { check: 'canonical-links', population: 'html', urlColumns: FROM, confidence: 1 },
  'param-variants': { check: 'url-variants', population: 'observed', urlColumns: ['Variants', 'Examples'], confidence: 0.8, rootCause: 'duplicate-page' },
  'case-slash-variants': { check: 'url-variants', population: 'observed', urlColumns: ['Variants'], confidence: 0.9, rootCause: 'duplicate-page' },

  'missing-title': { check: 'titles', population: 'html', urlColumns: URL, confidence: 1 },
  'duplicate-titles': { check: 'titles', population: 'indexable', urlColumns: ['URLs'], confidence: 1, rootCause: 'duplicate-page' },
  'long-titles': { check: 'titles', population: 'indexable', urlColumns: URL, confidence: 0.8, rootCause: 'title-length' },
  'short-titles': { check: 'titles', population: 'indexable', urlColumns: URL, confidence: 0.8, rootCause: 'title-length' },
  'missing-description': { check: 'descriptions', population: 'indexable', urlColumns: URL, confidence: 1, rootCause: 'description' },
  'duplicate-descriptions': { check: 'descriptions', population: 'indexable', urlColumns: ['URLs'], confidence: 1, rootCause: 'duplicate-page' },
  'long-descriptions': { check: 'descriptions', population: 'indexable', urlColumns: URL, confidence: 0.8, rootCause: 'description' },
  'short-descriptions': { check: 'descriptions', population: 'indexable', urlColumns: URL, confidence: 0.8, rootCause: 'description' },
  'description-same-as-title': { check: 'descriptions', population: 'indexable', urlColumns: URL, confidence: 1, rootCause: 'description' },
  'missing-h1': { check: 'headings', population: 'indexable', urlColumns: URL, confidence: 0.9 },
  'duplicate-h1': { check: 'headings', population: 'indexable', urlColumns: ['URLs'], confidence: 1, rootCause: 'duplicate-page' },

  'exact-duplicates': { check: 'exact-duplicates', population: 'indexable', urlColumns: URL, confidence: 1, rootCause: 'duplicate-page' },
  'near-duplicates': { check: 'near-duplicates', population: 'indexable', urlColumns: ['Page', 'Similar page'], confidence: 0.85, rootCause: 'duplicate-page' },
  'copied-passages': { check: 'near-duplicates', population: 'indexable', urlColumns: ['URLs'], confidence: 0.6 },
  'cannibalisation': { check: 'near-duplicates', population: 'indexable', urlColumns: ['URLs'], confidence: 0.3 },
  'thin': { check: 'thin', population: 'indexable', urlColumns: URL, confidence: 0.6 },

  'broken-links': { check: 'broken-links', population: 'html', urlColumns: FROM, confidence: 1 },
  'orphans': { check: 'orphans', population: 'indexable', urlColumns: URL, confidence: 0.9, rootCause: 'weak-linking' },
  'orphan-candidates': { check: 'orphans', population: 'indexable', urlColumns: URL, confidence: 0.5, rootCause: 'weak-linking' },
  'unreachable': { check: 'orphans', population: 'indexable', urlColumns: URL, confidence: 0.8, rootCause: 'weak-linking' },
  'single-inlink': { check: 'depth', population: 'indexable', urlColumns: URL, confidence: 0.7, rootCause: 'weak-linking' },
  'deep-pages': { check: 'depth', population: 'indexable', urlColumns: URL, confidence: 1, rootCause: 'weak-linking' },
  'nofollow-internal': { check: 'link-attributes', population: 'html', urlColumns: FROM, confidence: 1 },
  'links-to-noindex': { check: 'link-attributes', population: 'html', urlColumns: FROM, confidence: 0.7 },
  'generic-anchors': { check: 'anchors', population: 'html', urlColumns: FROM, confidence: 0.7, rootCause: 'anchors' },
  'only-generic-anchors': { check: 'anchors', population: 'indexable', urlColumns: URL, confidence: 0.7, rootCause: 'anchors' },
  'shared-anchors': { check: 'anchors', population: 'indexable', urlColumns: ['Target pages'], confidence: 0.5, rootCause: 'anchors' },

  'slow': { check: 'server-response', population: 'html', urlColumns: URL, confidence: 0.7 },
  'large-images': { check: 'page-weight', population: 'html', urlColumns: ['Used on'], confidence: 1 },

  'http-pages': { check: 'https', population: 'observed', urlColumns: URL, confidence: 1 },
  'redirect-downgrade': { check: 'https', population: 'observed', urlColumns: URL, confidence: 1 },

  'redirect-loops': { check: 'redirects', population: 'observed', urlColumns: URL, confidence: 1, rootCause: 'error-response' },
  'temporary-redirects': { check: 'redirects', population: 'observed', urlColumns: URL, confidence: 0.9, rootCause: 'redirect' },

  'schema-invalid': { check: 'schema', population: 'html', urlColumns: URL, confidence: 1, rootCause: 'schema' },
  'schema-warnings': { check: 'schema', population: 'html', urlColumns: URL, confidence: 0.5, rootCause: 'schema' },
  'schema-deprecated': { check: 'schema', population: 'html', urlColumns: URL, confidence: 1 },
  'schema-inconsistent': { check: 'schema', population: 'indexable', urlColumns: URL, confidence: 0.5 },
  'cwv-poor': { check: 'core-web-vitals', population: 'sampled', urlColumns: URL, confidence: 1, rootCause: 'cwv' },
  'cwv-needs-improvement': { check: 'core-web-vitals', population: 'sampled', urlColumns: URL, confidence: 1, rootCause: 'cwv' },
  'cwv-lab-slow': { check: 'core-web-vitals', population: 'sampled', urlColumns: URL, confidence: 0.4, rootCause: 'cwv' },
  'render-dependent': { check: 'rendering', population: 'sampled', urlColumns: URL, confidence: 0.8 },
  'mobile-desktop-parity': { check: 'mobile', population: 'sampled', urlColumns: URL, confidence: 0.8 },
  'mobile-usability': { check: 'mobile', population: 'sampled', urlColumns: URL, confidence: 0.9 },
  'a11y-serious': { check: 'accessibility', population: 'sampled', urlColumns: URL, confidence: 0.9, rootCause: 'a11y' },
  'a11y-minor': { check: 'accessibility', population: 'sampled', urlColumns: URL, confidence: 0.6, rootCause: 'a11y' },
  'images-missing-alt': { check: 'image-alt', population: 'html', urlColumns: URL, confidence: 1 },
  'broken-resources': { check: 'resources', population: 'html', urlColumns: ['Used on'], confidence: 1 },
  'redirecting-resources': { check: 'resources', population: 'html', urlColumns: ['Used on'], confidence: 1 },
};

/** Rules for findings with a variable id. */
const PREFIX_RULES: [RegExp, IssueRule][] = [
  [/^hreflang-/, { check: 'hreflang', population: 'html', urlColumns: ['Source URL'], confidence: 1, rootCause: 'hreflang' }],
];

const GROUP_CHECK: Record<string, string> = { links: 'broken-links', duplicates: 'exact-duplicates', indexing: 'http-status', content: 'thin', resources: 'resources', international: 'hreflang' };

/** The rule for a finding id; unknown ids get a cautious default from their group. */
export function ruleFor(id: string, group: string): IssueRule {
  const exact = ISSUE_RULES[id];
  if (exact) return exact;
  for (const [re, rule] of PREFIX_RULES) if (re.test(id)) return rule;
  return { check: GROUP_CHECK[group] ?? 'http-status', population: 'html', urlColumns: [], confidence: 0.5 };
}

export const CHECK_BY_ID = new Map(CHECKS.map((c) => [c.id, c]));
