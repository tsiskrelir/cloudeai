// lib/fetch/crawler.ts
// Multi-page crawler, PageSpeed API, and Robots.txt Validator

import { requestUrl } from './request';
import { parseRobotsTxt, isAllowed, blocksEverything } from '../checks/robots';
import { loadSitemaps, normalizeForMatch } from './sitemap';

// ============================================
// ROBOTS.TXT VALIDATOR
// ============================================

export interface RobotsRule {
  userAgent: string;
  rules: { type: 'allow' | 'disallow'; path: string }[];
  crawlDelay?: number;
  sitemaps: string[];
}

export interface RobotsValidation {
  isValid: boolean;
  rules: RobotsRule[];
  errors: string[];
  warnings: string[];
  sitemaps: string[];
  blocksGooglebot: boolean;
  blocksAll: boolean;
  allowsPath: (path: string, userAgent?: string) => boolean;
}

/** Report view of robots.txt, built on the shared RFC 9309 parser. */
export function validateRobotsTxt(content: string): RobotsValidation {
  if (!content || content.trim().length === 0) {
    // An empty robots.txt is valid and allows everything.
    return { isValid: true, rules: [], errors: [], warnings: ['robots.txt is empty (everything is allowed)'], sitemaps: [], blocksGooglebot: false, blocksAll: false, allowsPath: () => true };
  }
  const robots = parseRobotsTxt(content);
  const warnings = [...robots.warnings];
  const blocksGooglebot = blocksEverything(robots, 'Googlebot');
  const blocksAll = blocksEverything(robots, 'SomeOtherBot');
  if (robots.groups.length > 0 && !robots.groups.some((g) => g.userAgents.includes('*'))) {
    warnings.push('No group for User-agent: * (crawlers without their own group are unrestricted)');
  }
  if (blocksAll) warnings.push('robots.txt blocks all crawlers from the entire site');
  robots.groups.forEach((g) => {
    if (g.crawlDelay !== undefined && g.crawlDelay > 10) warnings.push(`Crawl-delay of ${g.crawlDelay}s for ${g.userAgents.join(', ')} (Google ignores Crawl-delay; other crawlers may slow down a lot)`);
  });
  return {
    isValid: robots.errors.length === 0,
    rules: robots.groups.map((g) => ({ userAgent: g.userAgents.join(', '), rules: g.rules, crawlDelay: g.crawlDelay, sitemaps: [] })),
    errors: robots.errors,
    warnings,
    sitemaps: robots.sitemaps,
    blocksGooglebot,
    blocksAll,
    allowsPath: (path: string, userAgent = 'Googlebot') => isAllowed(robots, path, userAgent),
  };
}

// ============================================
// PAGESPEED INSIGHTS API
// ============================================

export type FieldCategory = 'good' | 'needs-improvement' | 'poor';

export interface FieldMetric {
  /** 75th percentile of real visits: ms, or the unitless CLS value. */
  p75: number;
  category: FieldCategory;
}

export interface PageSpeedResult {
  /** Lighthouse performance score (lab test, one simulated visit). */
  score: number;
  /** Lab metrics from Lighthouse. */
  metrics: {
    fcp: number; // First Contentful Paint (ms)
    lcp: number; // Largest Contentful Paint (ms)
    cls: number; // Cumulative Layout Shift
    tbt: number; // Total Blocking Time (ms): the lab stand-in for INP
    si: number;  // Speed Index (ms)
  };
  /**
   * Core Web Vitals from real Chrome users (CrUX), the data Google ranks on.
   * Null when the page and its origin have too little traffic.
   */
  fieldData: {
    /** 'page' when the URL has its own data, 'origin' when this is the whole site's. */
    scope: 'page' | 'origin';
    /** Google's verdict: passes when LCP, INP and CLS are all good. */
    overall: FieldCategory | null;
    lcp?: FieldMetric;
    inp?: FieldMetric;
    cls?: FieldMetric;
    fcp?: FieldMetric;
    ttfb?: FieldMetric;
  } | null;
  opportunities: {
    id: string;
    title: string;
    description: string;
    savings: string;
  }[];
  diagnostics: {
    id: string;
    title: string;
    description: string;
  }[];
  error?: string;
}

interface PsiAudit { score?: number | null; numericValue?: number; title?: string; description?: string; displayValue?: string }
interface PsiCruxMetric { percentile?: number; category?: string }
interface PsiExperience { metrics?: Record<string, PsiCruxMetric>; overall_category?: string; origin_fallback?: boolean }
interface PsiResponse {
  lighthouseResult?: { audits?: Record<string, PsiAudit>; categories?: { performance?: { score?: number | null } } };
  loadingExperience?: PsiExperience;
  originLoadingExperience?: PsiExperience;
}

const CATEGORY: Record<string, FieldCategory> = { FAST: 'good', AVERAGE: 'needs-improvement', SLOW: 'poor' };

function fieldMetric(m: PsiCruxMetric | undefined, scale = 1): FieldMetric | undefined {
  if (!m || typeof m.percentile !== 'number' || !m.category || !CATEGORY[m.category]) return undefined;
  return { p75: m.percentile / scale, category: CATEGORY[m.category] };
}

function readFieldData(data: PsiResponse): PageSpeedResult['fieldData'] {
  const page = data.loadingExperience;
  const usePage = !!page?.metrics && !page.origin_fallback;
  const exp = usePage ? page : data.originLoadingExperience?.metrics ? data.originLoadingExperience : page;
  const m = exp?.metrics;
  if (!m) return null;
  return {
    scope: usePage ? 'page' : 'origin',
    overall: (exp?.overall_category && CATEGORY[exp.overall_category]) || null,
    lcp: fieldMetric(m.LARGEST_CONTENTFUL_PAINT_MS),
    inp: fieldMetric(m.INTERACTION_TO_NEXT_PAINT),
    // CrUX reports CLS multiplied by 100.
    cls: fieldMetric(m.CUMULATIVE_LAYOUT_SHIFT_SCORE, 100),
    fcp: fieldMetric(m.FIRST_CONTENTFUL_PAINT_MS),
    ttfb: fieldMetric(m.EXPERIMENTAL_TIME_TO_FIRST_BYTE),
  };
}

export async function getPageSpeedInsights(url: string, strategy: 'mobile' | 'desktop' = 'mobile'): Promise<PageSpeedResult> {
  try {
    // Google PageSpeed Insights API. Without a key the shared quota is tiny;
    // set PAGESPEED_API_KEY for real use.
    const params = new URLSearchParams({ url, strategy, category: 'performance' });
    if (process.env.PAGESPEED_API_KEY) params.set('key', process.env.PAGESPEED_API_KEY);
    const apiUrl = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${params}`;

    const response = await fetch(apiUrl, {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      signal: AbortSignal.timeout(90_000),
    });

    if (!response.ok) {
      throw new Error(`PageSpeed API error: ${response.status}`);
    }

    const data = (await response.json()) as PsiResponse;

    const lighthouse = data.lighthouseResult;
    if (!lighthouse) {
      throw new Error('No Lighthouse data returned');
    }

    const audits = lighthouse.audits || {};
    const num = (id: string) => audits[id]?.numericValue || 0;

    const metrics = {
      fcp: Math.round(num('first-contentful-paint')),
      lcp: Math.round(num('largest-contentful-paint')),
      cls: parseFloat(num('cumulative-layout-shift').toFixed(3)),
      tbt: Math.round(num('total-blocking-time')),
      si: Math.round(num('speed-index')),
    };

    const failing = (ids: string[]) =>
      ids.flatMap((id) => {
        const audit = audits[id];
        if (!audit || audit.score == null || audit.score >= 1) return [];
        return [{ id, title: audit.title || id, description: audit.description || '', savings: audit.displayValue || '' }];
      });

    const opportunities = failing(['render-blocking-resources', 'unused-css-rules', 'unused-javascript', 'modern-image-formats', 'offscreen-images', 'unminified-css', 'unminified-javascript', 'efficient-animated-content', 'duplicated-javascript', 'legacy-javascript']);
    const diagnostics = failing(['dom-size', 'critical-request-chains', 'font-display', 'uses-passive-event-listeners', 'no-document-write', 'js-libraries', 'main-thread-tasks'])
      .map(({ id, title, description }) => ({ id, title, description }));

    return {
      score: Math.round((lighthouse.categories?.performance?.score || 0) * 100),
      metrics,
      fieldData: readFieldData(data),
      opportunities: opportunities.slice(0, 5),
      diagnostics: diagnostics.slice(0, 5)
    };
  } catch (error) {
    return {
      score: 0,
      metrics: { fcp: 0, lcp: 0, cls: 0, tbt: 0, si: 0 },
      fieldData: null,
      opportunities: [],
      diagnostics: [],
      error: error instanceof Error ? error.message : 'PageSpeed API failed'
    };
  }
}

// ============================================
// MULTI-PAGE CRAWLER
// ============================================

export interface CrawlPage {
  url: string;
  status: number;
  title: string;
  depth: number;
  internalLinks: number;
  externalLinks: number;
  wordCount: number;
  hasH1: boolean;
  hasMetaDesc: boolean;
  issues: string[];
  responseTime: number;
}

export interface CrawlResult {
  pages: CrawlPage[];
  totalPages: number;
  totalInternalLinks: number;
  totalExternalLinks: number;
  brokenLinks: { url: string; status: number; foundOn: string }[];
  redirects: { from: string; to: string; status: number }[];
  duplicateTitles: { title: string; urls: string[] }[];
  duplicateDescriptions: { description: string; urls: string[] }[];
  /** Sitemap URLs no crawled page links to. Empty unless orphanCheckComplete. */
  orphanPages: string[];
  /** True when the crawl covered the whole site, so orphanPages can be trusted. */
  orphanCheckComplete: boolean;
  /** URLs skipped because robots.txt disallows them. */
  blockedByRobots: string[];
  deepPages: { url: string; depth: number }[];
  crawlTime: number;
  errors: string[];
}

export interface CrawlOptions {
  maxPages?: number;
  maxDepth?: number;
  /** robots.txt of the site: disallowed URLs are not fetched. */
  robotsTxt?: string | null;
  /** URLs listed in the sitemap, for orphan detection. */
  sitemapUrls?: string[];
  sitemapComplete?: boolean;
  onProgress?: (current: number, total: number, url: string) => void;
}

/** Product token matched against robots.txt groups; no site names it, so the "*" group applies. */
const CRAWLER_TOKEN = 'SEOAuditTool';

export async function crawlSite(startUrl: string, options: CrawlOptions = {}): Promise<CrawlResult> {
  const { maxPages = 50, maxDepth = 3, robotsTxt = null, sitemapUrls = [], sitemapComplete = false, onProgress } = options;
  const startTime = Date.now();
  const visited = new Set<string>();
  const queued = new Set<string>();
  let attempted = 0;
  let depthLimited = false;
  let incomplete = false;
  const queue: { url: string; depth: number; parent: string }[] = [];
  const pages: CrawlPage[] = [];
  const brokenLinks: CrawlResult['brokenLinks'] = [];
  const redirects: CrawlResult['redirects'] = [];
  const blockedByRobots: string[] = [];
  const titleMap = new Map<string, string[]>();
  const descMap = new Map<string, string[]>();
  /** Every internal URL some crawled page links to (normalized for matching). */
  const linkedPages = new Set<string>();
  const errors: string[] = [];
  const robots = robotsTxt ? parseRobotsTxt(robotsTxt) : null;
  const { JSDOM } = await import('jsdom');

  const empty = (error: string): CrawlResult => ({
    pages: [], totalPages: 0, totalInternalLinks: 0, totalExternalLinks: 0, brokenLinks: [], redirects: [],
    duplicateTitles: [], duplicateDescriptions: [], orphanPages: [], orphanCheckComplete: false, blockedByRobots: [],
    deepPages: [], crawlTime: Date.now() - startTime, errors: [error],
  });

  let baseHost: string;
  try {
    baseHost = new URL(startUrl).host;
  } catch {
    return empty('Invalid start URL');
  }

  // Only the fragment is dropped: paths are case-sensitive, and the query
  // string and trailing slash can select different pages.
  const normalizeUrl = (url: string): string => {
    try {
      const parsed = new URL(url);
      parsed.hash = '';
      return parsed.href;
    } catch {
      return url;
    }
  };
  const allowedByRobots = (url: string): boolean => {
    if (!robots) return true;
    const u = new URL(url);
    return isAllowed(robots, u.pathname + u.search, CRAWLER_TOKEN);
  };

  queue.push({ url: normalizeUrl(startUrl), depth: 0, parent: '' });

  while (queue.length > 0 && attempted < maxPages) {
    const { url, depth, parent } = queue.shift()!;
    if (visited.has(url) || depth > maxDepth) continue;
    visited.add(url);
    attempted++;

    if (!allowedByRobots(url)) {
      blockedByRobots.push(url);
      continue;
    }
    onProgress?.(attempted, maxPages, url);

    try {
      const pageStart = Date.now();
      // One GET without following redirects: HEAD is not answered reliably
      // (some servers send 404 or 405 to HEAD for pages that exist).
      const res = await requestUrl({ url, method: 'GET', timeout: 15000, followRedirects: false, readBody: true, headers: { 'User-Agent': CRAWLER_TOKEN } });
      const responseTime = Date.now() - pageStart;

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.location;
        if (location) {
          const redirectTo = new URL(location, url).href;
          redirects.push({ from: url, to: redirectTo, status: res.status });
          if (new URL(redirectTo).host === baseHost && !queued.has(normalizeUrl(redirectTo))) {
            queued.add(normalizeUrl(redirectTo)); queue.push({ url: normalizeUrl(redirectTo), depth, parent });
          } else incomplete = true;
        }
        continue;
      }
      if (res.status < 200 || res.status >= 300) {
        if (res.status === 404 || res.status === 410) brokenLinks.push({ url, status: res.status, foundOn: parent });
        else errors.push(`Unverified HTTP ${res.status}: ${url}`);
        incomplete = true;
        continue;
      }
      const contentType = String(res.headers['content-type'] || '');
      if (contentType && !/html/i.test(contentType)) continue;

      // toWellFormed: unpaired surrogates crash parse5 7.x (see runAudit).
      const dom = new JSDOM((res.body || '').toWellFormed(), { url });
      try {
        const doc = dom.window.document;
        const title = doc.querySelector('title')?.textContent?.trim() || '';
        const metaDesc = doc.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() || '';
        const h1 = doc.querySelector('h1');
        doc.querySelectorAll('script, style, noscript, template').forEach((el) => el.remove());
        const wordCount = (doc.body?.textContent || '').split(/\s+/).filter(Boolean).length;

        if (title) titleMap.set(title, [...(titleMap.get(title) ?? []), url]);
        if (metaDesc) descMap.set(metaDesc, [...(descMap.get(metaDesc) ?? []), url]);

        let internalCount = 0;
        let externalCount = 0;
        doc.querySelectorAll('a[href]').forEach((link) => {
          const href = link.getAttribute('href')?.trim();
          if (!href || href.startsWith('#') || /^(javascript|mailto|tel|data):/i.test(href)) return;
          let linkUrl: URL;
          try {
            linkUrl = new URL(href, doc.baseURI);
          } catch {
            return;
          }
          if (linkUrl.protocol !== 'http:' && linkUrl.protocol !== 'https:') return;
          if (linkUrl.host !== baseHost) {
            externalCount++;
            return;
          }
          internalCount++;
          const normalizedLink = normalizeUrl(linkUrl.href);
          linkedPages.add(normalizeForMatch(normalizedLink));
          if (!visited.has(normalizedLink) && !queued.has(normalizedLink)) {
            if (depth + 1 > maxDepth) depthLimited = true;
            else if (queued.size >= maxPages * 2) incomplete = true;
            else { queued.add(normalizedLink); queue.push({ url: normalizedLink, depth: depth + 1, parent: url }); }
          }
        });

        const issues: string[] = [];
        if (!title) issues.push('Missing title');
        else if (title.length < 30) issues.push('Title too short');
        else if (title.length > 60) issues.push('Title too long');
        if (!metaDesc) issues.push('Missing meta description');
        else if (metaDesc.length < 70) issues.push('Meta description too short');
        else if (metaDesc.length > 160) issues.push('Meta description too long');
        if (!h1) issues.push('Missing H1');
        if (wordCount < 300) issues.push('Short content (review intent)');
        if (responseTime > 3000) issues.push('Slow response');

        pages.push({
          url, status: res.status, title, depth,
          internalLinks: internalCount, externalLinks: externalCount, wordCount,
          hasH1: !!h1, hasMetaDesc: !!metaDesc, issues, responseTime,
        });
      } finally {
        dom.window.close();
      }
    } catch (error) {
      errors.push(`Failed to crawl ${url}: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  const duplicates = (map: Map<string, string[]>) =>
    Array.from(map.entries()).filter(([, urls]) => urls.length > 1);

  // Orphans: sitemap URLs on this host that no crawled page links to. Only
  // meaningful when the crawl saw the whole site: with pages left in the
  // queue, "not linked" may just mean "not crawled yet".
  const orphanCheckComplete = sitemapComplete && sitemapUrls.length > 0 && queue.length === 0 && !depthLimited && !incomplete && !errors.length && !blockedByRobots.length;
  if (queue.length || depthLimited || incomplete) errors.push('Crawl coverage incomplete (limits or unverified responses); orphan detection not conclusive.');
  const startKey = normalizeForMatch(normalizeUrl(startUrl));
  const orphanPages = orphanCheckComplete
    ? sitemapUrls.filter((u) => {
        try {
          if (new URL(u).host !== baseHost) return false;
        } catch {
          return false;
        }
        const key = normalizeForMatch(u);
        return key !== startKey && !linkedPages.has(key);
      })
    : [];

  return {
    pages,
    totalPages: pages.length,
    totalInternalLinks: pages.reduce((sum, p) => sum + p.internalLinks, 0),
    totalExternalLinks: pages.reduce((sum, p) => sum + p.externalLinks, 0),
    brokenLinks,
    redirects,
    duplicateTitles: duplicates(titleMap).map(([title, urls]) => ({ title, urls })),
    duplicateDescriptions: duplicates(descMap).map(([description, urls]) => ({ description, urls })),
    orphanPages,
    orphanCheckComplete,
    blockedByRobots,
    deepPages: pages.filter((p) => p.depth > 2).map((p) => ({ url: p.url, depth: p.depth })),
    crawlTime: Date.now() - startTime,
    errors,
  };
}

// ============================================
// SITEMAP PARSER
// ============================================

export interface SitemapUrl {
  loc: string;
  lastmod?: string;
  changefreq?: string;
  priority?: number;
}

export interface SitemapData {
  urls: SitemapUrl[];
  sitemapIndexUrls: string[];
  totalUrls: number;
  complete: boolean;
  errors: string[];
}

export async function parseSitemap(baseUrl: string, maxUrls: number = 1000, robotsSitemaps: string[] = []): Promise<SitemapData> {
  const info = await loadSitemaps(baseUrl, robotsSitemaps, { maxUrls });
  return {
    urls: info.urls.slice(0, maxUrls).map((loc) => ({ loc })),
    sitemapIndexUrls: info.files.slice(1),
    totalUrls: info.urls.length,
    complete: info.found && !info.truncated && !info.errors.length,
    errors: info.errors,
  };
}

