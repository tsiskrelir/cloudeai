// lib/audit/types.ts
import type { AiStyleData } from '../checks/aiStyle';
import type { PageSpeedRun } from '../fetch/pagespeed';
import type { SitemapFindings, SitemapSampleResult } from '../fetch/sitemap';
import type { LlmsTxtValidation } from '../checks/llmsTxt';
import type { HostingInfo } from '../fetch/hosting';
import type { ParityResult } from '../render/snapshot';
import type { LinkManifest, LinkCheckAttachment } from './linkCheck';

/* ============================================================================
 * CORE ENUMS & PRIMITIVES
 * ========================================================================== */

export type Severity = 'critical' | 'high' | 'medium' | 'low';

export type FetchMethod = 'url' | 'html';

export interface FetchResult {
  html: string;
  status: number;
  finalUrl: string;
  headers: import('http').IncomingHttpHeaders;
}

export type RenderMethod = 'ssr' | 'csr' | 'static' | 'unknown';

/* ============================================================================
 * SITE TREE
 * ========================================================================== */

export interface SiteTreeNode {
  path: string;
  fullUrl: string;
  children: SiteTreeNode[];
  isCurrentPage?: boolean;
  status?: number;
  inSitemap?: boolean;
}

/* ============================================================================
 * AUDIT ISSUES
 * ========================================================================== */

export type CheckStatus = 'passed' | 'failed' | 'warning' | 'not-tested' | 'not-applicable' | 'inconclusive';
export interface VerificationCheck { id: string; label: string; status: CheckStatus; evidence: string }

export type CategoryId = 'indexing' | 'onpage' | 'content' | 'structured' | 'links' | 'performance' | 'mobile' | 'international' | 'security' | 'ai';

export interface CategoryScore {
  id: CategoryId;
  label: string;
  /** 0-100, by the same rules as the overall score, applied to this area's issues. */
  score: number;
  /** Importance for this page type, 1 (minor) to 3 (major). */
  weight: number;
  /** False when the area does not apply (International without hreflang). */
  applicable: boolean;
  issues: number;
  warnings: number;
  /** How the figure was reached, in words. */
  basis: string;
}

export type PageType = 'home' | 'article' | 'product' | 'category' | 'local-business' | 'service' | 'event' | 'contact' | 'about' | 'legal' | 'other';

export interface PageTypeExpectation {
  id: string;
  label: string;
  /** null: could not be judged. */
  met: boolean | null;
  detail?: string;
}

export interface PageTypeData {
  type: PageType;
  label: string;
  confidence: 'high' | 'medium' | 'low';
  /** What pointed to this type. */
  evidence: string[];
  /** Area weights for this type (overrides of the defaults). */
  weights: Partial<Record<CategoryId, number>>;
  /** What this kind of page should have, checked. */
  expectations: PageTypeExpectation[];
  /** One line on what matters most for this kind of page. */
  focus: string;
}

export interface AuditIssue {
  readonly status?: 'warning' | 'failed';
  readonly id: string;
  readonly severity: Severity;
  readonly category: string;
  /** Score area, when it cannot be told from id and category. */
  readonly group?: CategoryId;
  readonly issue: string;
  readonly location: string;
  readonly fix: string;
  readonly current?: string;
  readonly details?: string;
}

/* ============================================================================
 * TECHNICAL SEO
 * ========================================================================== */

export interface SiteTreeData {
  tree: SiteTreeNode;
  totalUrls: number;
  /** URLs placed in the tree (the sitemap can hold more). */
  displayedUrls: number;
  sitemapUrls: string[];
  currentPagePath: string[];
  issues: { url: string; issue: string; status?: number }[];
}

export interface TextMeta {
  value: string;
  visibleTitle?: string; // H1 tag content (visible title on page)
  length: number;
  isOptimal: boolean;
}

export interface CanonicalTargetCheck {
  url: string;
  status: number;
  /** ok: 2xx; redirect: 3xx; broken: 404/410; unverified: timeout, bot wall, 5xx. */
  state: 'ok' | 'redirect' | 'broken' | 'unverified';
  location?: string;
  error?: string;
  contentType?: string | null;
  notHtml?: boolean;
  noindex?: boolean;
  /** The canonical the target itself declares. */
  canonical?: string | null;
  canonicalIsOther?: boolean;
  blockedByRobots?: boolean;
}

export interface CanonicalData {
  /** The canonical as written (HTML <head> first, else the HTTP Link header). */
  href: string | null;
  /** Number of canonical tags in <head>. */
  count: number;
  isCrossDomain: boolean;
  valid?: boolean;
  /** Absolute canonical URL, when valid. Missing in reports saved before v1.2. */
  resolved?: string | null;
  source?: 'html' | 'header' | null;
  headerHref?: string | null;
  /** Canonical tags outside <head>, which Google ignores. */
  bodyCount?: number;
  /** Different URLs declared across <head> and the Link header. */
  distinctCount?: number;
  /** True when the canonical is this URL; null when the page URL is unknown (pasted HTML). */
  isSelf?: boolean | null;
  relative?: boolean;
  ogUrl?: string | null;
  /** URL audits: the fetched canonical URL, when it is not this page. */
  target?: CanonicalTargetCheck;
}

export interface TechnicalData {
  title: TextMeta;
  metaDesc: TextMeta;

  canonical: CanonicalData;

  robots: {
    meta: string | null;
    hasNoindex: boolean;
    hasNofollow: boolean;
    xRobotsTag: string | null;
    /** Directives per search engine (robots + googlebot; robots + bingbot and msnbot). */
    engines?: Record<import('@/lib/crawl/types').SearchEngine, import('@/lib/crawl/types').EngineDirectives>;
  };

  robotsTxt: {
    state?: 'found' | 'missing' | 'invalid' | 'server-error' | 'unverified';
    /** HTTP status of the robots.txt answer. */
    status?: number;
    /** Larger than Google's 500 KiB limit. */
    truncated?: boolean;
    /** Syntax errors (lines Google ignores) and warnings. */
    errors?: string[];
    warnings?: string[];
    /** Notes on non-Google directives found (Content-Signal, Clean-param, ...). */
    notes?: string[];
    found: boolean;
    content: string | null;
    blocksAll: boolean;
    /** robots.txt disallows this page for Googlebot. */
    blocksPage?: boolean;
    /** robots.txt disallows this page for bingbot. */
    blocksBingbot?: boolean;
    hasSitemap: boolean;
    sitemaps?: string[];
  };

  sitemap: {
    found: boolean;
    url: string | null;
    urlCount?: number;
    pageInSitemap?: boolean;
    sitemapCount?: number; // Number of sitemap files read
    truncated?: boolean;
    /** Sitemap files read (first 30). */
    files?: string[];
    discoveredBy?: 'robots' | 'common-location';
    findings?: SitemapFindings;
    /** Listed URLs that robots.txt disallows for Googlebot. */
    blockedByRobots?: { count: number; examples: string[] };
    errors?: string[];
  };

  siteTree?: SiteTreeData;

  /** Where the site is hosted (URL audits only). */
  hosting?: HostingInfo;
  /** Soft 404 check: this page's signals and the site's answer to URLs that cannot exist. */
  soft404?: import('@/lib/audit/soft404Check').SinglePageSoft404;

  llmsTxt: {
    found: boolean;
    mentioned: boolean;
    /** The first 20,000 characters, for display. */
    content?: string;
    contentType?: string;
    /** 200 with an HTML page instead of a text file. */
    softMissing?: boolean;
    fullTxt?: boolean | null;
    validation?: Omit<LlmsTxtValidation, 'links'>;
    /** A sample of the file's links on this site, fetched. */
    linkCheck?: { checked: number; broken: { url: string; status: number }[]; redirects: { url: string; location: string }[] };
  };

  language: string | null;
  charset: string | null;

  viewport: {
    content: string | null;
    isMobileOptimized: boolean;
  };

  favicon: boolean;
  appleTouchIcon: boolean;
  manifestJson: boolean;
  themeColor: string | null;

  // Site-wide checks (populated by API)
  wwwRedirect?: {
    wwwRedirectsToNonWww: boolean;
    nonWwwRedirectsToWww: boolean;
    bothAccessible: boolean;
    preferredVersion: 'www' | 'non-www' | 'unknown';
    issue?: string;
  };

  httpsRedirect?: {
    httpRedirectsToHttps: boolean;
    httpsAccessible: boolean;
    httpAccessible: boolean;
    issue?: string;
  };

  sitemapValidation?: SitemapSampleResult;
}

/* ============================================================================
 * INTERNATIONAL SEO
 * ========================================================================== */

export interface HreflangTag {
  hreflang: string;
  href: string;
  /** Set when the annotation came from the HTTP Link header instead of <head>. */
  source?: 'header';
}

/** One alternate URL of the hreflang set, fetched and checked for a return link. */
export interface HreflangAlternateCheck {
  href: string;
  /** Codes this page gives the URL (several when e.g. "en" and "x-default" share it). */
  codes: string[];
  /** HTTP status of the first response (0 = no response). */
  status: number;
  state: 'ok' | 'redirect' | 'broken' | 'unverified';
  location?: string;
  error?: string;
  noindex?: boolean;
  /** Absolute canonical of the alternate, when it declares one. */
  canonical?: string | null;
  canonicalIsOther?: boolean;
  /** The alternate's own hreflang set contains this page. */
  returnLink?: boolean;
  /** Codes the alternate uses for this page. */
  returnCodes?: string[];
  /** Codes the alternate uses for itself. */
  selfCodes?: string[];
  /** Size of the alternate's hreflang set. */
  setSize?: number;
}

export interface HreflangClusterData {
  /** Distinct alternate URLs other than this page. */
  total: number;
  checked: number;
  alternates: HreflangAlternateCheck[];
}

export interface InternationalData {
  hreflangs: HreflangTag[];
  hasXDefault: boolean;
  hasSelfReference: boolean;
  canonicalInHreflang: boolean;
  langMatchesHreflang: boolean;
  contentMatchesHreflang: boolean;
  selfHreflangLang: string | null;
  issues: string[];
  duplicateHreflangs: string[];
  nonCanonicalHreflangs: string[];
  /** Well-formed codes that are not ISO 639-1 / ISO 3166-1 alpha-2 (en-UK, jp, es-419), with the reason. */
  nonIsoCodes?: string[];
  /** Languages of the page text by share (under 10 % left out). */
  contentLanguages?: { lang: string; share: number }[];
  /** The language the page says it is in: its own hreflang, else <html lang> when it has hreflang. */
  declaredForContent?: string | null;
  /** Share of the text in that language (0-1), null when nothing is declared. */
  declaredShare?: number | null;
  /** Alternates fetched and cross-checked (URL audits only). */
  cluster?: HreflangClusterData;
}

/* ============================================================================
 * CONTENT & READABILITY
 * ========================================================================== */

export interface ReadabilityData {
  fleschScore: number;
  fleschGrade: string;
  avgSentenceLength: number;
  avgSyllablesPerWord: number;
  complexWordPercentage: number;
  /** Language whose formula was used (absent when no score could be computed). */
  language?: string;
}

export interface KeywordDensityItem {
  word: string;
  count: number;
  percentage: number;
}

export interface ContentData {
  headings: Record<'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6', string[]>;
  wordCount: number;
  characterCount: number;
  sentenceCount: number;
  paragraphCount: number;
  readingTime: number;
  titleH1Duplicate: boolean;
  duplicateParagraphs: number;

  /** AI-style figure (0 when not assessed); kept for saved reports. Prefer aiStyle. */
  aiScore: number;
  aiPhrases: string[];
  /** Writing-style signals typical of model text. Missing in reports saved before v1.2. */
  aiStyle?: AiStyleData;

  readability: ReadabilityData;
  keywordDensity: KeywordDensityItem[];
  longTailKeywords: { phrase: string; count: number }[];

  /** ISO 639-1 code (639-3 where none exists), or null if it could not be told. */
  detectedLanguage: string | null;
  /** True when there was enough text for a reliable guess. */
  languageConfident: boolean;
  /** Language the readability score is based on (declared lang first). */
  readabilityLanguage: string | null;
  titleLanguage: string | null;
  titleContentLangMismatch: boolean;
}

/* ============================================================================
 * LINKS
 * ========================================================================== */

export interface LinkItem {
  href: string;
  /** First anchor text (image links: the image's alt text). */
  text: string;
  /** How often the page links to this URL. */
  count?: number;
  /** Distinct anchor texts used for this URL (up to 5). */
  anchors?: string[];
  /** rel values seen on links to this URL (nofollow, sponsored, ugc, noopener, …). */
  rel?: string;
  target?: string;
  /** Same site, other host (www variant or subdomain). */
  otherHost?: boolean;
}

export interface RedirectLinkItem extends LinkItem {
  status: number;
  location: string;
}

export interface BrokenLinkItem extends LinkItem {
  status: number;
  error?: string;
  reason?: string;  // Why the link is broken
  htmlTag?: string; // Full HTML tag for display
}

export interface LinkData {
  /** All <a href>: internal + external + samePage + contact + other. */
  total: number;
  internal: number;
  external: number;
  /** href="#..." jumps within this page. */
  samePage: number;
  /** mailto: and tel: links. */
  contact: number;
  /** javascript:, empty and other non-navigational hrefs. */
  other: number;

  broken: number;
  brokenList: BrokenLinkItem[];

  genericAnchors: number;
  genericAnchorsList: LinkItem[];

  nofollow: number;
  sponsored: number;
  ugc: number;

  unsafeExternalCount: number;

  hasFooterLinks: boolean;
  hasNavLinks: boolean;

  internalTargetCount?: number;
  externalTargetCount?: number;
  internalUrls?: LinkItem[];
  externalUrls?: LinkItem[];
  paginationUrls?: LinkItem[];

  redirectLinks?: number;
  redirectList?: RedirectLinkItem[];

  brokenExternalLinks?: number;
  brokenExternalList?: BrokenLinkItem[];

  brokenInternalLinks?: number;
  brokenInternalList?: BrokenLinkItem[];

  /** Every unique target, for the link manifest. Not enumerable: never serialized into results. */
  allTargets?: { internal: string[]; external: string[] };
}

/* ============================================================================
 * IMAGES
 * ========================================================================== */

export interface ImageItem {
  src: string;
  alt: string;
}

export interface ImageListItem {
  src: string;
  /** Absolute URL, to match the measured file sizes. */
  url?: string | null;
  alt: string;
  width: string | null;
  height: string | null;
  id: string | null;
  className: string | null;
  format: string | null;
  hasAlt: boolean;
  hasDimensions: boolean;
}

export interface ImageData {
  total: number;
  withoutAlt: number;
  withEmptyAlt: number;
  withoutDimensions: number;
  lazyLoaded: number;
  lazyAboveFold: number;
  clickableWithoutAlt: number;
  decorativeCount: number;
  largeImages: number;
  modernFormats: number;
  srcsetCount: number;

  brokenCount?: number;
  brokenList?: ImageItem[];

  imageUrls?: ImageItem[];
  imageTargetCount?: number;
  imageList?: ImageListItem[];
  pngList?: ImageListItem[];

  // Lists for displaying issues
  withoutAltList?: { src: string; context: string; elementId?: string | null; snippet?: string }[];
  withoutDimensionsList?: { src: string; alt: string; elementId?: string | null; snippet?: string }[];
  emptyAltList?: { src: string; context: string; elementId?: string | null; snippet?: string }[];

  imageSizeAnalysis?: {
    checked: number;
    largeCount: number;
    oldFormatCount: number;
    largeList: { src: string; size: string; type: string | null }[];
    oldFormatList: { src: string; type: string | null }[];
    /** Every measured file: absolute URL, size in bytes, content type. */
    sizes?: { src: string; bytes: number; type: string | null }[];
    /** Images found on the page with a URL; only the first ones are measured. */
    candidates?: number;
  };
}

/* ============================================================================
 * SCHEMA
 * ========================================================================== */

export interface SchemaItem {
  index: string;
  type: string;
  id?: string;
  /** No errors. Warnings and notes do not make an item invalid. */
  valid: boolean;
  /** Invalid JSON or values, or a property Google requires for the item's rich result. */
  errors: string[];
  /** Google-recommended properties missing, plain-string authors, relative URLs, dangling @id references. */
  warnings: string[];
  /** Retired rich results, deprecated types. */
  notes: string[];
  /** The Google rich result this type is for, if any. */
  richResult?: { feature: string; status: 'eligible' | 'missing-required' | 'retired' | 'restricted' };
  /** Results saved before errors/warnings were split. */
  issues?: string[];
}

export interface SchemaData {
  /** Entities found (plus one per block of invalid JSON). valid + invalid = count. */
  count: number;
  types: string[];
  valid: number;
  invalid: number;
  /** <script type="application/ld+json"> blocks that are not valid JSON. */
  parseErrors: number;
  withWarnings: number;
  details: SchemaItem[];

  missingContext: number;
  /** Several unlinked descriptions of the site owner (Organization, LocalBusiness, ...). */
  duplicateEntities: string[];
  /** Rich results this markup targets that Google no longer shows. */
  retiredFeatures: string[];
  deprecatedTypes: { type: string; replacement: string }[];
  /** Date of the rule set used. */
  rulesDate: string;

  hasWebSiteSearch: boolean;
  hasBreadcrumb: boolean;
  hasOrganization: boolean;
  hasFAQ: boolean;
  hasHowTo: boolean;
}

/* ============================================================================
 * SOCIAL META
 * ========================================================================== */

export interface SocialMeta {
  title: string | null;
  description: string | null;
  image: string | null;
  url?: string | null;
}

export interface SocialData {
  og: SocialMeta & {
    type: string | null;
    siteName: string | null;
    locale: string | null;
  };

  twitter: SocialMeta & {
    card: string | null;
    site: string | null;
    creator: string | null;
  };

  isComplete: boolean;
  hasArticleTags: boolean;
}

export interface SocialSignals {
  /** The site's own social profiles linked from the page. */
  profiles: { platform: string; url: string; handle?: string }[];
  /** Platforms with share links or buttons on the page. */
  shareButtons: string[];
  /** Share widget scripts (AddToAny, ShareThis, …). */
  shareWidgets: string[];
  /** Embedded social content. */
  embeds: string[];
  /** Organization/Person sameAs URLs in the structured data. */
  sameAs: string[];
  /** Linked profiles missing from sameAs. */
  notInSameAs: string[];
  /** og:title, og:description and og:image are all set, so shared links get a preview card. */
  ogReady: boolean;
  twitterCard: string | null;
  twitterSite: string | null;
}

/* ============================================================================
 * TECHNOLOGY
 * ========================================================================== */

export type SiteProfileId = 'general' | 'wordpress' | 'ecommerce' | 'local' | 'professional' | 'publisher' | 'multilingual' | 'travel';
/** The kinds of site detected (or chosen), with considerations for each. They never change scores. */
export interface SiteProfileData {
  chosen: SiteProfileId | null;
  profiles: { id: SiteProfileId; label: string; reason: string; considerations: string[] }[];
}

export interface TechStack {
  /** Server-side languages, each with the evidence it was inferred from. */
  languages: { name: string; evidence: string }[];
  server: string | null;
  poweredBy: string | null;
  generator: string | null;
  cms: string[];
  /** Hosted site builder: the server language is not visible. */
  hostedPlatform: string | null;
  plugins: { kind: 'plugin' | 'theme' | 'module' | 'extension' | 'app'; platform: string; slug: string; name: string; version?: string; evidence?: string }[];
  libraries: { name: string; version?: string }[];
}

export interface CssReport {
  files: { source: string; bytes: number; rules: number; declarations: number; errors: number; important: number; vendorPrefixed: number; hacks: number; unknownProperties: number; invalidValues: number; parseErrors: number }[];
  problems: { source: string; line: number | null; kind: 'parse' | 'unknown-property' | 'invalid-value'; property?: string; message: string; snippet: string }[];
  totals: { bytes: number; rules: number; declarations: number; errors: number; important: number; vendorPrefixed: number; hacks: number; unknownProperties: number; invalidValues: number; parseErrors: number };
  /** Linked stylesheets found, and how many could be fetched. */
  linked: number;
  fetched: number;
  inlineBlocks: number;
  styleAttributes: number;
  failed?: { url: string; reason: string }[];
}

/* ============================================================================
 * ACCESSIBILITY
 * ========================================================================== */

export interface AriaData {
  landmarks: Record<
    'main' | 'nav' | 'header' | 'footer' | 'aside' | 'search' | 'form' | 'region',
    number
  >;

  ariaLabels: number;
  ariaDescribedby: number;
  ariaLabelledby: number;
  ariaHidden: number;
  ariaLive: number;
  ariaExpanded: number;

  roles: string[];
  missingLandmarks: string[];
}

export interface AccessibilityData {
  buttonsWithoutLabel: number;
  inputsWithoutLabel: number;
  linksWithoutText: number;
  iframesWithoutTitle: number;
  skippedHeadings: string[];

  hasSkipLink: boolean;
  hasLangAttribute: boolean;
  clickableImagesWithoutAlt: number;
  positiveTabindex: number;

  hasMainLandmark: boolean;
  hasNavLandmark: boolean;
  hasFocusVisible: boolean;

  colorContrastIssues: number;
  contrastDetails: {
    lowContrastElements: { element: string; text: string; foreground: string; background: string; ratio: number; wcagAA: boolean; wcagAAA: boolean; section?: string; css?: string }[];
    passedWCAG_AA: boolean;
    passedWCAG_AAA: boolean;
    score: number; // 0-100
    sectionIssues?: { section: string; count: number }[];
    contrastIssuesList?: { type: string; count: number; details: { element: string; foreground: string; background: string; ratio: number; wcagAA: boolean; wcagAAA: boolean; css?: string }[] }[];
  };
  contrastIssuesList?: { type: string; count: number; details: { element: string; foreground: string; background: string; ratio: number; wcagAA: boolean; wcagAAA: boolean; css?: string }[] }[];
  tablesWithoutHeaders: number;
  autoplayMedia: number;

  aria: AriaData;
}

/* ============================================================================
 * DOM & PERFORMANCE
 * ========================================================================== */

export interface DOMData {
  totalElements: number;
  maxDepth: number;
  averageDepth: number;
  totalNodes: number;
  textNodes: number;
  commentNodes: number;

  inlineStyles: number;
  inlineScripts: number;

  emptyElements: number;
  deprecatedElements: string[];
  duplicateIds: string[];

  elementCounts: Record<string, number>;
}

export interface PerformanceData {
  totalScripts: number;
  totalStylesheets: number;

  /** Classic scripts without async/defer in <head>: they delay the first render. */
  renderBlockingScripts: number;
  /** Classic scripts without async/defer in <body>: they pause parsing of everything after them. */
  parserBlockingBodyScripts: number;
  /** Stylesheets in <head> that apply to screens (not media="print"). */
  renderBlockingStyles: number;

  asyncScripts: number;
  deferScripts: number;
  moduleScripts: number;

  inlineScripts: number;
  inlineStyles: number;

  preloads: number;
  preloadsWithoutAs: number;
  preconnects: number;
  prefetches: number;
  dnsPrefetches: number;

  fontsWithoutDisplay: number;
  webFonts: number;

  criticalCssInlined: boolean;
  hasServiceWorker: boolean;

  htmlSize: number;
  estimatedWeight: string;
}

/* ============================================================================
 * SECURITY
 * ========================================================================== */

export interface SecurityData {
  isHttps: boolean;

  mixedContentCount: number;
  mixedContentUrls: string[];

  protocolRelativeCount: number;

  hasCSP: boolean;
  hasXFrameOptions: boolean;
  hasXContentTypeOptions: boolean;
  hasReferrerPolicy: boolean;
  hasCORS: boolean;

  formWithoutAction: number;
  passwordFieldWithoutAutocomplete: number;

  ssl?: {
    valid: boolean;
    inconclusive?: boolean;
    issuer?: string;
    validFrom?: string;
    validTo?: string;
    daysUntilExpiry?: number;
    error?: string;
  };

  securityHeaders?: {
    headers: Record<string, string | null>;
    score: number;
    issues: string[];
  };
}

/* ============================================================================
 * PLATFORM & TRUST
 * ========================================================================== */

export interface PlatformData {
  cms: string[];
  frameworks: string[];
  analytics: string[];
  advertising: string[];

  renderMethod: RenderMethod;
  isCSR: boolean;
  isPWA: boolean;
  hasAMP: boolean;
}

export interface TrustSignalsData {
  hasAboutPage: boolean;
  hasContactPage: boolean;
  hasPrivacyPage: boolean;
  hasTermsPage: boolean;
  hasCookiePolicy: boolean;

  hasAuthor: boolean;
  hasPublishDate: boolean;
  hasModifiedDate: boolean;
  hasCopyright: boolean;

  hasAddress: boolean;
  hasPhone: boolean;
  hasEmail: boolean;

  socialLinksCount: number;
  socialPlatforms: string[];

  hasSSLBadge: boolean;
  hasPaymentBadges: boolean;
  hasReviews: boolean;
  hasCertifications: boolean;
}

/* ============================================================================
 * MOBILE FRIENDLINESS
 * ========================================================================== */

export interface MobileData {
  // Viewport
  hasViewport: boolean;
  viewportContent: string | null;
  hasWidthDeviceWidth: boolean;
  hasInitialScale: boolean;
  hasUserScalable: boolean; // user-scalable=no is bad for accessibility

  // Touch & Tap Targets
  smallTapTargets: number; // Elements < 48px that are clickable
  tapTargetsList: { element: string; size: string }[];

  // Text Readability
  smallTextElements: number; // Text < 12px
  usesRelativeFontSizes: boolean; // em, rem, % vs px

  // Responsive Design
  hasMediaQueries: boolean;
  mediaQueryCount: number;
  /** CSS is in external stylesheets the audit does not load, so responsiveness can't be judged. */
  responsiveUnknown?: boolean;
  hasFlexbox: boolean;
  hasGrid: boolean;

  // Content Width
  horizontalScrollRisk: boolean; // Fixed widths > 100vw
  fixedWidthElements: number;
  fixedWidthList?: { width: string; context: string; elementId?: string | null; snippet?: string }[];

  // Mobile-specific Meta
  hasThemeColor: boolean;
  hasAppleMobileWebAppCapable: boolean;
  hasAppleTouchIcon: boolean;
  hasManifest: boolean;

  // Responsive Images
  responsiveImagesCount: number; // srcset or picture, among srcsetCandidates
  /** Images large enough for srcset to matter (not SVG, not declared ≤200px wide). */
  srcsetCandidates: number;
  totalImages: number;

  // Mobile Score
  score: number;
  issues: string[];
}

/* ============================================================================
 * EXTERNAL RESOURCES
 * ========================================================================== */

export interface ExternalResource {
  url: string;
  type: 'css' | 'js' | 'font' | 'image' | 'other';
  domain: string;
  isThirdParty: boolean;
}

export interface ExternalResourcesData {
  // Stylesheets
  cssFiles: { url: string; isThirdParty: boolean }[];
  cssCount: number;

  // JavaScript
  jsFiles: { url: string; isThirdParty: boolean; async: boolean; defer: boolean; module: boolean; blocking: 'head' | 'body' | null }[];
  jsCount: number;

  // Fonts
  fontFiles: { url: string; format: string | null }[];
  fontCount: number;
  googleFonts: string[]; // Font family names from Google Fonts

  // Third-party domains
  thirdPartyDomains: string[];
  thirdPartyCount: number;

  // Preconnect/DNS-Prefetch suggestions
  suggestedPreconnects: string[];
}

/* ============================================================================
 * URL STRUCTURE ANALYSIS
 * ========================================================================== */

export interface UrlStructureData {
  url: string;
  length: number;
  isOptimal: boolean; // < 75 chars
  hasQueryParams: boolean;
  queryParamCount: number;
  isDynamic: boolean;
  hasUnderscores: boolean;
  hasUppercase: boolean;
  depth: number; // Number of path segments
  hasTrailingSlash: boolean;
  hasFileExtension: boolean;
  issues: string[];
  // SEO friendliness analysis
  seoScore?: number;
  seoIssues?: { issue: string; severity: 'high' | 'medium' | 'low'; recommendation: string }[];
  details?: {
    length: number;
    hasUnderscores: boolean;
    hasUppercase: boolean;
    hasSpecialChars: boolean;
    hasNumbers: boolean;
    depth: number;
    hasFileExtension: boolean;
    hasDuplicateSlashes: boolean;
    hasTrailingSlash: boolean;
  };
}

/* ============================================================================
 * AUDIT RESULT
 * ========================================================================== */

export interface AuditSummary {
  criticalIssues: number;
  highIssues: number;
  mediumIssues: number;
  lowIssues: number;

  totalChecks: number;
  passedChecks: number;
  warnings?: number;
  failedChecks?: number;
  notTestedChecks?: number;
  notApplicableChecks?: number;
  inconclusiveChecks?: number;
}

export interface AiCrawlerAccess {
  agent: string;
  owner: string;
  /** search: builds an AI search index; user: fetches when a person asks; training: collects model training data. */
  purpose: 'search' | 'user' | 'training';
  /** Allowed by robots.txt for this page; null when robots.txt was not checked. */
  allowed: boolean | null;
}

export interface GeoData {
  aiCrawlers: AiCrawlerAccess[];
  robotsTxtChecked: boolean;
  /** Snippet controls for Google: they also limit what AI Overviews can quote. */
  snippet: { nosnippet: boolean; maxSnippet: number | null; dataNosnippet: number };
  /** Author or about pages this page links to (or names in schema) that robots.txt blocks. */
  blockedTrustPages: { href: string; kind: 'author' | 'about' }[];
  /** WordPress site whose robots.txt blocks /author/ archives. */
  authorArchivesBlocked: boolean;
  businessNames: { source: string; name: string }[];
  nameConflicts: string[];
  /** llms.txt entries (by title) that share one description. */
  llmsDuplicateDescriptions: string[];
  /** Structured data describing another URL or language than this page. */
  schemaPageMismatches: string[];
}

/** One field compared between the server HTML and the browser-rendered page. */
export interface RenderDifference {
  id: string;
  label: string;
  raw: string;
  rendered: string;
  /** What it means for search: 'high' when Google may miss or misread it without rendering. */
  impact: 'high' | 'medium' | 'low';
  note: string;
}

/** Automated accessibility findings from axe-core: a subset of WCAG, never a full audit. */
export interface AxeSummary {
  version: string;
  violations: { id: string; impact: 'minor' | 'moderate' | 'serious' | 'critical' | null; help: string; helpUrl: string; nodes: number; targets: string[] }[];
  /** Rules that need a person to decide (e.g. contrast over images). */
  incomplete: number;
  passes: number;
  error?: string;
}

/** The page loaded in headless Chromium (mobile viewport), compared with the HTML the server sent. */
export interface RenderedAudit {
  url: string;
  finalUrl?: string;
  fetchedAt: string;
  durationMs?: number;
  status?: number | null;
  error?: string;
  raw?: RenderSnapshot;
  rendered?: RenderSnapshot;
  differences?: RenderDifference[];
  /** Script errors thrown while the page loaded. */
  jsErrors?: string[];
  /** Requests the page made that failed (URL and reason). */
  failedRequests?: string[];
  /** Connections the proxy refused: private addresses, other ports, or over the size limit. */
  refusedConnections?: number;
  mobile?: {
    viewportWidth: number; documentWidth: number; horizontalOverflow: boolean; overflowElements?: string[]; viewportMeta: string | null;
    smallTapTargets: number; smallText: number; smallTextShare: number; tapTargetExamples: string[];
    interstitial?: InterstitialFinding | null;
    /** The same page on a 360px screen (small Android phones). */
    narrow?: { viewportWidth: number; documentWidth: number; horizontalOverflow: boolean; overflowElements?: string[] };
  };
  /** The page rendered as a desktop browser, to compare with the mobile version Google indexes. */
  desktop?: { finalUrl?: string; status?: number | null; snapshot?: RenderSnapshot; error?: string };
  parity?: ParityResult;
  /** Small JPEG of the mobile viewport, as a data URL. */
  screenshot?: string;
  /** axe-core run on the rendered mobile page (WCAG 2 A and AA rules), when requested. */
  axe?: AxeSummary;
  /** Replaces the audit's 'mobile-render' verification check. */
  check?: VerificationCheck;
  signature?: string;
}

export interface RenderSnapshot {
  title: string;
  metaDescription: string;
  canonical: string | null;
  robots: string;
  lang: string | null;
  h1: string[];
  wordCount: number;
  internalLinks: number;
  hreflangs: number;
  schemaTypes: string[];
  /** <img> and <picture> sources in the body (optional: older reports lack it). */
  images?: number;
  /** rel="alternate" media URL: the mobile twin of a desktop page. */
  mobileAlternate?: string | null;
}

/** An overlay covering part of the phone screen right after the page loads. */
export interface InterstitialFinding {
  kind: 'popup' | 'app' | 'cookie' | 'legal';
  /** Share of the 412px screen covered, 0-100. */
  coverage: number;
  /** The page cannot be scrolled while it shows. */
  scrollLocked: boolean;
  text: string;
  elements: string[];
}

export interface AuditResult {
  version?: string;
  checks?: VerificationCheck[];
  url: string;
  /** Server HMAC over the result; required to create a share link. */
  signature?: string;
  /** Detected kind of page and what it should have. Missing in reports saved before v1.2. */
  pageType?: PageTypeData;
  /** Scores per area. Missing in reports saved before v1.2; the browser recomputes them from issues. */
  categoryScores?: CategoryScore[];
  /** Weighted average of categoryScores by the page type's weights. */
  profileScore?: number;
  /** PageSpeed Insights runs, added after the audit; each signed on its own (not covered by `signature`). */
  pageSpeed?: { mobile?: PageSpeedRun; desktop?: PageSpeedRun };
  /** Browser-rendered check, added after the audit; signed on its own. */
  rendered?: RenderedAudit;
  /** Signed list of all unique link targets on the page; the only URLs /api/audit/links checks. */
  linkManifest?: LinkManifest;
  /** Full link check, added after the audit in signed batches (not covered by `signature`). */
  linkCheck?: LinkCheckAttachment;
  score: number;
  timestamp: string;
  fetchMethod: FetchMethod;

  summary: AuditSummary;

  technical: TechnicalData;
  international: InternationalData;
  content: ContentData;
  links: LinkData;
  images: ImageData;
  schema: SchemaData;
  social: SocialData;
  accessibility: AccessibilityData;
  dom: DOMData;
  performance: PerformanceData;
  security: SecurityData;
  platform: PlatformData;
  techStack?: TechStack;
  siteProfile?: SiteProfileData;
  socialSignals?: SocialSignals;
  css?: CssReport;
  trustSignals: TrustSignalsData;
  mobile: MobileData;
  externalResources: ExternalResourcesData;

  urlStructure: UrlStructureData;

  geo: GeoData;
  issues: AuditIssue[];
  passed: string[];
}


