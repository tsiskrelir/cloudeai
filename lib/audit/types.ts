// lib/audit/types.ts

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

export interface AuditIssue {
  readonly id: string;
  readonly severity: Severity;
  readonly category: string;
  readonly issue: string;
  readonly issueGe: string;
  readonly location: string;
  readonly fix: string;
  readonly fixGe: string;
  readonly current?: string;
  readonly details?: string;
}

/* ============================================================================
 * TECHNICAL SEO
 * ========================================================================== */

export interface TextMeta {
  value: string;
  visibleTitle?: string; // H1 tag content (visible title on page)
  length: number;
  isOptimal: boolean;
}

export interface TechnicalData {
  title: TextMeta;
  metaDesc: TextMeta;

  canonical: {
    href: string | null;
    count: number;
    isCrossDomain: boolean;
  };

  robots: {
    meta: string | null;
    hasNoindex: boolean;
    hasNofollow: boolean;
    xRobotsTag: string | null;
  };

  robotsTxt: {
    found: boolean;
    content: string | null;
    blocksAll: boolean;
    /** robots.txt disallows this page for Googlebot. */
    blocksPage?: boolean;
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
  };

  siteTree?: {
    tree: SiteTreeNode;
    totalUrls: number;
    sitemapUrls: string[];
    currentPagePath: string[];
    issues: { url: string; issue: string; status?: number }[];
  };

  llmsTxt: {
    found: boolean;
    mentioned: boolean;
    content?: string;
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

  sitemapValidation?: {
    checked: number;
    redirects: { url: string; status: number; location: string }[];
    notFound: { url: string; status: number }[];
    errors: { url: string; error: string }[];
  };
}

/* ============================================================================
 * INTERNATIONAL SEO
 * ========================================================================== */

export interface HreflangTag {
  hreflang: string;
  href: string;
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

  aiScore: number;
  aiPhrases: string[];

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
  text: string;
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
  total: number;
  internal: number;
  external: number;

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

  internalUrls?: LinkItem[];
  externalUrls?: LinkItem[];
  paginationUrls?: LinkItem[];

  redirectLinks?: number;
  redirectList?: RedirectLinkItem[];

  brokenExternalLinks?: number;
  brokenExternalList?: BrokenLinkItem[];

  brokenInternalLinks?: number;
  brokenInternalList?: BrokenLinkItem[];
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
  };
}

/* ============================================================================
 * SCHEMA
 * ========================================================================== */

export interface SchemaItem {
  index: string;
  type: string;
  valid: boolean;
  issues: string[];
}

export interface SchemaData {
  count: number;
  types: string[];
  valid: number;
  invalid: number;
  details: SchemaItem[];

  missingContext: number;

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

  renderBlockingScripts: number;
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
  unsafeExternalLinks: number;

  hasCSP: boolean;
  hasXFrameOptions: boolean;
  hasXContentTypeOptions: boolean;
  hasReferrerPolicy: boolean;
  hasCORS: boolean;

  formWithoutAction: number;
  passwordFieldWithoutAutocomplete: number;

  ssl?: {
    valid: boolean;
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
  responsiveImagesCount: number; // srcset or picture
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
  jsFiles: { url: string; isThirdParty: boolean; async: boolean; defer: boolean; module: boolean }[];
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
 * CORE WEB VITALS ESTIMATION
 * ========================================================================== */

export interface CoreWebVitalsData {
  // LCP Risk Indicators
  lcpRisk: 'low' | 'medium' | 'high';
  lcpIssues: string[];
  largestImage?: string;
  heroImageOptimized: boolean;

  // CLS Risk Indicators
  clsRisk: 'low' | 'medium' | 'high';
  clsIssues: string[];
  imagesWithoutDimensions: number;
  dynamicContent: number;

  // FID/INP Risk Indicators
  fidRisk: 'low' | 'medium' | 'high';
  fidIssues: string[];
  longTasks: number; // Large inline scripts
  thirdPartyScripts: number;

  score: number;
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
 * CRAWL BUDGET & INDEXABILITY
 * ========================================================================== */

export interface CrawlData {
  // Indexability
  isIndexable: boolean;
  indexabilityIssues: string[];

  // Redirects
  redirectChainLength: number;
  redirectChain?: { url: string; status: number }[];
  hasRedirectLoop: boolean;

  // Pagination
  hasPagination: boolean;
  paginationMethod?: 'rel-prev-next' | 'load-more' | 'infinite-scroll' | 'numbered';
  hasRelPrev: boolean;
  hasRelNext: boolean;

  // Canonicalization
  canonicalIssues: string[];
  selfCanonical: boolean;

  // Soft 404 Risk
  softFourOFourRisk: boolean;
  thinContent: boolean;

  // Meta Robots
  metaRobots: string | null;
  xRobotsTag: string | null;

  score: number;
}

/* ============================================================================
 * CONTENT QUALITY
 * ========================================================================== */

export interface ContentQualityData {
  // Content Freshness
  hasPublishDate: boolean;
  publishDate?: string;
  hasModifiedDate: boolean;
  modifiedDate?: string;
  contentAge?: number; // Days since publish

  // Content Depth
  isThinContent: boolean;
  wordCount: number;
  uniqueWordRatio: number;

  // Above the Fold
  aboveFoldContent: boolean;
  hasHeroSection: boolean;

  // Duplicate Content Risk
  duplicateParagraphRatio: number;
  boilerplateRatio: number;

  // Content Structure
  hasTableOfContents: boolean;
  hasStructuredContent: boolean;
  listCount: number;
  tableCount: number;

  score: number;
}

/* ============================================================================
 * E-E-A-T SIGNALS
 * ========================================================================== */

export interface EEATData {
  // Experience
  hasOriginalContent: boolean;
  hasFirstPersonNarrative: boolean;

  // Expertise
  hasAuthorBio: boolean;
  authorName?: string;
  hasCredentials: boolean;
  hasExpertSchema: boolean;

  // Authoritativeness
  hasCitations: boolean;
  citationCount: number;
  hasExternalReferences: boolean;
  hasAwards: boolean;

  // Trustworthiness
  hasSecureConnection: boolean;
  hasPrivacyPolicy: boolean;
  hasContactInfo: boolean;
  hasPhysicalAddress: boolean;
  hasAboutPage: boolean;
  hasReviews: boolean;

  // Overall
  score: number;
  issues: string[];
}

/* ============================================================================
 * SERVER RESPONSE
 * ========================================================================== */

export interface ServerResponseData {
  // Protocol
  httpVersion?: string;
  isHttp2: boolean;
  isHttp3: boolean;

  // Timing
  ttfb?: number;
  responseTime?: number;

  // Compression
  hasCompression: boolean;
  compressionType?: 'gzip' | 'br' | 'deflate' | 'none';
  contentLength?: number;
  uncompressedSize?: number;

  // Caching
  hasCacheControl: boolean;
  cacheControlValue?: string;
  hasETag: boolean;
  maxAge?: number;

  // Headers
  serverHeader?: string;
  poweredBy?: string;

  score: number;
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
}

export interface AuditResult {
  url: string;
  /** Server HMAC over the result; required to create a share link. */
  signature?: string;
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
  trustSignals: TrustSignalsData;
  mobile: MobileData;
  externalResources: ExternalResourcesData;

  // New additions
  coreWebVitals: CoreWebVitalsData;
  urlStructure: UrlStructureData;
  crawl: CrawlData;
  contentQuality: ContentQualityData;
  eeat: EEATData;
  serverResponse: ServerResponseData;


  issues: AuditIssue[];
  passed: string[];
}

