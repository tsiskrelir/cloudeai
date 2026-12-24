// lib/crawl/types.ts
// Shared by the crawl API (server) and the crawler running in the browser.

export type UserAgentPreset = 'chrome-mobile' | 'chrome-desktop' | 'googlebot-smartphone' | 'googlebot-desktop' | 'bingbot-desktop' | 'bingbot-smartphone' | 'custom';

/** The search engines whose directives are read separately. */
export type SearchEngine = 'google' | 'bing';
/** Robots directives that apply to one search engine, and where they came from. */
export interface EngineDirectives { noindex: boolean; nofollow: boolean; sources: string[] }
export type ResourceKind = 'page' | 'image' | 'pdf' | 'css' | 'js' | 'media' | 'other';
export type LinkPosition = 'nav' | 'header' | 'footer' | 'aside' | 'content';

export interface CrawlAuth {
  /** Credentials go only to this exact host. */
  host: string;
  kind: 'basic' | 'header' | 'cookie';
  user?: string;
  password?: string;
  /** Header name for kind "header", e.g. Authorization or X-Staging-Token. */
  name?: string;
  value?: string;
}

/** What the server needs to fetch a page the way the user configured. */
export interface FetchConfig {
  userAgent: UserAgentPreset;
  customUserAgent?: string;
  render: 'html' | 'js';
  /** Return the HTML too (custom extraction runs in the browser). */
  includeHtml?: boolean;
  /** The user confirmed they may access the site with these credentials. */
  authorised?: boolean;
  auth?: CrawlAuth;
}

export interface PageLink {
  /** Absolute URL without #fragment. */
  url: string;
  /** Anchor text; image links use the alt text as "[image] …". */
  anchor: string;
  /** rel values, lower case, space separated. */
  rel: string;
  /** False with rel nofollow/ugc/sponsored or a page-level nofollow. */
  follow: boolean;
  position: LinkPosition;
}

export interface PageResource {
  url: string;
  kind: ResourceKind;
  /** img alt, or the link's text for documents. */
  label?: string;
}

export interface ContentBlock {
  /** 32-bit hash of the normalised paragraph text, hex. */
  h: string;
  /** The paragraph, shortened for display. */
  text: string;
}

/**
 * One block of main-content text (paragraph, list item, heading, table cell or
 * a run of text in a <div>), in document order. Used for near-duplicate
 * comparison and the side-by-side view.
 */
export interface ContentPassage {
  /** The text, whitespace collapsed. */
  t: string;
  /** spec: inside a table or definition list; teaser: an excerpt or card of another page. */
  k?: 'spec' | 'teaser' | 'template' | 'legal';
}

export interface RedirectHop { url: string; status: number }

/** The raw indexing signals of a page, for spotting conflicts between them. */
export interface PageDirectives {
  /** meta robots / googlebot values, prefixed with the tag name, e.g. "robots: noindex". */
  metaRobots: string[];
  /** X-Robots-Tag values that apply to the crawl's engine (Google unless crawling as Bingbot). */
  headerRobots: string[];
  /** Every X-Robots-Tag value as sent, prefixes included ("bingbot: noindex"). */
  headerRobotsAll?: string[];
  /** Directives per search engine: generic tags plus the engine's own (googlebot; bingbot and msnbot). */
  engines?: Record<SearchEngine, EngineDirectives>;
  /** Every distinct canonical URL: <link rel=canonical> tags, then the HTTP Link header. */
  canonicals: string[];
  /** A canonical <link> sits in <body>, where Google ignores it. */
  canonicalInBody: boolean;
  /** Target of <meta http-equiv="refresh">, "" when it only reloads the page. */
  metaRefresh: string | null;
  /** "Page not found" or "no results" wording in the title or H1. */
  notFoundText: string | null;
}

/** Structured data of one page, summarised for site-wide checks. */
export interface PageStructuredData {
  /** schema.org types found in JSON-LD (including @graph), in order, de-duplicated. */
  types: string[];
  /** JSON-LD blocks, and how many are not valid JSON. */
  blocks: number;
  parseErrors: number;
  /** Entities with errors (required properties missing, wrong values) and with warnings. */
  invalid: number;
  warnings: number;
  /** The first problems, "Type: message". */
  errors: string[];
  /** Deprecated types and rich results Google no longer shows. */
  deprecated: string[];
  /** Microdata (itemscope) or RDFa (typeof/property) present: listed, not validated. */
  microdata: boolean;
  rdfa: boolean;
}

/**
 * Observable content and trust signals of a page (since 2.0), for the
 * site-wide content, E-E-A-T and AI-search readiness diagnostics. All are
 * read from the HTML; none is a quality judgement on its own.
 */
export interface PageSignals {
  /** Words in the whole <body>, navigation and footer included (main content share = wordCount / textWords). */
  textWords: number;
  /** h2 to h4 headings in document order (first 40, shortened). */
  headings: { l: 2 | 3 | 4; t: string }[];
  /** Headings phrased as a question, with the words of the first passage after them. */
  questions: { q: string; answerWords: number }[];
  /** ISO dates (YYYY-MM-DD) from JSON-LD, meta tags or <time>, and where they came from. */
  published: string | null;
  modified: string | null;
  dateSource: string | null;
  /** Author name and profile link, and where they were found (schema, meta, byline, rel=author). */
  author: string | null;
  authorUrl: string | null;
  authorSource: string | null;
  /** "Reviewed by" / schema reviewedBy. */
  reviewer: string | null;
  /** Credential terms near the author or in the main content (Dr., MD, Rechtsanwalt, certified …). */
  credentials: string[];
  /** First-hand experience wording ("we tested", "I visited" …), a weak hint. */
  experience: string[];
  /** Organisation or local business in JSON-LD. */
  organisation: { type: string; name: string | null; telephone: string | null; address: string | null; sameAs: number } | null;
  /** Element ids and <a name> anchors (first 200), for checking #fragment links. */
  ids: string[];
  /** Links with a #fragment: the target URL without fragment, and the fragment (first 100). */
  fragments: { url: string; frag: string }[];
}

export interface CrawledPage {
  url: string;
  finalUrl: string;
  status: number;
  /** Hops before the final URL; empty when the URL answered directly. */
  redirects: RedirectHop[];
  contentType: string;
  bytes: number;
  ms: number;
  error?: string;
  rendered?: boolean;
  /** The JavaScript render may be incomplete (timeout, failed scripts); renderNotes say why. */
  renderIncomplete?: boolean;
  renderNotes?: string[];

  isHtml: boolean;
  /** noindex from meta robots or X-Robots-Tag. */
  noindex: boolean;
  /** Page-level nofollow (meta robots or X-Robots-Tag). */
  nofollowPage: boolean;
  canonical: string | null;
  directives?: PageDirectives;
  title: string | null;
  metaDescription: string | null;
  h1: string[];
  h2Count: number;
  lang: string | null;
  hreflangCount: number;
  hreflangs?: HreflangAnnotation[];
  hreflangsTruncated?: boolean;
  /** Words in the main content (navigation, header, footer and sidebars removed). */
  wordCount: number;
  /** SHA-1 of the normalised main content: equal hashes = identical content. */
  contentHash: string | null;
  /** MinHash signature of 5-word shingles of the main content. */
  minhash: number[] | null;
  blocks: ContentBlock[];
  /** Main-content passages (at most PASSAGE_WORDS words in all). */
  passages?: ContentPassage[];
  /** The main content was longer than the passages kept. */
  passagesTruncated?: boolean;
  links: PageLink[];
  resources: PageResource[];
  /** Absent in records from before 2.0. */
  structured?: PageStructuredData;
  /** <img> elements and those without an alt attribute (alt="" marks a decorative image and is fine). */
  images?: { total: number; missingAlt: string[] };
  /** Absent in records from before 2.0. */
  signals?: PageSignals;
  /** Only when FetchConfig.includeHtml is set, at most 1.5 MB. */
  html?: string;
}

export interface ResourceCheck {
  url: string;
  status: number;
  finalUrl: string;
  redirects: number;
  contentType: string;
  bytes: number | null;
  error?: string;
}

/** A declaration, preserving invalid raw values and the delivery method. */
export interface HreflangAnnotation {
  lang: string;
  href: string;
  source: 'html' | 'http' | 'sitemap';
  inBody?: boolean;
}
export interface SitemapAlternate extends HreflangAnnotation { page: string }
