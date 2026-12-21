// lib/audit/runAudit.ts
import { JSDOM } from 'jsdom';
import { PATTERNS } from '../checks/patterns';
import { parseRobotsTxt, blocksEverything, isAllowed } from '../checks/robots';
import { detectLanguage, contradictsDeclared, baseLang, langName, dominantScript, expectedScript, scriptCounts, type LanguageGuess } from '../checks/language';
import { calculateReadability, readabilitySupported } from '../checks/readability';
import type {
  AuditResult,
  AuditIssue,
  SchemaItem,
  HreflangTag,
  AriaData,
  DOMData,
  RenderMethod,
  MobileData,
  ExternalResourcesData,
} from './types';

// ============================================
// MAIN EXPORT FUNCTION
// ============================================

export interface AuditOptions {
  robotsTxt?: string | null;
  sitemapFound?: boolean;
  llmsTxtFound?: boolean;
  /** Response headers of the page (lower-case names), when it was fetched. */
  headers?: Record<string, string | string[] | undefined>;
}

const headerValue = (headers: AuditOptions['headers'], name: string): string | null => {
  const v = headers?.[name];
  if (v === undefined) return null;
  return Array.isArray(v) ? v.join(', ') : v;
};

export async function runAudit(html: string, sourceUrl: string, options?: AuditOptions): Promise<AuditResult> {
  let domUrl: string | undefined;
  try {
    const u = new URL(sourceUrl);
    if (u.protocol === 'http:' || u.protocol === 'https:') domUrl = u.href;
  } catch {
    /* pasted HTML without a usable URL */
  }
  // No scripts run and no resources load: JSDOM's defaults. The URL only makes
  // relative links resolve against the page.
  const dom = new JSDOM(html, domUrl ? { url: domUrl } : undefined);
  try {
    return analyzeDocument(dom.window.document, html, sourceUrl, options);
  } finally {
    dom.window.close();
  }
}

function analyzeDocument(doc: Document, html: string, sourceUrl: string, options?: AuditOptions): AuditResult {
  const htmlLower = html.toLowerCase();

  const technical = analyzeTechnical(doc, sourceUrl, htmlLower, options);
  const content = analyzeContent(doc, htmlLower, technical.title.value, technical.language);
  const international = analyzeInternational(doc, sourceUrl, technical.canonical.href, technical.language, content.languageGuess);
  const links = analyzeLinks(doc, sourceUrl);
  const images = analyzeImages(doc);
  const schema = analyzeSchema(doc);
  const social = analyzeSocial(doc);
  const accessibility = analyzeAccessibility(doc, htmlLower);
  const domData = analyzeDom(doc, html);
  const performance = analyzePerformance(doc, html, htmlLower);
  const security = analyzeSecurity(doc, sourceUrl, htmlLower);
  const platform = analyzePlatform(doc, htmlLower, content.wordCount);
  const trustSignals = analyzeTrustSignals(doc, schema);
  const mobile = analyzeMobile(doc, html, sourceUrl);
  const externalResources = analyzeExternalResources(doc, sourceUrl);

  // New analyses
  const coreWebVitals = analyzeCoreWebVitals(doc, images, performance, domData);
  const urlStructure = analyzeUrlStructure(sourceUrl);
  const crawl = analyzeCrawl(doc, technical, content);
  const contentQuality = analyzeContentQuality(doc, content);
  const eeat = analyzeEEAT(doc, trustSignals, security, schema);
  const serverResponse = getDefaultServerResponse();

  const issues = collectIssues({ technical, international, content, links, images, schema, social, accessibility, dom: domData, performance, security, platform, mobile, coreWebVitals, urlStructure, crawl, contentQuality, eeat });
  const passed = collectPassed({ technical, international, content, links, images, schema, social, accessibility, dom: domData, performance, security, platform, trustSignals, mobile, coreWebVitals, urlStructure, crawl, contentQuality, eeat, serverResponse });
  const score = calculateScore(issues, passed);

  const totalChecks = issues.length + passed.length;
  // Internal helper data, not part of the result.
  const { languageGuess: _languageGuess, ...contentData } = content;

  return {
    url: sourceUrl,
    score,
    timestamp: new Date().toISOString(),
    fetchMethod: 'html',
    summary: {
      criticalIssues: issues.filter((i) => i.severity === 'critical').length,
      highIssues: issues.filter((i) => i.severity === 'high').length,
      mediumIssues: issues.filter((i) => i.severity === 'medium').length,
      lowIssues: issues.filter((i) => i.severity === 'low').length,
      totalChecks,
      passedChecks: passed.length,
    },
    technical, international, content: contentData, links, images, schema, social, accessibility, dom: domData, performance, security, platform, trustSignals, mobile, externalResources,
    coreWebVitals, urlStructure, crawl, contentQuality, eeat, serverResponse,
    issues, passed,
  };
}

// ============================================
// HELPERS
// ============================================

function getCanonicalLinks(doc: Document): HTMLLinkElement[] {
  const links = Array.from(doc.querySelectorAll<HTMLLinkElement>('link[rel]'));
  return links.filter((link) => {
    const rel = link.getAttribute('rel');
    if (!rel) return false;
    return rel
      .split(/\s+/)
      .some((token) => token.toLowerCase() === 'canonical');
  });
}

// ============================================
// DOM ANALYSIS
// ============================================

function analyzeDom(doc: Document, html: string): DOMData {
  const allElements = doc.querySelectorAll('*');
  const totalElements = allElements.length;

  let maxDepth = 0, totalDepth = 0;
  function getDepth(el: Element): number {
    let depth = 0, current: Element | null = el;
    while (current?.parentElement) { depth++; current = current.parentElement; }
    return depth;
  }
  allElements.forEach((el) => { const d = getDepth(el); totalDepth += d; if (d > maxDepth) maxDepth = d; });

  let textNodes = 0, commentNodes = 0;
  const walker = doc.createTreeWalker(doc.body || doc, 0xFFFFFFFF);
  let node: Node | null;
  while ((node = walker.nextNode())) { if (node.nodeType === 3) textNodes++; else if (node.nodeType === 8) commentNodes++; }

  const inlineStyles = doc.querySelectorAll('[style]').length;
  const inlineScripts = doc.querySelectorAll('script:not([src])').length;
  const emptyElements = Array.from(doc.querySelectorAll('p, div, span, li')).filter((el) => !el.textContent?.trim() && !el.querySelector('img, video, iframe, svg')).length;

  const deprecatedElements: string[] = [];
  PATTERNS.DEPRECATED_ELEMENTS.forEach((tag) => { if (doc.querySelector(tag)) deprecatedElements.push(tag); });

  const ids = Array.from(doc.querySelectorAll('[id]')).map((el) => el.id);
  const duplicateIds = ids.filter((id, i) => ids.indexOf(id) !== i && id);

  const elementCounts: Record<string, number> = {};
  allElements.forEach((el) => { const tag = el.tagName.toLowerCase(); elementCounts[tag] = (elementCounts[tag] || 0) + 1; });

  return { totalElements, maxDepth, averageDepth: totalElements > 0 ? Math.round((totalDepth / totalElements) * 10) / 10 : 0, totalNodes: doc.body?.childNodes.length || 0, textNodes, commentNodes, inlineStyles, inlineScripts, emptyElements, deprecatedElements: [...new Set(deprecatedElements)], duplicateIds: [...new Set(duplicateIds)], elementCounts };
}

// ============================================
// ARIA ANALYSIS
// ============================================

function analyzeAria(doc: Document): AriaData {
  const landmarks = {
    main: doc.querySelectorAll('main, [role="main"]').length,
    nav: doc.querySelectorAll('nav, [role="navigation"]').length,
    header: doc.querySelectorAll('header, [role="banner"]').length,
    footer: doc.querySelectorAll('footer, [role="contentinfo"]').length,
    aside: doc.querySelectorAll('aside, [role="complementary"]').length,
    search: doc.querySelectorAll('[role="search"]').length,
    form: doc.querySelectorAll('form, [role="form"]').length,
    region: doc.querySelectorAll('[role="region"]').length,
  };

  const roles = [...new Set(Array.from(doc.querySelectorAll('[role]')).map((el) => el.getAttribute('role') || '').filter(Boolean))];
  const missingLandmarks: string[] = [];
  if (landmarks.main === 0) missingLandmarks.push('main');
  if (landmarks.nav === 0) missingLandmarks.push('navigation');
  if (landmarks.header === 0) missingLandmarks.push('banner/header');

  return {
    landmarks,
    ariaLabels: doc.querySelectorAll('[aria-label]').length,
    ariaDescribedby: doc.querySelectorAll('[aria-describedby]').length,
    ariaLabelledby: doc.querySelectorAll('[aria-labelledby]').length,
    ariaHidden: doc.querySelectorAll('[aria-hidden="true"]').length,
    ariaLive: doc.querySelectorAll('[aria-live]').length,
    ariaExpanded: doc.querySelectorAll('[aria-expanded]').length,
    roles, missingLandmarks,
  };
}

// ============================================
// TECHNICAL ANALYSIS
// ============================================

function analyzeTechnical(doc: Document, sourceUrl: string, htmlLower: string, options?: AuditOptions) {
  const title = doc.querySelector('title')?.textContent?.trim() || '';
  const h1Element = doc.querySelector('h1');
  const visibleTitle = h1Element?.textContent?.trim() || title; // H1 is the visible title, fallback to <title>
  const metaDesc = doc.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() || '';
  const canonicals = getCanonicalLinks(doc);
  const canonicalHref = canonicals[0]?.getAttribute('href')?.trim() || null;
  let isCrossDomain = false;
  if (canonicalHref && sourceUrl) {
    try {
      isCrossDomain = new URL(canonicalHref, sourceUrl).hostname !== new URL(sourceUrl).hostname;
    } catch {}
  }

  const robotsMeta = doc.querySelector('meta[name="robots" i]')?.getAttribute('content')?.toLowerCase() || null;
  const googlebotMeta = doc.querySelector('meta[name="googlebot" i]')?.getAttribute('content')?.toLowerCase() || '';
  const viewport = doc.querySelector('meta[name="viewport" i]')?.getAttribute('content') || null;
  const headerCharset = headerValue(options?.headers, 'content-type')?.match(/charset=["']?([\w-]+)/i)?.[1] || null;
  const charset = doc.querySelector('meta[charset]')?.getAttribute('charset')
    || doc.querySelector('meta[http-equiv="content-type" i]')?.getAttribute('content')?.match(/charset=([\w-]+)/i)?.[1]
    || headerCharset;
  const language = doc.documentElement?.getAttribute('lang')?.trim() || null;
  const robotsTxt = options?.robotsTxt;

  // X-Robots-Tag: "noindex" or "googlebot: noindex" applies to Google; "otherbot: noindex" does not.
  const xRobotsTag = headerValue(options?.headers, 'x-robots-tag');
  let xRobotsNoindex = false;
  if (xRobotsTag) {
    let agent: string | null = null;
    for (const token of xRobotsTag.toLowerCase().split(/\s*,\s*/)) {
      const m = token.match(/^([a-z0-9_-]+)\s*:\s*(.*)$/);
      let directive = token;
      if (m && !/^(unavailable_after|max-snippet|max-image-preview|max-video-preview)$/.test(m[1])) {
        agent = m[1];
        directive = m[2];
      }
      if ((agent === null || agent === 'googlebot') && /^(noindex|none)$/.test(directive.trim())) xRobotsNoindex = true;
    }
  }
  const metaNoindex = /\b(noindex|none)\b/.test(robotsMeta || '') || /\b(noindex|none)\b/.test(googlebotMeta);

  const robots = robotsTxt ? parseRobotsTxt(robotsTxt) : null;
  let pagePath = '/';
  try {
    const u = new URL(sourceUrl);
    pagePath = u.pathname + u.search;
  } catch {
    /* pasted HTML */
  }

  return {
    title: { value: title, visibleTitle, length: title.length, isOptimal: title.length >= 30 && title.length <= 60 },
    metaDesc: { value: metaDesc, length: metaDesc.length, isOptimal: metaDesc.length >= 120 && metaDesc.length <= 160 },
    canonical: { href: canonicalHref, count: canonicals.length, isCrossDomain },
    robots: { meta: robotsMeta, hasNoindex: metaNoindex || xRobotsNoindex, hasNofollow: /\b(nofollow|none)\b/.test(robotsMeta || ''), xRobotsTag },
    robotsTxt: {
      found: robotsTxt != null,
      content: robotsTxt?.substring(0, 5000) ?? null,
      blocksAll: robots ? blocksEverything(robots) : false,
      blocksPage: robots ? !isAllowed(robots, pagePath) : false,
      hasSitemap: !!robots && robots.sitemaps.length > 0,
      sitemaps: robots?.sitemaps ?? [],
    },
    sitemap: { found: options?.sitemapFound ?? false, url: null },
    llmsTxt: { found: options?.llmsTxtFound ?? false, mentioned: htmlLower.includes('llms.txt') || htmlLower.includes('llms-txt') },
    language, charset,
    viewport: { content: viewport, isMobileOptimized: viewport?.includes('width=device-width') ?? false },
    favicon: !!doc.querySelector('link[rel~="icon" i], link[rel="shortcut icon" i], link[rel~="apple-touch-icon" i]'),
    appleTouchIcon: !!doc.querySelector('link[rel="apple-touch-icon"]'),
    manifestJson: !!doc.querySelector('link[rel="manifest"]'),
    themeColor: doc.querySelector('meta[name="theme-color"]')?.getAttribute('content') || null,
  };
}

// ============================================
// INTERNATIONAL (HREFLANG)
// ============================================

/// Normalize URL for comparison: lowercase, remove trailing slash, normalize percent-encoding, www
function normalizeUrlForComparison(url: string | null | undefined): string {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    // Normalize www/non-www - remove www for comparison
    const hostname = parsed.hostname.replace(/^www\./, '');
    // Normalize path - decode percent-encoding and remove trailing slash
    const pathname = decodeURIComponent(parsed.pathname).replace(/\/$/, '') || '/';
    // Re-encode but keep it lowercase for comparison
    return `${parsed.protocol}//${hostname}${pathname}`.toLowerCase();
  } catch {
    try {
      // If URL parsing fails, try simple decoding
      const decoded = decodeURIComponent(url);
      return encodeURI(decoded).toLowerCase().replace(/\/$/, '').replace(/^(https?:\/\/)www\./, '$1');
    } catch {
      // If decoding fails, just lowercase and remove trailing slash
      return url.toLowerCase().replace(/\/$/, '').replace(/^(https?:\/\/)www\./, '$1');
    }
  }
}

function analyzeInternational(doc: Document, sourceUrl: string, canonicalHref: string | null, htmlLang: string | null, languageGuess: LanguageGuess) {
  const hreflangs: HreflangTag[] = Array.from(doc.querySelectorAll('link[rel~="alternate" i][hreflang]')).map((link) => ({ hreflang: (link.getAttribute('hreflang') || '').trim(), href: (link.getAttribute('href') || '').trim() }));
  const hasXDefault = hreflangs.some((h) => h.hreflang.toLowerCase() === 'x-default');
  const sourceUrlNormalized = normalizeUrlForComparison(sourceUrl);
  const hasSelfReference = hreflangs.some((h) => normalizeUrlForComparison(h.href) === sourceUrlNormalized);
  const canonicalNormalized = normalizeUrlForComparison(canonicalHref);
  const canonicalInHreflang = !canonicalHref || hreflangs.some((h) => normalizeUrlForComparison(h.href) === canonicalNormalized);

  let langMatchesHreflang = true;
  if (htmlLang && hreflangs.length > 0) {
    const langCode = htmlLang.toLowerCase().split('-')[0];
    langMatchesHreflang = hreflangs.some((h) => h.hreflang?.toLowerCase().split('-')[0] === langCode || h.hreflang.toLowerCase() === 'x-default');
  }

  // Does the content clearly contradict the language this page's own hreflang declares?
  let contentMatchesHreflang = true;
  let selfHreflangLang: string | null = null;
  const selfHreflang = hreflangs.find((h) => h.hreflang.toLowerCase() !== 'x-default' && normalizeUrlForComparison(h.href) === sourceUrlNormalized);
  if (selfHreflang) {
    selfHreflangLang = baseLang(selfHreflang.hreflang);
    contentMatchesHreflang = !contradictsDeclared(selfHreflangLang, languageGuess);
  }

  const issues: string[] = [];

  // A conflict is the same hreflang code pointing to two different URLs.
  // "de" plus "de-AT" is a normal setup (generic German + Austria), not a duplicate.
  const duplicateHreflangs: string[] = [];
  const urlsByCode = new Map<string, Set<string>>();
  hreflangs.forEach((h) => {
    const code = h.hreflang.toLowerCase();
    if (!code) return;
    const set = urlsByCode.get(code) || new Set<string>();
    set.add(normalizeUrlForComparison(h.href));
    urlsByCode.set(code, set);
  });
  urlsByCode.forEach((urls, code) => {
    if (urls.size > 1) duplicateHreflangs.push(`${code} → ${urls.size} different URLs`);
  });

  // Hreflang targets with query strings or fragments are often not the canonical URL.
  const nonCanonicalHreflangs: string[] = [];
  const relative: string[] = [];
  const invalidCodes: string[] = [];
  hreflangs.forEach((h) => {
    if (!/^https?:\/\//i.test(h.href)) relative.push(h.href || '(empty)');
    else {
      try {
        const url = new URL(h.href);
        if (url.search.length > 1) nonCanonicalHreflangs.push(`${h.hreflang}: has query params (${url.search})`);
        if (url.hash.length > 1) nonCanonicalHreflangs.push(`${h.hreflang}: has fragment (${url.hash})`);
      } catch {
        relative.push(h.href);
      }
    }
    // Language (ISO 639-1), optional script, optional region (ISO 3166-1 alpha-2 or UN M.49). Case does not matter.
    if (h.hreflang.toLowerCase() !== 'x-default' && !/^[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?$/i.test(h.hreflang)) invalidCodes.push(h.hreflang || '(empty)');
  });
  if (relative.length > 0) issues.push(`Hreflang must use absolute URLs: ${relative.slice(0, 3).join(', ')}`);
  if (invalidCodes.length > 0) issues.push(`Invalid hreflang code(s): ${invalidCodes.slice(0, 5).join(', ')}`);

  return { hreflangs, hasXDefault, hasSelfReference, canonicalInHreflang, langMatchesHreflang, contentMatchesHreflang, selfHreflangLang, issues, duplicateHreflangs, nonCanonicalHreflangs };
}

// ============================================
// CONTENT ANALYSIS
// ============================================

function getReadableText(doc: Document): string {
  // Clone body to avoid modifying original
  const clone = doc.body?.cloneNode(true) as HTMLElement;
  if (!clone) return '';

  // Remove non-content elements
  const removeSelectors = ['script', 'style', 'noscript', 'template', 'svg', 'code', 'pre', 'iframe', '[hidden]', '[aria-hidden="true"]'];
  removeSelectors.forEach(sel => {
    clone.querySelectorAll(sel).forEach(el => el.remove());
  });

  // Get text and clean it
  let text = clone.textContent || '';
  // Remove excessive whitespace
  text = text.replace(/\s+/g, ' ').trim();
  // Remove common non-content patterns
  text = text.replace(/\{[^}]*\}/g, ''); // Remove JSON-like content
  text = text.replace(/function\s*\([^)]*\)/g, ''); // Remove function signatures

  return text;
}

function analyzeContent(doc: Document, htmlLower: string, title: string, htmlLang: string | null) {
  const languageGuess = detectLanguage(getReadableText(doc));
  const headings = {
    h1: Array.from(doc.querySelectorAll('h1')).map((h) => h.textContent?.trim() || ''),
    h2: Array.from(doc.querySelectorAll('h2')).map((h) => h.textContent?.trim() || ''),
    h3: Array.from(doc.querySelectorAll('h3')).map((h) => h.textContent?.trim() || ''),
    h4: Array.from(doc.querySelectorAll('h4')).map((h) => h.textContent?.trim() || ''),
    h5: Array.from(doc.querySelectorAll('h5')).map((h) => h.textContent?.trim() || ''),
    h6: Array.from(doc.querySelectorAll('h6')).map((h) => h.textContent?.trim() || ''),
  };

  // Get clean readable text (excluding scripts, styles, etc.)
  const bodyText = getReadableText(doc);
  const words = bodyText.split(/\s+/).filter((w) => w.length > 0);
  const wordCount = words.length;
  const characterCount = bodyText.length;
  const sentences = bodyText.split(/[.!?]+/).filter((s) => s.trim().length > 0);
  const paragraphs = doc.querySelectorAll('p');
  const readingTime = Math.ceil(wordCount / 200);
  const titleH1Duplicate = title.toLowerCase().trim() === (headings.h1[0]?.toLowerCase().trim() || '') && title.length > 0;

  const paragraphTexts = Array.from(paragraphs).map((p) => p.textContent?.trim() || '').filter((t) => t.length > 50);
  const duplicateParagraphs = paragraphTexts.filter((t, i, arr) => arr.indexOf(t) !== i).length;

  // Language: the declared lang is what readers and search engines are told;
  // detection only overrides it for readability when nothing usable is declared.
  const declaredLanguage = baseLang(htmlLang);
  const detectedLanguage = languageGuess.lang;
  const declaredIsWrong = contradictsDeclared(declaredLanguage, languageGuess);
  const readabilityLanguage = readabilitySupported(declaredLanguage) && !declaredIsWrong
    ? declaredLanguage
    : readabilitySupported(detectedLanguage) ? detectedLanguage : null;
  // Readability is measured on running text only: menus, buttons and footers have no
  // sentence punctuation and would read as one endless "sentence".
  const prose = Array.from(doc.querySelectorAll('p, li, blockquote, dd'))
    .filter((el) => !el.closest('nav, header, footer, aside, [role="navigation"], form') && !el.querySelector('p, li'))
    .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
    .filter((t) => t.split(' ').length >= 8)
    .map((t) => (/[.!?…:;]$/.test(t) ? t : `${t}.`))
    .join(' ');
  const readability = calculateReadability(prose, readabilityLanguage);

  // "AI phrase" density: informational only, and only for English where the list applies.
  let aiScore = 0;
  const aiPhrases: string[] = [];
  const contentLang = declaredLanguage || (languageGuess.confident ? detectedLanguage : null);
  if (contentLang === 'en' && wordCount > 0) {
    let hits = 0;
    PATTERNS.AI_PHRASES.forEach((phrase) => {
      const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]");
      const matches = bodyText.match(new RegExp(`\\b${escaped}\\b`, 'gi'));
      if (matches) {
        hits += matches.length;
        aiPhrases.push(`"${phrase}" (${matches.length}x)`);
      }
    });
    // Phrases per 1,000 words; 10 or more per 1,000 words reads as 100.
    aiScore = Math.min(100, Math.round((hits / wordCount) * 1000 * 10));
  }

  // Title language: only flag a different writing system (Latin title on a
  // Cyrillic page, etc.). Brand names and loanwords make word-level checks unreliable.
  const visibleTitleText = headings.h1[0] || title;
  const contentScript = languageGuess.confident ? languageGuess.script : expectedScript(declaredLanguage);
  const titleScript = dominantScript(visibleTitleText, 8);
  const titleHasContentScript = contentScript ? scriptCounts(visibleTitleText)[contentScript] > 0 : true;
  const titleContentLangMismatch = !!(contentScript && titleScript && titleScript !== contentScript && !titleHasContentScript);
  const titleLanguage = titleContentLangMismatch ? detectLanguage(visibleTitleText).lang : null;

  // Keyword extraction - include Georgian, Cyrillic, German umlauts, Spanish
  // Focus on longer words (4+ chars) which are more likely to be nouns/verbs
  // Filter out page builder syntax (Elementor, WPBakery, Divi, Gutenberg, etc.)
  const pageBuilderPatterns = /^(elementor|wpb|vc_|divi|et_|fl_|fusion|avada|themify|beaver|brizy|oxygen|generateblocks|kadence|stackable|cwp|ugb|uagb|spectra|qubely|jetelements|premium|starter|starter|widget|shortcode|block|module|column|row|section|container|wrapper|inner|layout|grid|flex|content|image|text|button|icon|heading|title|spacer|divider|video|slider|carousel|gallery|accordion|tabs|toggle|counter|progress|testimonial|team|pricing|cta|hero|footer|header|sidebar|menu|nav|post|page|template|dynamic|custom|global|default|style|class|data|attr|config|setting|option|param|args|props|item|list|group|set|get|init|load|render|update|create|destroy|handle|trigger|bind|unbind|ajax|json|html|css|js|php|api|url|src|href|alt|rel|type|name|value|id|index|key|ref|state|effect|hook|context|provider|consumer|redux|store|action|reducer|dispatch|selector|slice|thunk|saga|observable|stream|pipe|map|filter|reduce|foreach|async|await|promise|callback|then|catch|finally|try|error|exception|throw|return|export|import|require|module|define|extend|inherit|super|this|self|proto|constructor|instance|static|public|private|protected|abstract|interface|implements|extends|mixin|trait|decorator|annotation|metadata|reflect|proxy|handler|target|receiver|apply|call|bind|prototype|property|descriptor|enumerable|configurable|writable|freeze|seal|assign|keys|values|entries|from|isarray|typeof|instanceof|null|undefined|true|false|nan|infinity|math|date|regexp|string|number|boolean|object|array|function|symbol|bigint|void|never|any|unknown)$/i;

  const wordFreq: Record<string, number> = {};
  const cleanedWords: string[] = [];

  words.forEach((w) => {
    // Keep Georgian (U+10A0-U+10FF), Cyrillic (U+0400-U+04FF), Latin + German umlauts + Spanish
    const word = w.toLowerCase().replace(/[^\u10A0-\u10FF\u0400-\u04FFa-z0-9äöüßáéíóúñ]/g, '');
    cleanedWords.push(word);
    // Require 4+ characters for better noun/verb detection (excludes most prepositions/articles)
    // Also filter out page builder syntax and technical terms
    if (word.length >= 4 && !PATTERNS.STOP_WORDS.has(word) && !pageBuilderPatterns.test(word)) {
      wordFreq[word] = (wordFreq[word] || 0) + 1;
    }
  });
  const keywordDensity = Object.entries(wordFreq).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([word, count]) => ({ word, count, percentage: Math.round((count / wordCount) * 10000) / 100 }));

  // Long-tail keyword extraction (2-3 word phrases)
  const phraseFreq: Record<string, number> = {};
  for (let i = 0; i < cleanedWords.length - 1; i++) {
    const w1 = cleanedWords[i];
    const w2 = cleanedWords[i + 1];
    const w3 = cleanedWords[i + 2];

    // Skip if words are stop words or too short
    const isValidWord = (w: string) => w && w.length >= 3 && !PATTERNS.STOP_WORDS.has(w);

    // 2-word phrases: both words must be valid
    if (isValidWord(w1) && isValidWord(w2)) {
      const phrase2 = `${w1} ${w2}`;
      phraseFreq[phrase2] = (phraseFreq[phrase2] || 0) + 1;
    }

    // 3-word phrases: first and last must be valid, middle can be a stop word (for patterns like "best X for Y")
    if (isValidWord(w1) && w2 && w2.length >= 2 && isValidWord(w3)) {
      const phrase3 = `${w1} ${w2} ${w3}`;
      phraseFreq[phrase3] = (phraseFreq[phrase3] || 0) + 1;
    }
  }

  // Filter to phrases appearing 2+ times and sort by frequency
  const longTailKeywords = Object.entries(phraseFreq)
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([phrase, count]) => ({ phrase, count }));

  return { headings, wordCount, characterCount, sentenceCount: sentences.length, paragraphCount: paragraphs.length, readingTime, titleH1Duplicate, duplicateParagraphs, aiScore, aiPhrases, readability, keywordDensity, longTailKeywords, detectedLanguage, languageConfident: languageGuess.confident, readabilityLanguage, titleLanguage, titleContentLangMismatch, languageGuess };
}

// ============================================
// LINK ANALYSIS
// ============================================

function analyzeLinks(doc: Document, sourceUrl: string) {
  const links = Array.from(doc.querySelectorAll('a[href]'));
  let sourceHost = '';
  let baseUrl = '';
  let sourceProtocol = '';
  try {
    const parsed = new URL(sourceUrl);
    sourceHost = parsed.hostname;
    baseUrl = `${parsed.protocol}//${parsed.host}`;
    sourceProtocol = parsed.protocol;
  } catch {}

  let internal = 0, external = 0, broken = 0, genericAnchors = 0, nofollow = 0, sponsored = 0, ugc = 0, unsafeExternalCount = 0;
  const brokenList: { href: string; text: string; status: number; reason: string; htmlTag: string }[] = [];
  const genericAnchorsList: { text: string; href: string }[] = [];
  const internalUrls: { href: string; text: string }[] = []; // For redirect checking
  const externalUrls: { href: string; text: string }[] = []; // For 404 checking
  const paginationUrls: { href: string; text: string }[] = [];
  const paginationSet = new Set<string>();
  const normalizeProtocolRelativeUrl = (href: string) => {
    if (!href.startsWith('//')) return href;
    const protocol = sourceProtocol || 'https:';
    return `${protocol}${href}`;
  };

  const resolveInternalUrl = (href: string): string => {
    if (href.startsWith('http')) {
      try {
        const linkHost = new URL(href).hostname;
        if (linkHost === sourceHost) return href;
      } catch {}
      return '';
    }
    if (href.startsWith('//')) {
      try {
        const normalizedHref = normalizeProtocolRelativeUrl(href);
        const linkHost = new URL(normalizedHref).hostname;
        if (linkHost === sourceHost) return normalizedHref;
      } catch {}
      return '';
    }
    if (href.startsWith('/')) return baseUrl + href;
    if (href.startsWith('./') || (!href.includes(':') && href && !href.startsWith('#'))) {
      try { return new URL(href, sourceUrl).href; } catch {}
    }
    return '';
  };

  links.forEach((a) => {
    const href = a.getAttribute('href') || '';
    const text = a.textContent?.trim() || '';
    const textLower = text.toLowerCase();
    const rel = a.getAttribute('rel') || '';

    // Check for empty/invalid hrefs (but NOT anchor links starting with #)
    if (PATTERNS.EMPTY_HREFS.includes(href)) {
      broken++;
      const reason = href === '' ? 'Empty href attribute' :
                     href.startsWith('javascript:') ? 'JavaScript void link (not crawlable)' :
                     href === 'about:blank' ? 'about:blank is not a valid link' : 'Invalid href';
      const displayText = text.substring(0, 60) || '(no text)';
      const displayHref = href === '' ? '""' : href;
      const htmlTag = `<a href="${displayHref}">${displayText}</a>`;
      brokenList.push({ href: displayHref, text: displayText, status: 0, reason, htmlTag });
    }

    // Track internal vs external and collect full internal URLs
    let isInternal = false;
    let fullUrl = '';
    if (href.startsWith('http') || href.startsWith('//')) {
      const normalizedHref = normalizeProtocolRelativeUrl(href);
      try {
        const linkHost = new URL(normalizedHref).hostname;
        if (linkHost === sourceHost) {
          isInternal = true;
          fullUrl = normalizedHref;
        } else {
          external++;
          // Collect external URLs for 404 checking and display
          if (externalUrls.length < 50) {
            externalUrls.push({ href: normalizedHref, text: text.substring(0, 80) });
          }
        }
      } catch {}
    } else if (href.startsWith('/')) {
      isInternal = true;
      fullUrl = baseUrl + href;
    } else if (href.startsWith('./') || (!href.includes(':') && href && !href.startsWith('#'))) {
      isInternal = true;
      try { fullUrl = new URL(href, sourceUrl).href; } catch {}
    }

    if (isInternal) {
      internal++;
      if (fullUrl && !href.includes('#') && internalUrls.length < 50) {
        internalUrls.push({ href: fullUrl, text: text.substring(0, 80) });
      }
    }

    if (PATTERNS.GENERIC_ANCHORS.includes(textLower)) { genericAnchors++; genericAnchorsList.push({ text: textLower, href: href.substring(0, 50) }); }
    if (rel.includes('nofollow')) nofollow++;
    if (rel.includes('sponsored')) sponsored++;
    if (rel.includes('ugc')) ugc++;
    if (a.getAttribute('target') === '_blank' && !rel.includes('noopener')) unsafeExternalCount++;
  });

  const paginationSelectors = [
    'link[rel="prev"][href]',
    'link[rel="next"][href]',
    'a[rel="prev"][href]',
    'a[rel="next"][href]',
    'nav[aria-label*="pagination" i] a[href]',
    '.pagination a[href]',
    '.pager a[href]',
    '.page-numbers[href]',
    '.page-numbers a[href]'
  ];

  doc.querySelectorAll(paginationSelectors.join(',')).forEach((el) => {
    const href = el.getAttribute('href');
    if (!href || href.includes('#')) return;
    const fullUrl = resolveInternalUrl(href);
    if (!fullUrl) return;
    if (paginationSet.has(fullUrl)) return;
    paginationSet.add(fullUrl);
    const text = el.textContent?.trim() || '';
    paginationUrls.push({ href: fullUrl, text: text.substring(0, 80) });
  });

  return {
    total: links.length, internal, external, broken, brokenList: brokenList.slice(0, 10),
    genericAnchors, genericAnchorsList: genericAnchorsList.slice(0, 10),
    nofollow, sponsored, ugc, unsafeExternalCount,
    hasFooterLinks: !!doc.querySelector('footer a'), hasNavLinks: !!doc.querySelector('nav a'),
    internalUrls: internalUrls.slice(0, 50), // For redirect checking and display
    externalUrls: externalUrls.slice(0, 50), // For 404 checking and display
    paginationUrls: paginationUrls.slice(0, 20), // For pagination-specific checks
    redirectLinks: 0, redirectList: [] as { href: string; text: string; status: number; location: string }[],
    brokenExternalLinks: 0, brokenExternalList: [] as { href: string; text: string; status: number; error?: string }[]
  };
}

// ============================================
// IMAGE ANALYSIS
// ============================================

function analyzeImages(doc: Document) {
  const images = Array.from(doc.querySelectorAll('img'));
  const lazyLoaded = images.filter((img) => img.getAttribute('loading') === 'lazy').length;
  const lazyAboveFold = images.slice(0, 3).filter((img) => img.getAttribute('loading') === 'lazy').length;
  const clickableWithoutAlt = images.filter((img) => { const p = img.parentElement; return (p?.tagName === 'A' || p?.tagName === 'BUTTON') && !img.getAttribute('alt'); }).length;
  const srcsetCount = images.filter((img) => img.hasAttribute('srcset')).length;
  const modernFormats = images.filter((img) => { const src = img.getAttribute('src') || ''; return src.includes('.webp') || src.includes('.avif'); }).length;

  // Check for broken/invalid image sources
  const brokenImages: { src: string; alt: string }[] = [];
  // Collect image URLs for size checking
  const imageUrls: { src: string; alt: string }[] = [];
  // Collect images without alt
  const withoutAltList: { src: string; context: string; elementId?: string | null; snippet?: string }[] = [];
  // Collect images without dimensions
  const withoutDimensionsList: { src: string; alt: string; elementId?: string | null; snippet?: string }[] = [];
  // Collect images with empty alt
  const emptyAltList: { src: string; context: string; elementId?: string | null; snippet?: string }[] = [];
  const imageList: {
    src: string;
    alt: string;
    width: string | null;
    height: string | null;
    id: string | null;
    className: string | null;
    format: string | null;
    hasAlt: boolean;
    hasDimensions: boolean;
  }[] = [];
  const pngList: {
    src: string;
    alt: string;
    width: string | null;
    height: string | null;
    id: string | null;
    className: string | null;
    format: string | null;
    hasAlt: boolean;
    hasDimensions: boolean;
  }[] = [];

  const getFormatFromSrc = (src: string): string | null => {
    if (!src) return null;
    const cleanSrc = src.split('?')[0]?.split('#')[0] || '';
    const match = cleanSrc.match(/\.([a-z0-9]+)$/i);
    return match ? match[1].toLowerCase() : null;
  };

  const buildImageSnippet = (img: Element): string => {
    const src = img.getAttribute('src');
    const alt = img.getAttribute('alt');
    const width = img.getAttribute('width');
    const height = img.getAttribute('height');
    const id = img.getAttribute('id');
    const className = img.getAttribute('class');
    const attrs = [
      src ? ` src="${src.substring(0, 60)}"` : '',
      alt !== null ? ` alt="${alt.substring(0, 40)}"` : '',
      width ? ` width="${width}"` : '',
      height ? ` height="${height}"` : '',
      id ? ` id="${id}"` : '',
      className ? ` class="${className.substring(0, 40)}"` : '',
    ].join('');
    return `<img${attrs}>`;
  };

  images.forEach((img) => {
    const src = img.getAttribute('src') || '';
    const alt = img.getAttribute('alt');
    const hasAlt = img.hasAttribute('alt');
    const hasWidth = img.hasAttribute('width');
    const hasHeight = img.hasAttribute('height');
    const id = img.getAttribute('id');
    const className = img.getAttribute('class');
    const width = img.getAttribute('width');
    const height = img.getAttribute('height');
    const format = getFormatFromSrc(src);
    const hasDimensions = hasWidth && hasHeight;

    imageList.push({
      src,
      alt: alt || '',
      width,
      height,
      id,
      className,
      format,
      hasAlt,
      hasDimensions,
    });

    if (format === 'png') {
      pngList.push({
        src,
        alt: alt || '',
        width,
        height,
        id,
        className,
        format,
        hasAlt,
        hasDimensions,
      });
    }

    // Get context (parent tag or nearby text)
    const parent = img.parentElement;
    const context = parent?.tagName === 'A' ? `in link: ${(parent.getAttribute('href') || '').substring(0, 30)}` :
                    parent?.tagName === 'FIGURE' ? 'in figure element' :
                    parent?.className ? `class: ${parent.className.substring(0, 20)}` : '';

    // Check for empty, invalid, or placeholder sources
    if (!src || src === '#' || src === 'undefined' || src === 'null' ||
        src.startsWith('data:,') || src === 'about:blank' ||
        (src.startsWith('data:') && src.length < 50)) {
      brokenImages.push({ src: src || '(empty)', alt: (alt || '(no alt)').substring(0, 30) });
    } else if (src.startsWith('http') && imageUrls.length < 15) {
      // Collect external image URLs for size checking
      imageUrls.push({ src, alt: (alt || '(no alt)').substring(0, 30) });
    }

    // Track images without alt attribute
    if (!hasAlt && withoutAltList.length < 10) {
      const shortSrc = src.length > 60 ? '...' + src.substring(src.length - 50) : src;
      withoutAltList.push({ src: shortSrc, context, elementId: id, snippet: buildImageSnippet(img) });
    }

    // Track images with empty alt (that aren't decorative)
    if (hasAlt && alt === '' && emptyAltList.length < 10) {
      const shortSrc = src.length > 60 ? '...' + src.substring(src.length - 50) : src;
      emptyAltList.push({ src: shortSrc, context, elementId: id, snippet: buildImageSnippet(img) });
    }

    // Track images without dimensions
    if ((!hasWidth || !hasHeight) && withoutDimensionsList.length < 10) {
      const shortSrc = src.length > 60 ? '...' + src.substring(src.length - 50) : src;
      withoutDimensionsList.push({ src: shortSrc, alt: (alt || '(no alt)').substring(0, 30), elementId: id, snippet: buildImageSnippet(img) });
    }
  });

  const withoutAlt = images.filter((img) => !img.hasAttribute('alt')).length;
  const withEmptyAlt = images.filter((img) => img.getAttribute('alt') === '').length;
  const withoutDimensions = images.filter((img) => !img.hasAttribute('width') || !img.hasAttribute('height')).length;

  return {
    total: images.length, withoutAlt, withEmptyAlt, withoutDimensions, lazyLoaded, lazyAboveFold,
    clickableWithoutAlt, decorativeCount: withEmptyAlt, largeImages: images.length - srcsetCount,
    modernFormats, srcsetCount,
    brokenCount: brokenImages.length,
    brokenList: brokenImages.slice(0, 10),
    imageUrls: imageUrls.slice(0, 15), // For size checking
    imageList,
    pngList,
    withoutAltList,
    withoutDimensionsList,
    emptyAltList
  };
}

// ============================================
// SCHEMA ANALYSIS
// ============================================

const normalizeSchemaType = (typeValue: unknown): string[] => {
  if (!typeValue) return [];
  if (Array.isArray(typeValue)) {
    return typeValue.flatMap((value) => normalizeSchemaType(value));
  }
  if (typeof typeValue === 'string') {
    const trimmed = typeValue.trim();
    if (!trimmed) return [];
    const withoutUrl = trimmed.replace(/^https?:\/\/schema\.org\//i, '');
    const withoutNamespace = withoutUrl.includes(':') ? withoutUrl.split(':').pop() || withoutUrl : withoutUrl;
    const normalized = withoutNamespace.split('/').pop() || withoutNamespace;
    return [normalized];
  }
  return [];
};

const extractSchemaItems = (data: unknown): unknown[] => {
  if (!data) return [];
  if (Array.isArray(data)) {
    return data.flatMap((entry) => extractSchemaItems(entry));
  }
  if (typeof data === 'object' && data !== null && '@graph' in data) {
    const graph = (data as { '@graph'?: unknown })['@graph'];
    if (Array.isArray(graph)) {
      return graph;
    }
  }
  return [data];
};

function analyzeSchema(doc: Document) {
  const schemaScripts = doc.querySelectorAll('script[type="application/ld+json"]');
  const schemas: SchemaItem[] = [];
  const types: string[] = [];
  let invalid = 0, missingContext = 0;

  schemaScripts.forEach((script, index) => {
    try {
      const data = JSON.parse(script.textContent || '');
      const items = extractSchemaItems(data);
      const rootContext = typeof data === 'object' && data !== null ? (data as { '@context'?: unknown })['@context'] : undefined;
      items.forEach((item, itemIndex) => {
        const itemRecord = item as Record<string, unknown>;
        const normalizedTypes = normalizeSchemaType(itemRecord['@type']);
        const typeLabel = normalizedTypes.length ? normalizedTypes.join(', ') : 'Unknown';
        normalizedTypes.forEach((type) => types.push(type));
        const schemaIssues: string[] = [];
        const hasContext = !!itemRecord['@context'] || !!rootContext;
        if (!hasContext) { missingContext++; schemaIssues.push('Missing @context'); }
        const requirementsList = normalizedTypes
          .map((type) => PATTERNS.SCHEMA_REQUIREMENTS[type])
          .filter(Boolean);
        if (requirementsList.length > 0) {
          const requiredFields = new Set<string>();
          const needsOneOf = new Set<string>();
          requirementsList.forEach((requirements) => {
            requirements?.required?.forEach((field) => requiredFields.add(field));
            requirements?.needsOneOf?.forEach((field) => needsOneOf.add(field));
          });
          requiredFields.forEach((field) => { if (!itemRecord[field]) schemaIssues.push(`Missing: ${field}`); });
          if (needsOneOf.size > 0 && !Array.from(needsOneOf).some((field) => itemRecord[field])) {
            schemaIssues.push(`Needs one of: ${Array.from(needsOneOf).join(', ')}`);
          }
        }
        schemas.push({ index: `${index + 1}${items.length > 1 ? `.${itemIndex + 1}` : ''}`, type: typeLabel, valid: schemaIssues.length === 0, issues: schemaIssues });
      });
    } catch { invalid++; schemas.push({ index: `${index + 1}`, type: 'Invalid JSON', valid: false, issues: ['Invalid JSON syntax'] }); }
  });

  return { count: schemas.length, types: [...new Set(types)], valid: schemas.filter((s) => s.valid).length, invalid, details: schemas, missingContext, hasWebSiteSearch: types.includes('WebSite'), hasBreadcrumb: types.includes('BreadcrumbList'), hasOrganization: types.includes('Organization') || types.includes('LocalBusiness'), hasFAQ: types.includes('FAQPage'), hasHowTo: types.includes('HowTo') };
}

// ============================================
// SOCIAL ANALYSIS
// ============================================

function analyzeSocial(doc: Document) {
  // Facebook reads og:* from property= and name=, Twitter/X reads twitter:* from name= and property=.
  const meta = (key: string) => doc.querySelector(`meta[property="${key}" i], meta[name="${key}" i]`)?.getAttribute('content')?.trim() || null;
  const og = {
    title: meta('og:title'),
    description: meta('og:description'),
    image: meta('og:image'),
    url: meta('og:url'),
    type: meta('og:type'),
    siteName: meta('og:site_name'),
    locale: meta('og:locale'),
  };
  const twitter = {
    card: meta('twitter:card'),
    site: meta('twitter:site'),
    creator: meta('twitter:creator'),
    title: meta('twitter:title'),
    description: meta('twitter:description'),
    image: meta('twitter:image'),
  };
  return { og, twitter, isComplete: !!(og.title && og.description && og.image && og.url), hasArticleTags: !!(doc.querySelector('meta[property="article:published_time"]') || doc.querySelector('meta[property="article:author"]')) };
}

// ============================================
// ACCESSIBILITY ANALYSIS
// ============================================

// Helper function to parse color values
function parseColor(color: string): { r: number; g: number; b: number } | null {
  if (!color || color === 'transparent' || color === 'inherit' || color === 'initial') return null;

  color = color.trim();
  // Handle rgb/rgba (semi-transparent colours depend on what is behind them: skip)
  const rgbMatch = color.match(/rgba?\s*\(\s*(\d+)\s*,?\s*(\d+)\s*,?\s*(\d+)\s*(?:[,/]\s*([\d.]+%?))?/i);
  if (rgbMatch) {
    const alpha = rgbMatch[4];
    if (alpha !== undefined && (alpha.endsWith('%') ? parseFloat(alpha) < 100 : parseFloat(alpha) < 1)) return null;
    return { r: parseInt(rgbMatch[1]), g: parseInt(rgbMatch[2]), b: parseInt(rgbMatch[3]) };
  }

  // Handle hex colors
  const hexMatch = color.match(/^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i);
  if (hexMatch) {
    return { r: parseInt(hexMatch[1], 16), g: parseInt(hexMatch[2], 16), b: parseInt(hexMatch[3], 16) };
  }

  // Handle short hex
  const shortHexMatch = color.match(/^#?([a-f\d])([a-f\d])([a-f\d])$/i);
  if (shortHexMatch) {
    return {
      r: parseInt(shortHexMatch[1] + shortHexMatch[1], 16),
      g: parseInt(shortHexMatch[2] + shortHexMatch[2], 16),
      b: parseInt(shortHexMatch[3] + shortHexMatch[3], 16)
    };
  }

  // Common color names
  const colorNames: Record<string, { r: number; g: number; b: number }> = {
    white: { r: 255, g: 255, b: 255 }, black: { r: 0, g: 0, b: 0 },
    red: { r: 255, g: 0, b: 0 }, green: { r: 0, g: 128, b: 0 }, blue: { r: 0, g: 0, b: 255 },
    gray: { r: 128, g: 128, b: 128 }, grey: { r: 128, g: 128, b: 128 },
    yellow: { r: 255, g: 255, b: 0 }, orange: { r: 255, g: 165, b: 0 },
    purple: { r: 128, g: 0, b: 128 }, pink: { r: 255, g: 192, b: 203 },
  };
  return colorNames[color.toLowerCase()] || null;
}

// Calculate relative luminance (WCAG formula)
function getLuminance(r: number, g: number, b: number): number {
  const [rs, gs, bs] = [r, g, b].map(c => {
    c = c / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

// Calculate contrast ratio between two colors
function getContrastRatio(color1: { r: number; g: number; b: number }, color2: { r: number; g: number; b: number }): number {
  const l1 = getLuminance(color1.r, color1.g, color1.b);
  const l2 = getLuminance(color2.r, color2.g, color2.b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Parse an inline style attribute into lower-case property → value (last one wins, !important dropped). */
function parseInlineStyle(style: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of style.split(';')) {
    const idx = part.indexOf(':');
    if (idx < 0) continue;
    const prop = part.slice(0, idx).trim().toLowerCase();
    const value = part.slice(idx + 1).replace(/!important/i, '').trim();
    if (prop && value) out[prop] = value;
  }
  return out;
}

/** background-color, or a plain colour given in the background shorthand (no images or gradients). */
function backgroundColorOf(decl: Record<string, string>): string | null {
  if (decl['background-color']) return decl['background-color'];
  const bg = decl.background;
  if (!bg || /url\(|gradient\(/i.test(bg)) return null;
  const token = bg.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|\b[a-z]+\b/i)?.[0];
  return token && parseColor(token) ? token : null;
}

function analyzeAccessibility(doc: Document, htmlLower: string) {
  const aria = analyzeAria(doc);
  // An element has an accessible name if any of these supply one (simplified accname rules).
  const hasAria = (el: Element) => !!(el.getAttribute('aria-label')?.trim() || el.getAttribute('aria-labelledby')?.trim() || el.getAttribute('title')?.trim());
  const hasNamedImage = (el: Element) => !!el.querySelector('img[alt]:not([alt=""]), svg[aria-label], svg title, [role="img"][aria-label]');
  // Elements hidden from assistive technology need no accessible name.
  const hiddenFromAT = (el: Element) => !!el.closest('[aria-hidden="true"], [hidden], [inert]') || (el.getAttribute('style') || '').replace(/\s/g, '').includes('display:none');
  const labelFor = new Set(Array.from(doc.querySelectorAll('label[for]')).map((l) => l.getAttribute('for')));

  const buttonsWithoutLabel = Array.from(doc.querySelectorAll('button')).filter((btn) => !hiddenFromAT(btn) && !btn.textContent?.trim() && !hasAria(btn) && !hasNamedImage(btn)).length;
  const inputsWithoutLabel = Array.from(doc.querySelectorAll('input, select, textarea')).filter((input) => {
    const type = (input.getAttribute('type') || '').toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'image'].includes(type) || hiddenFromAT(input)) return false;
    if (input.closest('label')) return false;
    const id = input.getAttribute('id');
    if (id && labelFor.has(id)) return false;
    // A placeholder is a weak label, but browsers and screen readers do use it.
    return !hasAria(input) && !input.getAttribute('placeholder')?.trim();
  }).length;
  const linksWithoutText = Array.from(doc.querySelectorAll('a[href]')).filter((a) => !hiddenFromAT(a) && !a.textContent?.trim() && !hasAria(a) && !hasNamedImage(a)).length;
  const iframesWithoutTitle = Array.from(doc.querySelectorAll('iframe')).filter((iframe) => !iframe.getAttribute('title')).length;

  const headingLevels = [1, 2, 3, 4, 5, 6].filter((level) => doc.querySelector(`h${level}`));
  const skippedHeadings: string[] = [];
  for (let i = 1; i < headingLevels.length; i++) { if (headingLevels[i] - headingLevels[i - 1] > 1) skippedHeadings.push(`H${headingLevels[i - 1]} → H${headingLevels[i]}`); }

  const hasSkipLink = !!(doc.querySelector('a[href="#main"]') || doc.querySelector('a[href="#content"]') || doc.querySelector('.skip-link') || doc.querySelector('[class*="skip"]'));
  const positiveTabindex = Array.from(doc.querySelectorAll('[tabindex]')).filter((el) => parseInt(el.getAttribute('tabindex') || '0', 10) > 0).length;
  const tablesWithoutHeaders = Array.from(doc.querySelectorAll('table')).filter((table) => !table.querySelector('th')).length;
  const autoplayMedia = doc.querySelectorAll('video[autoplay], audio[autoplay]').length;

  // Contrast checking - analyze inline styles and style attributes
  const lowContrastElements: { element: string; text: string; foreground: string; background: string; ratio: number; wcagAA: boolean; wcagAAA: boolean; section: string; css?: string }[] = [];
  let colorContrastIssues = 0;
  const sectionIssues: Record<string, number> = {};

  // Helper to get section name for an element
  const getSectionName = (el: Element): string => {
    // Check if inside specific semantic sections
    if (el.closest('header') || el.closest('[role="banner"]')) return 'Header';
    if (el.closest('footer') || el.closest('[role="contentinfo"]')) return 'Footer';
    if (el.closest('nav') || el.closest('[role="navigation"]')) return 'Navigation';
    if (el.closest('aside') || el.closest('[role="complementary"]')) return 'Sidebar';
    if (el.closest('main') || el.closest('[role="main"]')) return 'Main Content';
    if (el.closest('form')) return 'Form';
    if (el.closest('article')) return 'Article';
    if (el.closest('.hero') || el.closest('[class*="hero"]')) return 'Hero Section';
    if (el.closest('.banner') || el.closest('[class*="banner"]')) return 'Banner';
    if (el.closest('.card') || el.closest('[class*="card"]')) return 'Card';
    if (el.closest('.btn') || el.closest('button') || el.closest('[class*="button"]')) return 'Button';
    return 'Other';
  };

  // Contrast is only checked where both colours are known from inline styles:
  // on the element itself, or text colour on the element and background on its parent.
  // Stylesheet colours would need a rendering engine, so they are not guessed.
  const elementsWithColor = doc.querySelectorAll('[style]');
  elementsWithColor.forEach((el) => {
    const decl = parseInlineStyle(el.getAttribute('style') || '');
    const fgRaw = decl.color;
    if (!fgRaw) return;
    const ownText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent?.trim());
    if (!ownText) return;
    const bgRaw = backgroundColorOf(decl) || backgroundColorOf(parseInlineStyle(el.parentElement?.getAttribute('style') || ''));
    if (!bgRaw) return;
    const fgColor = parseColor(fgRaw);
    const bgColor = parseColor(bgRaw);
    if (!fgColor || !bgColor) return;

    const ratio = getContrastRatio(fgColor, bgColor);
    // WCAG 1.4.3: 4.5:1, or 3:1 for large text (24px, or 18.66px bold).
    const fontSize = parseFloat(decl['font-size'] || '');
    const bold = /^(bold|bolder|[6-9]00)$/.test(decl['font-weight'] || '') || /^(H[1-3]|STRONG|B)$/.test(el.tagName);
    const large = /^H[12]$/.test(el.tagName) || (decl['font-size']?.endsWith('px') && (fontSize >= 24 || (bold && fontSize >= 18.66)));
    const required = large ? 3 : 4.5;
    if (ratio >= required) return;

    colorContrastIssues++;
    const section = getSectionName(el);
    sectionIssues[section] = (sectionIssues[section] || 0) + 1;
    if (lowContrastElements.length < 8) {
      lowContrastElements.push({
        element: (el as HTMLElement).outerHTML?.substring(0, 150) || `<${el.tagName.toLowerCase()}>`,
        text: el.textContent?.trim().substring(0, 30) || '',
        foreground: fgRaw,
        background: bgRaw,
        ratio: Math.round(ratio * 100) / 100,
        wcagAA: false,
        wcagAAA: false,
        section,
      });
    }
  });

  // Contrast score calculation
  const passedWCAG_AA = colorContrastIssues === 0;
  const passedWCAG_AAA = colorContrastIssues === 0 && lowContrastElements.length === 0;
  const contrastScore = Math.max(0, 100 - (colorContrastIssues * 15));

  // Sort section issues by count and create contrastIssuesList
  const sortedSectionIssues = Object.entries(sectionIssues)
    .sort((a, b) => b[1] - a[1])
    .map(([section, count]) => ({ section, count }));

  // Group lowContrastElements by section for the contrastIssuesList
  const contrastIssuesList: { type: string; count: number; details: { element: string; foreground: string; background: string; ratio: number; wcagAA: boolean; wcagAAA: boolean; css?: string }[] }[] = [];

  const groupedBySection = new Map<string, typeof lowContrastElements>();
  lowContrastElements.forEach(item => {
    const existing = groupedBySection.get(item.section) || [];
    existing.push(item);
    groupedBySection.set(item.section, existing);
  });

  groupedBySection.forEach((details, type) => {
    contrastIssuesList.push({
      type,
      count: sectionIssues[type] || details.length,
      details: details.map(d => ({
        element: d.element,
        foreground: d.foreground,
        background: d.background,
        ratio: d.ratio,
        wcagAA: d.wcagAA,
        wcagAAA: d.wcagAAA,
        css: d.css
      }))
    });
  });

  // Sort by count descending
  contrastIssuesList.sort((a, b) => b.count - a.count);

  const contrastDetails = {
    lowContrastElements,
    passedWCAG_AA,
    passedWCAG_AAA,
    score: contrastScore,
    sectionIssues: sortedSectionIssues,
    contrastIssuesList
  };

  return {
    buttonsWithoutLabel, inputsWithoutLabel, linksWithoutText, iframesWithoutTitle, skippedHeadings,
    hasSkipLink, hasLangAttribute: !!doc.documentElement?.getAttribute('lang'), clickableImagesWithoutAlt: 0,
    positiveTabindex, hasMainLandmark: aria.landmarks.main > 0, hasNavLandmark: aria.landmarks.nav > 0,
    hasFocusVisible: htmlLower.includes(':focus-visible') || htmlLower.includes('focus-visible'),
    colorContrastIssues, contrastDetails, contrastIssuesList, aria, tablesWithoutHeaders, autoplayMedia
  };
}

// ============================================
// PERFORMANCE ANALYSIS
// ============================================

function analyzePerformance(doc: Document, html: string, htmlLower: string) {
  const scripts = doc.querySelectorAll('script');
  const stylesheets = doc.querySelectorAll('link[rel="stylesheet"]');
  const headScripts = doc.querySelectorAll('head script[src]');
  const renderBlockingScripts = Array.from(headScripts).filter((s) => {
    const type = (s.getAttribute('type') || '').trim().toLowerCase();
    const isClassicJs = !type || /^(text|application)\/(x-)?(java|ecma)script$/.test(type);
    return isClassicJs && !s.hasAttribute('async') && !s.hasAttribute('defer');
  }).length;
  const preloads = doc.querySelectorAll('link[rel="preload"]');
  const preloadsWithoutAs = Array.from(preloads).filter((link) => !link.getAttribute('as')).length;
  const fontFaces = html.match(/@font-face\s*\{[^}]*\}/gi) || [];
  const fontsWithoutDisplay = fontFaces.filter((ff) => !ff.includes('font-display')).length;
  const htmlSize = new Blob([html]).size;
  const estimatedWeight = htmlSize > 1000000 ? `${(htmlSize / 1000000).toFixed(2)} MB` : `${(htmlSize / 1000).toFixed(2)} KB`;

  return {
    totalScripts: scripts.length, totalStylesheets: stylesheets.length, renderBlockingScripts, renderBlockingStyles: stylesheets.length,
    asyncScripts: doc.querySelectorAll('script[async]').length, deferScripts: doc.querySelectorAll('script[defer]').length, moduleScripts: doc.querySelectorAll('script[type="module"]').length,
    inlineScripts: doc.querySelectorAll('script:not([src])').length, inlineStyles: doc.querySelectorAll('style').length,
    preloads: preloads.length, preloadsWithoutAs, preconnects: doc.querySelectorAll('link[rel="preconnect"]').length, prefetches: doc.querySelectorAll('link[rel="prefetch"]').length, dnsPrefetches: doc.querySelectorAll('link[rel="dns-prefetch"]').length,
    fontsWithoutDisplay, webFonts: doc.querySelectorAll('link[href*="fonts.googleapis.com"], link[href*="fonts.gstatic.com"]').length,
    criticalCssInlined: doc.querySelectorAll('style').length > 0, hasServiceWorker: htmlLower.includes('serviceworker') || htmlLower.includes('service-worker'), htmlSize, estimatedWeight,
  };
}

// ============================================
// SECURITY ANALYSIS
// ============================================

function analyzeSecurity(doc: Document, sourceUrl: string, htmlLower: string) {
  const isHttps = sourceUrl?.startsWith('https://') ?? false;
  const mixedContentUrls: string[] = [];
  if (isHttps) {
    const loaded = 'img[src], script[src], iframe[src], video[src], audio[src], source[src], embed[src], object[data], link[href][rel~="stylesheet" i], link[href][rel~="icon" i], link[href][rel~="preload" i], link[href][rel~="modulepreload" i], link[href][rel~="manifest" i]';
    doc.querySelectorAll(loaded).forEach((el) => {
      const url = (el.getAttribute('src') || el.getAttribute('href') || el.getAttribute('data') || '').trim();
      if (/^http:\/\//i.test(url)) mixedContentUrls.push(url);
    });
  }

  return {
    isHttps, mixedContentCount: mixedContentUrls.length, mixedContentUrls: mixedContentUrls.slice(0, 5), protocolRelativeCount: doc.querySelectorAll('[src^="//"], [href^="//"]').length, unsafeExternalLinks: 0,
    hasCSP: !!doc.querySelector('meta[http-equiv="content-security-policy" i]'), hasXFrameOptions: false, hasXContentTypeOptions: false, hasReferrerPolicy: !!doc.querySelector('meta[name="referrer"]'), hasCORS: false,
    formWithoutAction: doc.querySelectorAll('form:not([action])').length, passwordFieldWithoutAutocomplete: doc.querySelectorAll('input[type="password"]:not([autocomplete])').length,
  };
}

// ============================================
// PLATFORM DETECTION
// ============================================

function analyzePlatform(doc: Document, htmlLower: string, visibleWords: number) {
  const cms: string[] = [], frameworks: string[] = [], analytics: string[] = [], advertising: string[] = [];
  PATTERNS.CMS.forEach((c) => { if (c.patterns.some((p) => htmlLower.includes(p.toLowerCase()))) cms.push(c.name); });
  PATTERNS.FRAMEWORKS.forEach((f) => { if (f.patterns.some((p) => htmlLower.includes(p.toLowerCase()))) frameworks.push(f.name); });
  PATTERNS.ANALYTICS.forEach((a) => { if (a.patterns.some((p) => htmlLower.includes(p.toLowerCase()))) analytics.push(a.name); });
  PATTERNS.ADVERTISING.forEach((a) => { if (a.patterns.some((p) => htmlLower.includes(p.toLowerCase()))) advertising.push(a.name); });

  // Client-side rendered: an app mount point and almost no text in the HTML that was served.
  const hasAppRoot = !!doc.querySelector('#root, #app, #__next, #__nuxt, [data-reactroot], [ng-version], app-root');
  const hasScripts = doc.querySelectorAll('script[src]').length > 0;
  const isCSR = hasAppRoot && hasScripts && visibleWords < 50;

  const html = doc.documentElement;
  const hasAMP = !!html && (html.hasAttribute('amp') || html.hasAttribute('⚡')) || !!doc.querySelector('link[rel="amphtml" i]');

  const renderMethod: RenderMethod = isCSR ? 'csr' : 'ssr';
  return { cms: [...new Set(cms)], frameworks: [...new Set(frameworks)], analytics: [...new Set(analytics)], advertising: [...new Set(advertising)], renderMethod, isCSR, isPWA: !!doc.querySelector('link[rel="manifest" i]') && htmlLower.includes('serviceworker'), hasAMP };
}

// ============================================
// TRUST SIGNALS
// ============================================

function analyzeTrustSignals(doc: Document, schema: any) {
  const allLinks = Array.from(doc.querySelectorAll('a[href]'));
  const hrefs = allLinks.map((a) => (a.getAttribute('href') || '').toLowerCase());
  const texts = allLinks.map((a) => (a.textContent || '').toLowerCase());
  const bodyText = doc.body?.textContent?.toLowerCase() || '';
  const htmlLower = doc.documentElement?.outerHTML?.toLowerCase() || '';

  // About page detection - check multiple languages
  const aboutPatterns = ['about', 'über-uns', 'ueber-uns', 'uber-uns', '%c3%bcber-uns', 'unternehmen', 'impressum', 'a-propos', 'qui-sommes-nous', 'შესახებ', 'о-нас', 'chi-siamo', 'qui-sommes-nous', 'quienes-somos'];
  const hasAboutPage = hrefs.some((h) => aboutPatterns.some((p) => h.includes(p))) || texts.some((t) => aboutPatterns.some((p) => t.includes(p)));
  // Contact page detection
  const contactPatterns = ['contact', 'kontakt', 'კონტაქტ', 'contatto', 'contacto', 'связаться'];
  const hasContactPage = hrefs.some((h) => contactPatterns.some((p) => h.includes(p))) || texts.some((t) => contactPatterns.some((p) => t.includes(p)));
  // Privacy page detection
  const privacyPatterns = ['privacy', 'datenschutz', 'კონფიდენციალ', 'privacidad', 'confidentialite', 'riservatezza'];
  const hasPrivacyPage = hrefs.some((h) => privacyPatterns.some((p) => h.includes(p))) || texts.some((t) => privacyPatterns.some((p) => t.includes(p)));
  const hasTermsPage = hrefs.some((h) => PATTERNS.TRUST_PATTERNS.terms.some((p) => h.includes(p)));
  const hasCookiePolicy = hrefs.some((h) => PATTERNS.TRUST_PATTERNS.cookie.some((p) => h.includes(p)));
  // Author detection - check multiple selectors and patterns
  const authorSelectors = ['[rel="author"]', '.author', '[itemprop="author"]', 'meta[name="author"]', '.post-author', '.entry-author', '.article-author', '[class*="author"]', '.verfasser', '.autor', '.by-author', '.byline'];
  const hasAuthor = authorSelectors.some((sel) => !!doc.querySelector(sel)) || bodyText.includes('geschrieben von') || bodyText.includes('author:') || bodyText.includes('written by');
  const hasPublishDate = !!(doc.querySelector('time[datetime]') || doc.querySelector('[itemprop="datePublished"]') || doc.querySelector('meta[property="article:published_time"]'));
  const hasModifiedDate = !!(doc.querySelector('[itemprop="dateModified"]') || doc.querySelector('meta[property="article:modified_time"]'));
  const hasCopyright = bodyText.includes('©') || bodyText.includes('copyright');
  const hasAddress = !!(doc.querySelector('address') || doc.querySelector('[itemprop="address"]'));
  // A phone number counts when it is marked up as one; digit patterns in text also match prices, IDs and dates.
  const hasPhone = hrefs.some((h) => h.startsWith('tel:')) || !!doc.querySelector('[itemprop="telephone"]') || /"telephone"\s*:/.test(htmlLower);
  const hasEmail = hrefs.some((h) => h.startsWith('mailto:')) || /[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/i.test(bodyText);

  const socialPlatforms: string[] = [];
  PATTERNS.SOCIAL_PLATFORMS.forEach((sp) => { if (hrefs.some((h) => h.includes(sp.pattern))) socialPlatforms.push(sp.name); });

  return { hasAboutPage, hasContactPage, hasPrivacyPage, hasTermsPage, hasCookiePolicy, hasAuthor, hasPublishDate, hasModifiedDate, hasCopyright, hasAddress, hasPhone, hasEmail, socialLinksCount: socialPlatforms.length, socialPlatforms: [...new Set(socialPlatforms)], hasSSLBadge: PATTERNS.TRUST_PATTERNS.ssl.some((p) => htmlLower.includes(p)), hasPaymentBadges: PATTERNS.TRUST_PATTERNS.payment.some((p) => htmlLower.includes(p)), hasReviews: PATTERNS.TRUST_PATTERNS.review.some((p) => htmlLower.includes(p)), hasCertifications: PATTERNS.TRUST_PATTERNS.certification.some((p) => htmlLower.includes(p)) };
}

// ============================================
// MOBILE FRIENDLINESS
// ============================================

function analyzeMobile(doc: Document, html: string, sourceUrl: string): MobileData {
  const issues: string[] = [];
  let score = 100;

  // Viewport analysis
  const viewportMeta = doc.querySelector('meta[name="viewport"]');
  const viewportContent = viewportMeta?.getAttribute('content') || null;
  const hasViewport = !!viewportContent;
  const hasWidthDeviceWidth = viewportContent?.includes('width=device-width') ?? false;
  const hasInitialScale = viewportContent?.includes('initial-scale') ?? false;
  const hasUserScalable = viewportContent?.includes('user-scalable=no') || viewportContent?.includes('user-scalable=0') || false;

  if (!hasViewport) {
    issues.push('Missing viewport meta tag - page will display incorrectly on mobile');
    score -= 30; // More severe penalty
  } else if (!hasWidthDeviceWidth) {
    issues.push('Viewport missing width=device-width');
    score -= 15;
  }
  if (hasUserScalable) {
    issues.push('user-scalable=no blocks zooming - accessibility issue');
    score -= 10;
  }

  // Mobile-specific meta tags
  const hasThemeColor = !!doc.querySelector('meta[name="theme-color"]');
  const hasAppleMobileWebAppCapable = !!doc.querySelector('meta[name="apple-mobile-web-app-capable"]');
  const hasAppleTouchIcon = !!doc.querySelector('link[rel="apple-touch-icon"]');
  const hasManifest = !!doc.querySelector('link[rel="manifest"]');

  // Tap targets: only sizes we can actually see (inline width/height in px).
  // WCAG 2.2 (2.5.8) minimum target size is 24×24 CSS px.
  const clickables = doc.querySelectorAll('a[href], button, input[type="button"], input[type="submit"], [onclick], [role="button"]');
  const tapTargetsList: { element: string; size: string }[] = [];
  let smallTapTargets = 0;
  const MIN_TARGET = 24;

  clickables.forEach((el) => {
    const decl = parseInlineStyle(el.getAttribute('style') || '');
    const w = decl.width?.match(/^(\d+(?:\.\d+)?)px$/)?.[1];
    const h = decl.height?.match(/^(\d+(?:\.\d+)?)px$/)?.[1];
    const small = (w && parseFloat(w) < MIN_TARGET) || (h && parseFloat(h) < MIN_TARGET);
    if (!small) return;
    smallTapTargets++;
    if (tapTargetsList.length < 5) tapTargetsList.push({ element: el.tagName.toLowerCase(), size: `${w || 'auto'}×${h || 'auto'}px` });
  });

  if (smallTapTargets > 0) {
    issues.push(`${smallTapTargets} tap target(s) smaller than ${MIN_TARGET}×${MIN_TARGET}px`);
    score -= Math.min(15, smallTapTargets * 3);
  }

  // Text size analysis - look for small font sizes in styles
  const htmlLower = html.toLowerCase();
  const smallFontMatches = htmlLower.match(/font-size\s*:\s*(\d+)px/g) || [];
  let smallTextElements = 0;
  smallFontMatches.forEach((match) => {
    const size = parseInt(match.match(/(\d+)/)?.[1] || '16');
    if (size < 12) smallTextElements++;
  });

  // Check for relative font sizes (good practice)
  const usesRelativeFontSizes = htmlLower.includes('font-size:') &&
    (htmlLower.includes('rem') || htmlLower.includes('em') || htmlLower.includes('%'));

  if (smallTextElements > 3) {
    issues.push(`${smallTextElements} elements with <12px font - hard to read on mobile`);
    score -= 10;
  }

  // Media queries, flexbox, grid: visible only in inline CSS. With external
  // stylesheets we cannot see the CSS, so "no responsive design" is not claimed.
  const mediaQueryMatches = html.match(/@media[^{]+\{/g) || [];
  const hasMediaQueries = mediaQueryMatches.length > 0 || !!doc.querySelector('link[rel~="stylesheet" i][media*="width"], source[media*="width"]');
  const mediaQueryCount = mediaQueryMatches.length;
  const hasFlexbox = /display\s*:\s*(inline-)?flex/.test(htmlLower);
  const hasGrid = /display\s*:\s*(inline-)?grid/.test(htmlLower);
  const hasExternalCss = doc.querySelectorAll('link[rel~="stylesheet" i][href]').length > 0;
  const responsiveUnknown = hasExternalCss;

  // Normal HTML flow adapts to the screen by itself, so missing media queries/flexbox/grid
  // are not a problem on their own. They are only mentioned (not scored) for context.
  if (!hasMediaQueries && !hasFlexbox && !hasGrid && !responsiveUnknown) {
    issues.push('No media queries, flexbox or grid found in inline CSS');
  }

  // Fixed widths wider than a phone screen. Only the `width` property counts
  // (max-width/min-width are what make layouts responsive), and width attributes
  // on images/video/iframes are intrinsic sizes that CSS usually scales down.
  let fixedWidthElements = 0;
  let horizontalScrollRisk = false;
  const fixedWidthList: { width: string; context: string; elementId?: string | null; snippet?: string }[] = [];
  const warningWidthThreshold = 320;
  const mobileWidthThreshold = 360;

  const describe = (el: Element, widthText: string, source: 'style' | 'attr') => {
    const tagName = el.tagName.toLowerCase();
    const id = el.getAttribute('id');
    const className = el.getAttribute('class');
    const attrs = [
      id ? ` id="${id}"` : '',
      className ? ` class="${className.substring(0, 60)}"` : '',
      source === 'attr' ? ` width="${widthText}"` : ` style="width: ${widthText};"`,
    ].join('');
    return { context: `<${tagName}${id ? ` id="${id}"` : ''}${className ? ` class="${className.substring(0, 50)}"` : ''}>`, snippet: `<${tagName}${attrs}>`, elementId: id };
  };

  const recordWidth = (el: Element, width: number, widthText: string, source: 'style' | 'attr') => {
    if (width <= warningWidthThreshold) return;
    fixedWidthElements++;
    if (width > mobileWidthThreshold) horizontalScrollRisk = true;
    if (fixedWidthList.length < 10) fixedWidthList.push({ width: `${width}px`, ...describe(el, widthText, source) });
  };

  doc.querySelectorAll('body [style]').forEach((el) => {
    const decl = parseInlineStyle(el.getAttribute('style') || '');
    const px = decl.width?.match(/^(\d+(?:\.\d+)?)px$/);
    if (!px) return;
    // width:800px together with max-width:100% shrinks on phones.
    if (decl['max-width'] && /%|vw/.test(decl['max-width'])) return;
    recordWidth(el, parseFloat(px[1]), decl.width, 'style');
  });

  doc.querySelectorAll('table[width], td[width], th[width]').forEach((el) => {
    const raw = el.getAttribute('width') || '';
    if (raw.includes('%')) return;
    const width = parseInt(raw, 10);
    if (!Number.isNaN(width)) recordWidth(el, width, raw, 'attr');
  });

  // Without width=device-width the page is laid out at desktop width anyway; that is reported
  // as a viewport problem, and per-element overflow would only repeat it.
  if (!hasWidthDeviceWidth) horizontalScrollRisk = false;

  if (horizontalScrollRisk) {
    issues.push(`Fixed-width elements >${mobileWidthThreshold}px cause horizontal scrolling on mobile`);
    score -= 15;
  } else if (fixedWidthElements > 0) {
    issues.push(`${fixedWidthElements} element(s) with fixed width >${warningWidthThreshold}px may cause issues on small screens`);
  }

  // Responsive images
  const images = doc.querySelectorAll('img');
  const totalImages = images.length;
  let responsiveImagesCount = 0;

  images.forEach((img) => {
    if (img.hasAttribute('srcset') || img.closest('picture')) {
      responsiveImagesCount++;
    }
  });

  if (totalImages > 5 && responsiveImagesCount < totalImages * 0.3) {
    issues.push(`Only ${responsiveImagesCount}/${totalImages} images have srcset - loading large images on mobile`);
    score -= 10;
  }

  // Bonus points (reduced to not inflate scores)
  if (hasManifest) score += 3;
  if (hasThemeColor) score += 1;
  if (usesRelativeFontSizes) score += 2;

  return {
    hasViewport,
    viewportContent,
    hasWidthDeviceWidth,
    hasInitialScale,
    hasUserScalable,
    smallTapTargets,
    tapTargetsList,
    smallTextElements,
    usesRelativeFontSizes,
    hasMediaQueries,
    mediaQueryCount,
    responsiveUnknown,
    hasFlexbox,
    hasGrid,
    horizontalScrollRisk,
    fixedWidthElements,
    fixedWidthList,
    hasThemeColor,
    hasAppleMobileWebAppCapable,
    hasAppleTouchIcon,
    hasManifest,
    responsiveImagesCount,
    totalImages,
    score: Math.max(0, Math.min(100, score)),
    issues
  };
}

// ============================================
// EXTERNAL RESOURCES
// ============================================

function analyzeExternalResources(doc: Document, sourceUrl: string): ExternalResourcesData {
  let sourceDomain = '';
  try {
    sourceDomain = new URL(sourceUrl).hostname;
  } catch {}

  const isThirdParty = (url: string): boolean => {
    try {
      const urlDomain = new URL(url, sourceUrl).hostname;
      return urlDomain !== sourceDomain;
    } catch {
      return false;
    }
  };

  const getDomain = (url: string): string => {
    try {
      return new URL(url, sourceUrl).hostname;
    } catch {
      return '';
    }
  };

  // CSS Files
  const stylesheets = doc.querySelectorAll('link[rel="stylesheet"]');
  const cssFiles: { url: string; isThirdParty: boolean }[] = [];

  stylesheets.forEach((link) => {
    const href = link.getAttribute('href');
    if (href) {
      cssFiles.push({
        url: href,
        isThirdParty: isThirdParty(href)
      });
    }
  });

  // JavaScript Files
  const scripts = doc.querySelectorAll('script[src]');
  const jsFiles: { url: string; isThirdParty: boolean; async: boolean; defer: boolean; module: boolean }[] = [];

  scripts.forEach((script) => {
    const src = script.getAttribute('src');
    if (src) {
      jsFiles.push({
        url: src,
        isThirdParty: isThirdParty(src),
        async: script.hasAttribute('async'),
        defer: script.hasAttribute('defer'),
        module: script.getAttribute('type') === 'module'
      });
    }
  });

  // Font Files
  const fontFiles: { url: string; format: string | null }[] = [];
  const googleFonts: string[] = [];

  // Check link tags for fonts
  doc.querySelectorAll('link[rel="preload"][as="font"], link[href*="fonts.googleapis.com"], link[href*="fonts.gstatic.com"]').forEach((link) => {
    const href = link.getAttribute('href');
    if (href) {
      if (href.includes('fonts.googleapis.com')) {
        // Extract font family names from Google Fonts URL
        const familyMatch = href.match(/family=([^&]+)/);
        if (familyMatch) {
          const families = familyMatch[1].split('|').map(f => f.split(':')[0].replace(/\+/g, ' '));
          googleFonts.push(...families);
        }
      }
      fontFiles.push({
        url: href,
        format: href.includes('.woff2') ? 'woff2' : href.includes('.woff') ? 'woff' : href.includes('.ttf') ? 'ttf' : null
      });
    }
  });

  // Also check @font-face in style tags
  const styleTags = doc.querySelectorAll('style');
  styleTags.forEach((style) => {
    const content = style.textContent || '';
    const fontFaceMatches = content.match(/url\(['"]?([^'")\s]+\.(woff2?|ttf|otf|eot))['"]?\)/gi) || [];
    fontFaceMatches.forEach((match) => {
      const urlMatch = match.match(/url\(['"]?([^'")\s]+)['"]?\)/);
      if (urlMatch) {
        fontFiles.push({
          url: urlMatch[1],
          format: urlMatch[1].includes('.woff2') ? 'woff2' : urlMatch[1].includes('.woff') ? 'woff' : 'other'
        });
      }
    });
  });

  // Collect all third-party domains
  const thirdPartyDomainsSet = new Set<string>();

  cssFiles.forEach((f) => {
    if (f.isThirdParty) thirdPartyDomainsSet.add(getDomain(f.url));
  });
  jsFiles.forEach((f) => {
    if (f.isThirdParty) thirdPartyDomainsSet.add(getDomain(f.url));
  });
  fontFiles.forEach((f) => {
    const domain = getDomain(f.url);
    if (domain && domain !== sourceDomain) thirdPartyDomainsSet.add(domain);
  });

  // Also check images for third-party domains
  doc.querySelectorAll('img[src]').forEach((img) => {
    const src = img.getAttribute('src');
    if (src && isThirdParty(src)) {
      thirdPartyDomainsSet.add(getDomain(src));
    }
  });

  const thirdPartyDomains = Array.from(thirdPartyDomainsSet).filter(Boolean);

  // Suggest preconnects for frequently used third-party domains
  const suggestedPreconnects: string[] = [];
  thirdPartyDomains.forEach((domain) => {
    // Check if already has preconnect
    const hasPreconnect = !!doc.querySelector(`link[rel="preconnect"][href*="${domain}"]`);
    if (!hasPreconnect && domain) {
      suggestedPreconnects.push(domain);
    }
  });

  return {
    cssFiles,
    cssCount: cssFiles.length,
    jsFiles,
    jsCount: jsFiles.length,
    fontFiles,
    fontCount: fontFiles.length,
    googleFonts: [...new Set(googleFonts)],
    thirdPartyDomains,
    thirdPartyCount: thirdPartyDomains.length,
    suggestedPreconnects: suggestedPreconnects.slice(0, 5)
  };
}

// ============================================
// COLLECT ISSUES
// ============================================

// Severity phrases in English
const SEVERITY_PHRASES = {
  critical: 'CRITICAL! Requires immediate attention.',
  high: 'High priority! Significantly impacts SEO.',
  medium: 'Medium priority. Recommended to fix.',
  low: 'Low priority. Nice to have improvement.'
};

const sameBase = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && baseLang(a) === baseLang(b);

function collectIssues(data: any): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const { technical, international, content, links, images, schema, social, accessibility, dom, performance, security, platform, mobile } = data;

  // Title - CRITICAL for SEO
  if (!technical.title.value) issues.push({ id: 'no-title', severity: 'critical', category: 'Technical', issue: 'Missing title tag', issueGe: 'Missing title tag', location: '<head>', fix: 'Add <title>Your Page Title</title> in <head>', fixGe: 'Add <title>Your Page Title</title> in <head>', details: `${SEVERITY_PHRASES.critical} Title tag is the most important SEO element. Google uses it in search results. Without it, the page cannot rank properly.` });
  else if (technical.title.length < 30) issues.push({ id: 'title-short', severity: 'medium', category: 'Technical', issue: `Title too short (${technical.title.length} chars)`, issueGe: `Title too short (${technical.title.length} chars)`, location: `<title>${technical.title.value}</title>`, fix: 'Expand to 30-60 characters with keywords', fixGe: 'Expand to 30-60 characters with keywords', details: `${SEVERITY_PHRASES.medium} Current: "${technical.title.value}". Short titles lose ranking potential. Add target keywords.` });
  else if (technical.title.length > 60) issues.push({ id: 'title-long', severity: 'medium', category: 'Technical', issue: `Title may be truncated (${technical.title.length} chars)`, issueGe: `Title may be truncated (${technical.title.length} chars)`, location: `<title>${technical.title.value}</title>`, fix: 'Keep important keywords in first 60 chars', fixGe: 'Keep important keywords in first 60 chars', details: `${SEVERITY_PHRASES.medium} Current: "${technical.title.value.substring(0, 70)}...". Google displays max 60 characters.` });

  // Meta description - Important for CTR
  if (!technical.metaDesc.value) issues.push({ id: 'no-meta-desc', severity: 'high', category: 'Technical', issue: 'Missing meta description', issueGe: 'Missing meta description', location: '<head>', fix: 'Add <meta name="description" content="...">', fixGe: 'Add <meta name="description" content="...">', details: `${SEVERITY_PHRASES.high} Meta description affects CTR (Click-Through Rate). Without it, Google will select text from the page, which may not be optimal.` });
  else if (technical.metaDesc.length < 70) issues.push({ id: 'meta-desc-short', severity: 'low', category: 'Technical', issue: `Meta description short (${technical.metaDesc.length} chars)`, issueGe: `Meta description short (${technical.metaDesc.length} chars)`, location: `<meta name="description" content="${technical.metaDesc.value}">`, fix: 'Expand to 120-160 chars with call-to-action', fixGe: 'Expand to 120-160 chars with call-to-action', details: `${SEVERITY_PHRASES.low} Current: "${technical.metaDesc.value}". Short descriptions fail to attract users. Add benefits and CTA.` });
  else if (technical.metaDesc.length > 160) issues.push({ id: 'meta-desc-long', severity: 'low', category: 'Technical', issue: `Meta description truncated (${technical.metaDesc.length} chars)`, issueGe: `Meta description truncated (${technical.metaDesc.length} chars)`, location: `<meta name="description" content="${technical.metaDesc.value.substring(0, 80)}...">`, fix: 'Keep under 160 chars', fixGe: 'Keep under 160 chars', details: `${SEVERITY_PHRASES.low} Google truncates 160+ chars with "...". Put key information at the beginning.` });

  // Canonical
  if (technical.canonical.count === 0) issues.push({ id: 'no-canonical', severity: 'medium', category: 'Technical', issue: 'Missing canonical tag', issueGe: 'Missing canonical tag', location: '<head>', fix: 'Add <link rel="canonical" href="...">', fixGe: 'Add <link rel="canonical" href="...">', details: `${SEVERITY_PHRASES.medium} Canonical tag tells Google which is the main version of the page. This prevents duplicate content issues.` });
  else if (technical.canonical.count > 1) issues.push({ id: 'multi-canonical', severity: 'high', category: 'Technical', issue: `Multiple canonicals found (${technical.canonical.count})`, issueGe: `Multiple canonicals found (${technical.canonical.count})`, location: '<head>', fix: 'Keep only one canonical tag', fixGe: 'Keep only one canonical tag', details: `${SEVERITY_PHRASES.high} Multiple canonical tags confuse Google. There should be only one canonical per page.` });
  else if (technical.canonical.isCrossDomain) issues.push({ id: 'cross-domain-canonical', severity: 'high', category: 'Technical', issue: 'Cross-domain canonical detected', issueGe: 'Cross-domain canonical detected', location: `<link rel="canonical" href="${technical.canonical.href}">`, fix: 'Verify this is intentional', fixGe: 'Verify this is intentional', details: `${SEVERITY_PHRASES.high} Canonical points to another domain: ${technical.canonical.href}. Google will usually index the other URL instead of this one.` });

  // Viewport
  if (!technical.viewport.content) issues.push({ id: 'no-viewport', severity: 'critical', category: 'Mobile', issue: 'Missing viewport meta tag', issueGe: 'Missing viewport meta tag', location: '<head>', fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">', fixGe: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">', details: `${SEVERITY_PHRASES.critical} Viewport is required for mobile devices. Without it, the page will display incorrectly on mobile and Google's Mobile-First indexing will be affected.` });
  else if (!technical.viewport.isMobileOptimized) issues.push({ id: 'viewport-not-mobile', severity: 'high', category: 'Mobile', issue: 'Viewport not mobile-optimized', issueGe: 'Viewport not mobile-optimized', location: `<meta name="viewport" content="${technical.viewport.content}">`, fix: 'Use width=device-width, initial-scale=1', fixGe: 'Use width=device-width, initial-scale=1', details: `${SEVERITY_PHRASES.high} Current viewport: "${technical.viewport.content}". Must contain width=device-width.` });

  // Language & Charset
  if (!technical.language) issues.push({ id: 'no-lang', severity: 'medium', category: 'Accessibility', issue: 'Missing lang attribute on <html>', issueGe: 'Missing lang attribute on <html>', location: '<html>', fix: 'Add lang="en" or appropriate language code', fixGe: 'Add lang="en" or appropriate language code', details: `${SEVERITY_PHRASES.medium} lang attribute helps browsers and screen readers determine language. Also important for international SEO.` });
  if (!technical.charset) issues.push({ id: 'no-charset', severity: 'medium', category: 'Technical', issue: 'Missing charset declaration', issueGe: 'Missing charset declaration', location: '<head>', fix: 'Add <meta charset="UTF-8">', fixGe: 'Add <meta charset="UTF-8">', details: `${SEVERITY_PHRASES.medium} Charset defines character encoding. UTF-8 is required for international characters.` });

  // Content language vs declared lang: only when detection is confident and clearly different.
  const languageGuess: LanguageGuess = content.languageGuess;
  if (technical.language && contradictsDeclared(technical.language, languageGuess)) {
    const detected = languageGuess.lang as string;
    issues.push({
      id: 'lang-content-mismatch',
      severity: 'high',
      category: 'International',
      issue: `Content language mismatch: declared "${technical.language}" but content looks ${langName(detected)}`,
      issueGe: `Content language mismatch: declared "${technical.language}" but content looks ${langName(detected)}`,
      location: `<html lang="${technical.language}">`,
      fix: `Change lang="${technical.language}" to lang="${detected}" (or translate the content)`,
      fixGe: `Change lang="${technical.language}" to lang="${detected}" (or translate the content)`,
      details: `${SEVERITY_PHRASES.high} The page text reads as ${langName(detected)}, but the HTML lang attribute says "${technical.language}". Screen readers then use the wrong pronunciation and search engines get a wrong language signal.`
    });
  }

  // Title written in a different script from the content (e.g. Latin title on a Cyrillic page).
  if (content.titleContentLangMismatch) {
    issues.push({
      id: 'title-content-lang-mismatch',
      severity: 'medium',
      category: 'Content',
      issue: 'Title is written in a different script than the page content',
      issueGe: 'Title is written in a different script than the page content',
      location: `<title>${technical.title.value}</title>`,
      fix: 'Write the title in the language of the page',
      fixGe: 'Write the title in the language of the page',
      details: `${SEVERITY_PHRASES.medium} The visible title "${(content.headings.h1[0] || technical.title.value).substring(0, 80)}" uses a different writing system than the body text. Searchers in the page's language may not recognise it as relevant.`
    });
  }

  // robots.txt
  if (technical.robotsTxt?.blocksPage) {
    issues.push({
      id: 'robots-blocks-page',
      severity: 'critical',
      category: 'Technical',
      issue: technical.robotsTxt.blocksAll ? 'robots.txt blocks Googlebot from the whole site' : 'robots.txt blocks Googlebot from this page',
      issueGe: technical.robotsTxt.blocksAll ? 'robots.txt blocks Googlebot from the whole site' : 'robots.txt blocks Googlebot from this page',
      location: '/robots.txt',
      fix: 'Remove or narrow the Disallow rule that matches this URL',
      fixGe: 'Remove or narrow the Disallow rule that matches this URL',
      details: `${SEVERITY_PHRASES.critical} Google cannot crawl a disallowed URL, so it cannot read the content. The URL may still show up in results without a description.`
    });
  }

  // Robots
  if (technical.robots.hasNoindex) issues.push({ id: 'noindex', severity: 'critical', category: 'Technical', issue: 'Page blocked from indexing (noindex)', issueGe: 'Page blocked from indexing (noindex)', location: technical.robots.meta && /noindex|none/.test(technical.robots.meta) ? `<meta name="robots" content="${technical.robots.meta}">` : technical.robots.xRobotsTag ? `X-Robots-Tag: ${technical.robots.xRobotsTag}` : '<meta name="googlebot">', fix: 'Remove noindex if page should be indexed', fixGe: 'Remove noindex if page should be indexed', details: `${SEVERITY_PHRASES.critical} noindex meta tag blocks page indexing in Google. Page will not appear in search results!` });

  // llms.txt - NOTE: This check is now done in the API route after actual fetch
  // The issue is added there to avoid false positives when llms.txt exists but wasn't fetched yet

  // Headings
  if (content.headings.h1.length === 0) issues.push({ id: 'no-h1', severity: 'high', category: 'Content', issue: 'No H1 heading found', issueGe: 'No H1 heading found', location: '<body>', fix: 'Add one H1 heading describing page content', fixGe: 'Add one H1 heading describing page content', details: `${SEVERITY_PHRASES.high} H1 is the main heading of the page. Every page should have exactly one H1 that describes the page content.` });
  else if (content.headings.h1.length > 1) issues.push({ id: 'multi-h1', severity: 'low', category: 'Content', issue: `Multiple H1 headings (${content.headings.h1.length})`, issueGe: `Multiple H1 headings (${content.headings.h1.length})`, location: content.headings.h1.slice(0, 2).map((h: string) => `<h1>${h.substring(0, 50)}</h1>`).join(' '), fix: 'Use only one H1, use H2-H6 for subheadings', fixGe: 'Use only one H1, use H2-H6 for subheadings', details: `${SEVERITY_PHRASES.low} Found H1s: ${content.headings.h1.slice(0, 3).map((h: string) => `"${h.substring(0, 40)}"`).join(', ')}. One H1 is recommended.` });
  if (accessibility.skippedHeadings.length > 0) issues.push({ id: 'skipped-headings', severity: 'medium', category: 'Accessibility', issue: `Heading levels skipped: ${accessibility.skippedHeadings.join(', ')}`, issueGe: `Heading levels skipped: ${accessibility.skippedHeadings.join(', ')}`, location: '<h1>-<h6>', fix: 'Use sequential heading levels (H1→H2→H3)', fixGe: 'Use sequential heading levels (H1→H2→H3)', details: `${SEVERITY_PHRASES.medium} Skipped levels: ${accessibility.skippedHeadings.join(', ')}. Headings should be sequential (H1→H2→H3) for screen readers.` });

  // Content & Readability
  if (content.wordCount < 300 && !platform.isCSR) issues.push({ id: 'thin-content', severity: 'medium', category: 'Content', issue: `Thin content (${content.wordCount} words)`, issueGe: `Thin content (${content.wordCount} words)`, location: '<body>', fix: 'Add more valuable content (300+ words recommended)', fixGe: 'Add more valuable content (300+ words recommended)', details: `${SEVERITY_PHRASES.medium} Page has only ${content.wordCount} words. Pages with little text often rank poorly unless the topic really needs few words (contact pages, tools).` });
  if (content.readability.fleschScore > 0 && content.readability.fleschScore < 30) issues.push({ id: 'hard-to-read', severity: 'low', category: 'Content', issue: `Hard to read (Flesch: ${content.readability.fleschScore})`, issueGe: `Hard to read (Flesch: ${content.readability.fleschScore})`, location: '<body>', fix: 'Use shorter sentences and simpler words', fixGe: 'Use shorter sentences and simpler words', details: `${SEVERITY_PHRASES.low} Flesch score: ${content.readability.fleschScore}/100 (${content.readability.fleschGrade}). Average sentence length: ${content.readability.avgSentenceLength} words. Simplify the text.` });
  // AI phrase density is shown in its own section as information, not as an issue:
  // the phrases are ordinary English and say nothing reliable about who wrote the text.

  // Hreflang
  if (international.hreflangs.length > 0) {
    if (!international.hasXDefault) issues.push({ id: 'no-x-default', severity: 'low', category: 'International', issue: 'Missing hreflang x-default', issueGe: 'Missing hreflang x-default', location: '<head>', fix: 'Add <link rel="alternate" hreflang="x-default" href="...">', fixGe: 'Add <link rel="alternate" hreflang="x-default" href="...">', details: `${SEVERITY_PHRASES.low} x-default indicates the default page for users whose language is not in the list.` });
    if (!international.hasSelfReference) issues.push({ id: 'no-self-hreflang', severity: 'high', category: 'International', issue: 'Missing self-referencing hreflang', issueGe: 'Missing self-referencing hreflang', location: '<head>', fix: 'Add hreflang pointing to current page', fixGe: 'Add hreflang pointing to current page', details: `${SEVERITY_PHRASES.high} All hreflang sets must include a self-referencing link to the current page.` });
    if (!international.canonicalInHreflang) issues.push({ id: 'canonical-not-in-hreflang', severity: 'high', category: 'International', issue: 'Canonical URL missing from hreflang set', issueGe: 'Canonical URL missing from hreflang set', location: '<head>', fix: 'Add canonical URL to hreflang set', fixGe: 'Add canonical URL to hreflang set', details: `${SEVERITY_PHRASES.high} Canonical URL must be in the hreflang set.` });
    if (!international.langMatchesHreflang) issues.push({ id: 'lang-mismatch', severity: 'medium', category: 'International', issue: 'HTML lang not matching hreflang', issueGe: 'HTML lang not matching hreflang', location: `<html lang="${technical.language}">`, fix: 'Ensure lang attribute matches a hreflang', fixGe: 'Ensure lang attribute matches a hreflang', details: `${SEVERITY_PHRASES.medium} HTML lang="${technical.language}" doesn't match any hreflang value.` });

    // Content contradicts the page's own hreflang. Skipped when lang-content-mismatch already says the same.
    const alreadyReported = issues.some((x) => x.id === 'lang-content-mismatch') && sameBase(technical.language, international.selfHreflangLang);
    if (!international.contentMatchesHreflang && international.selfHreflangLang && !alreadyReported) {
      const detected = languageGuess.lang as string;
      issues.push({
        id: 'content-hreflang-mismatch',
        severity: 'high',
        category: 'International',
        issue: `hreflang="${international.selfHreflangLang}" but the content looks ${langName(detected)}`,
        issueGe: `hreflang="${international.selfHreflangLang}" but the content looks ${langName(detected)}`,
        location: `<link rel="alternate" hreflang="${international.selfHreflangLang}">`,
        fix: `Change hreflang to "${detected}" or translate the content to ${langName(international.selfHreflangLang)}`,
        fixGe: `Change hreflang to "${detected}" or translate the content to ${langName(international.selfHreflangLang)}`,
        details: `${SEVERITY_PHRASES.high} The hreflang set tells Google this URL is the ${langName(international.selfHreflangLang)} version, but its text reads as ${langName(detected)}. Users searching in ${langName(international.selfHreflangLang)} would land on the wrong language.`
      });
    }

    // Duplicate hreflang languages
    if (international.duplicateHreflangs && international.duplicateHreflangs.length > 0) {
      issues.push({ id: 'duplicate-hreflangs', severity: 'high', category: 'International', issue: `Conflicting hreflang: ${international.duplicateHreflangs.join(', ')}`, issueGe: `Conflicting hreflang: ${international.duplicateHreflangs.join(', ')}`, location: '<head>', fix: 'Give each hreflang code exactly one URL', fixGe: 'Give each hreflang code exactly one URL', details: `${SEVERITY_PHRASES.high} The same hreflang code points to different URLs, so Google cannot tell which one to show. (Using both "de" and "de-AT" is fine; that is not flagged.)` });
    }

    // Hreflangs pointing to non-canonical URLs
    if (international.nonCanonicalHreflangs && international.nonCanonicalHreflangs.length > 0) {
      issues.push({ id: 'hreflang-non-canonical', severity: 'low', category: 'International', issue: `Hreflang URLs may not be canonical`, issueGe: `Hreflang URLs may not be canonical`, location: '<head>', fix: 'Hreflang URLs should be clean canonical URLs without query params or fragments', fixGe: 'Hreflang URLs should be clean canonical URLs without query params or fragments', details: `${SEVERITY_PHRASES.low} Issues: ${international.nonCanonicalHreflangs.slice(0, 5).join('; ')}` });
    }

    international.issues.forEach((issue: string, i: number) => issues.push({ id: `hreflang-${i}`, severity: 'medium', category: 'International', issue, issueGe: issue, location: '<head>', fix: 'Fix hreflang configuration', fixGe: 'Fix hreflang configuration', details: `${SEVERITY_PHRASES.medium} ${issue}` }));
  }

  // Images - Show full HTML tags
  if (images.withoutAlt > 0) {
    const imgExamples = images.withoutAltList?.slice(0, 5)
      .map((img: any) => img.snippet || `<img src="${img.src?.substring(0, 50)}${img.src?.length > 50 ? '...' : ''}">`)
      .join(' ') || '<img>';
    issues.push({ id: 'img-no-alt', severity: images.withoutAlt > 5 ? 'high' : 'medium', category: 'Accessibility', issue: `${images.withoutAlt} image(s) missing alt text`, issueGe: `${images.withoutAlt} image(s) missing alt text`, location: imgExamples, fix: 'Add descriptive alt text to all images', fixGe: 'Add descriptive alt text to all images', details: `${images.withoutAlt > 5 ? SEVERITY_PHRASES.high : SEVERITY_PHRASES.medium} ${images.withoutAlt} images missing alt attribute. Alt text is required for accessibility and image SEO.` });
  }
  if (images.withoutDimensions > 0) {
    const imgExamples = images.withoutDimensionsList?.slice(0, 4)
      .map((img: any) => img.snippet || `<img src="${img.src?.substring(0, 40)}..." alt="${img.alt?.substring(0, 20) || ''}">`)
      .join(' ') || '<img>';
    issues.push({ id: 'img-no-dim', severity: 'medium', category: 'Performance', issue: `${images.withoutDimensions} image(s) without dimensions`, issueGe: `${images.withoutDimensions} image(s) without dimensions`, location: imgExamples, fix: 'Add width and height attributes', fixGe: 'Add width and height attributes', details: `${SEVERITY_PHRASES.medium} Specifying image dimensions prevents CLS (Cumulative Layout Shift) and improves Core Web Vitals.` });
  }
  if (images.brokenCount > 0) {
    const brokenExamples = images.brokenList?.slice(0, 3).map((img: any) => `<img src="${img.src}" alt="${img.alt || ''}">`).join(' ') || '<img src="">';
    issues.push({ id: 'broken-images', severity: 'high', category: 'Images', issue: `${images.brokenCount} broken/invalid image(s) found`, issueGe: `${images.brokenCount} broken/invalid image(s) found`, location: brokenExamples, fix: 'Fix or remove broken image sources', fixGe: 'Fix or remove broken image sources', details: `${SEVERITY_PHRASES.high} Broken images: ${images.brokenList?.slice(0, 5).map((img: any) => `"${img.alt || 'no alt'}" (src: ${img.src})`).join('; ')}. Empty or invalid src damages UX.` });
  }
  if (images.lazyAboveFold > 0) issues.push({ id: 'lazy-above-fold', severity: 'medium', category: 'Performance', issue: `${images.lazyAboveFold} above-fold image(s) with lazy loading`, issueGe: `${images.lazyAboveFold} above-fold image(s) with lazy loading`, location: '<img loading="lazy">', fix: 'Remove lazy loading from above-fold images', fixGe: 'Remove lazy loading from above-fold images', details: `${SEVERITY_PHRASES.medium} First 1-3 images (above-fold) should not be lazy-loaded as this slows LCP (Largest Contentful Paint).` });

  // Links - Show full HTML tags with href, anchor text, and specific issues
  if (links.broken > 0) {
    const linkExamples = links.brokenList?.slice(0, 3).map((l: any) => l.htmlTag || `<a href="${l.href}">${l.text}</a>`).join('\n') || '<a href="">';
    const brokenDetails = links.brokenList?.slice(0, 5).map((l: any) => `• ${l.htmlTag || `<a href="${l.href}">${l.text}</a>`}\n  Issue: ${l.reason || 'Invalid href'}`).join('\n') || 'Empty href attributes found';
    issues.push({ id: 'broken-links', severity: 'high', category: 'Links', issue: `${links.broken} empty/invalid link(s) found`, issueGe: `${links.broken} empty/invalid link(s) found`, location: linkExamples, fix: 'Add valid href URLs or remove links. For navigation elements, use <button> instead of <a> with empty href.', fixGe: 'Add valid href URLs or remove links. For navigation elements, use <button> instead of <a> with empty href.', details: `${SEVERITY_PHRASES.high} Problematic links found:\n${brokenDetails}\n\nRecommendations:\n• Empty href="" - Add a valid URL or use <button> for actions\n• javascript:void(0) - Use <button> with event handlers instead\n• about:blank - Remove or replace with valid URL` });
  }
  if (links.genericAnchors > 0) {
    const genericExamples = links.genericAnchorsList?.slice(0, 3).map((l: any) => `<a href="${l.href?.substring(0, 40)}">${l.text}</a>`).join(' ') || '<a>click here</a>';
    issues.push({ id: 'generic-anchors', severity: 'medium', category: 'Links', issue: `${links.genericAnchors} link(s) with generic anchor text`, issueGe: `${links.genericAnchors} link(s) with generic anchor text`, location: genericExamples, fix: 'Use descriptive anchor text', fixGe: 'Use descriptive anchor text', details: `${SEVERITY_PHRASES.medium} Generic anchors like "click here", "more" don't give Google context about the linked page.` });
  }
  // target="_blank" without rel="noopener" is not flagged: browsers imply noopener since 2021.

  // Schema
  if (schema.count === 0) issues.push({ id: 'no-schema', severity: 'medium', category: 'SEO', issue: 'No structured data (Schema.org) found', issueGe: 'No structured data (Schema.org) found', location: '<script type="application/ld+json">', fix: 'Add Schema.org markup (Organization, WebPage, etc.)', fixGe: 'Add Schema.org markup (Organization, WebPage, etc.)', details: `${SEVERITY_PHRASES.medium} Schema.org markup helps Google understand page content and can enable Rich Snippets in search.` });
  if (schema.invalid > 0) issues.push({ id: 'invalid-schema', severity: 'high', category: 'Schema', issue: `${schema.invalid} schema block(s) with invalid JSON`, issueGe: `${schema.invalid} schema block(s) with invalid JSON`, location: '<script type="application/ld+json">', fix: 'Fix JSON syntax errors', fixGe: 'Fix JSON syntax errors', details: `${SEVERITY_PHRASES.high} Invalid JSON syntax. Google cannot read schema data. Validate with JSON validator.` });
  if (schema.missingContext > 0) issues.push({ id: 'schema-no-context', severity: 'medium', category: 'Schema', issue: `${schema.missingContext} schema block(s) missing @context`, issueGe: `${schema.missingContext} schema block(s) missing @context`, location: '<script type="application/ld+json">', fix: 'Add "@context": "https://schema.org"', fixGe: 'Add "@context": "https://schema.org"', details: `${SEVERITY_PHRASES.medium} @context is required for Schema.org to work properly.` });
  schema.details.forEach((s: SchemaItem) => { if (s.issues.length > 0 && s.type !== 'Invalid JSON') issues.push({ id: `schema-${s.index}`, severity: 'medium', category: 'Schema', issue: `${s.type}: ${s.issues.join(', ')}`, issueGe: `${s.type}: ${s.issues.join(', ')}`, location: `Schema #${s.index}`, fix: 'Add required fields', fixGe: 'Add required fields', details: `${SEVERITY_PHRASES.medium} ${s.type} schema is missing: ${s.issues.join(', ')}` }); });

  // Social
  if (!social.isComplete) { const missing = [!social.og.title && 'og:title', !social.og.description && 'og:description', !social.og.image && 'og:image', !social.og.url && 'og:url'].filter(Boolean); issues.push({ id: 'incomplete-og', severity: 'medium', category: 'Social', issue: `Missing Open Graph tags: ${missing.join(', ')}`, issueGe: `Missing Open Graph tags: ${missing.join(', ')}`, location: '<meta property="og:*">', fix: 'Add all required OG tags', fixGe: 'Add all required OG tags', details: `${SEVERITY_PHRASES.medium} Missing: ${missing.join(', ')}. Open Graph tags control how the page appears when shared on Facebook and other social networks.` }); }
  if (!social.twitter.card) issues.push({ id: 'no-twitter-card', severity: 'low', category: 'Social', issue: 'Missing Twitter Card meta tags', issueGe: 'Missing Twitter Card meta tags', location: '<meta name="twitter:card">', fix: 'Add Twitter Card tags', fixGe: 'Add Twitter Card tags', details: `${SEVERITY_PHRASES.low} Twitter Card tags control how the page appears when shared on Twitter/X.` });

  // Accessibility & ARIA
  if (accessibility.buttonsWithoutLabel > 0) issues.push({ id: 'btn-no-label', severity: 'medium', category: 'Accessibility', issue: `${accessibility.buttonsWithoutLabel} button(s) without accessible label`, issueGe: `${accessibility.buttonsWithoutLabel} button(s) without accessible label`, location: '<button></button>', fix: 'Add text content or aria-label', fixGe: 'Add text content or aria-label', details: `${SEVERITY_PHRASES.medium} Buttons need accessible text for screen readers.` });
  if (accessibility.inputsWithoutLabel > 0) issues.push({ id: 'input-no-label', severity: 'medium', category: 'Accessibility', issue: `${accessibility.inputsWithoutLabel} input(s) without label`, issueGe: `${accessibility.inputsWithoutLabel} input(s) without label`, location: '<input>', fix: 'Add <label> element or aria-label', fixGe: 'Add <label> element or aria-label', details: `${SEVERITY_PHRASES.medium} Form fields need <label> for accessibility.` });
  if (accessibility.linksWithoutText > 0) issues.push({ id: 'link-no-text', severity: 'medium', category: 'Accessibility', issue: `${accessibility.linksWithoutText} link(s) without text content`, issueGe: `${accessibility.linksWithoutText} link(s) without text content`, location: '<a href="..."></a>', fix: 'Add link text or aria-label', fixGe: 'Add link text or aria-label', details: `${SEVERITY_PHRASES.medium} Links need text content so screen readers can read them.` });
  if (accessibility.aria.missingLandmarks.length > 0) issues.push({ id: 'missing-landmarks', severity: 'low', category: 'Accessibility', issue: `Missing ARIA landmarks: ${accessibility.aria.missingLandmarks.join(', ')}`, issueGe: `Missing ARIA landmarks: ${accessibility.aria.missingLandmarks.join(', ')}`, location: '<main>, <nav>', fix: 'Add semantic landmark elements', fixGe: 'Add semantic landmark elements', details: `${SEVERITY_PHRASES.low} Missing: ${accessibility.aria.missingLandmarks.join(', ')}. ARIA landmarks (<main>, <nav>, <header>) help screen readers with navigation.` });

  // DOM
  if (dom.maxDepth > 32) issues.push({ id: 'deep-dom', severity: 'medium', category: 'Performance', issue: `DOM nesting too deep (${dom.maxDepth} levels)`, issueGe: `DOM nesting too deep (${dom.maxDepth} levels)`, location: 'DOM Structure', fix: 'Flatten nested HTML structure', fixGe: 'Flatten nested HTML structure', details: `${SEVERITY_PHRASES.medium} Deep DOM structure slows rendering. Recommended max: 32 levels.` });
  if (dom.totalElements > 1500) issues.push({ id: 'large-dom', severity: 'medium', category: 'Performance', issue: `Large DOM size (${dom.totalElements} elements)`, issueGe: `Large DOM size (${dom.totalElements} elements)`, location: 'DOM Structure', fix: 'Reduce DOM elements, use virtualization', fixGe: 'Reduce DOM elements, use virtualization', details: `${SEVERITY_PHRASES.medium} Large DOM slows JavaScript execution and rendering. Recommended: <1500 elements.` });
  if (dom.duplicateIds.length > 0) issues.push({ id: 'duplicate-ids', severity: 'low', category: 'Accessibility', issue: `Duplicate element IDs found: ${dom.duplicateIds.slice(0, 3).join(', ')}`, issueGe: `Duplicate element IDs found: ${dom.duplicateIds.slice(0, 3).join(', ')}`, location: dom.duplicateIds.slice(0, 2).map((dupId: string) => `id="${dupId}"`).join(', '), fix: 'Make all IDs unique', fixGe: 'Make all IDs unique', details: `${SEVERITY_PHRASES.low} Duplicate IDs: ${dom.duplicateIds.slice(0, 5).join(', ')}. IDs must be unique in HTML.` });
  if (dom.deprecatedElements.length > 0) issues.push({ id: 'deprecated', severity: 'low', category: 'Technical', issue: `Deprecated HTML elements found: ${dom.deprecatedElements.join(', ')}`, issueGe: `Deprecated HTML elements found: ${dom.deprecatedElements.join(', ')}`, location: dom.deprecatedElements.slice(0, 3).map((el: string) => `<${el}>`).join(', '), fix: 'Replace with modern semantic tags', fixGe: 'Replace with modern semantic tags', details: `${SEVERITY_PHRASES.low} Found deprecated elements: ${dom.deprecatedElements.join(', ')}. Use CSS and modern HTML instead.` });

  // Performance
  if (performance.renderBlockingScripts > 3) issues.push({ id: 'render-blocking', severity: 'medium', category: 'Performance', issue: `${performance.renderBlockingScripts} render-blocking scripts in <head>`, issueGe: `${performance.renderBlockingScripts} render-blocking scripts in <head>`, location: '<head><script src="..."></script>', fix: 'Add async or defer attribute to scripts', fixGe: 'Add async or defer attribute to scripts', details: `${SEVERITY_PHRASES.medium} Render-blocking scripts slow page load. Use async/defer or move to before </body>.` });
  if (performance.preloadsWithoutAs > 0) issues.push({ id: 'preload-no-as', severity: 'medium', category: 'Performance', issue: `${performance.preloadsWithoutAs} preload link(s) missing "as" attribute`, issueGe: `${performance.preloadsWithoutAs} preload link(s) missing "as" attribute`, location: '<link rel="preload" href="...">', fix: 'Add as="script|style|font|image"', fixGe: 'Add as="script|style|font|image"', details: `${SEVERITY_PHRASES.medium} preload needs "as" attribute for correct prioritization.` });

  // Security
  if (security.mixedContentCount > 0) issues.push({ id: 'mixed-content', severity: 'high', category: 'Security', issue: `${security.mixedContentCount} HTTP resource(s) on HTTPS page`, issueGe: `${security.mixedContentCount} HTTP resource(s) on HTTPS page`, location: security.mixedContentUrls.slice(0, 2).map((url: string) => `src="${url}"`).join(', '), fix: 'Change all resources to HTTPS', fixGe: 'Change all resources to HTTPS', details: `${SEVERITY_PHRASES.high} Browsers block or upgrade insecure resources on HTTPS pages, which can break scripts, styles or images. Problematic URLs: ${security.mixedContentUrls.slice(0, 3).join(', ')}` });

  // Platform
  if (platform.isCSR) issues.push({ id: 'csr', severity: 'high', category: 'Technical', issue: 'Page content is rendered by JavaScript (almost no text in the HTML)', issueGe: 'Page content is rendered by JavaScript (almost no text in the HTML)', location: '<body>', fix: 'Consider Server-Side Rendering (SSR) for SEO', fixGe: 'Consider Server-Side Rendering (SSR) for SEO', details: `${SEVERITY_PHRASES.high} CSR pages are harder for Google to index. Use SSR or SSG with Next.js/Nuxt.js.` });

  // Favicon
  if (!technical.favicon) issues.push({ id: 'no-favicon', severity: 'low', category: 'Technical', issue: 'No favicon found', issueGe: 'No favicon found', location: '<head>', fix: 'Add <link rel="icon" href="/favicon.ico">', fixGe: 'Add <link rel="icon" href="/favicon.ico">', details: `${SEVERITY_PHRASES.low} Favicon appears in browser tab and bookmarks. Essential for professional image.` });

  // Mobile: each concrete problem is reported once below; no extra summary issue on top.
  if (mobile && mobile.smallTapTargets > 0) issues.push({ id: 'small-tap-targets', severity: 'medium', category: 'Mobile', issue: `${mobile.smallTapTargets} tap target(s) smaller than 24×24px`, issueGe: `${mobile.smallTapTargets} tap target(s) smaller than 24×24px`, location: mobile.tapTargetsList.map((t: { element: string; size: string }) => `<${t.element}> ${t.size}`).join(', ') || 'Links/Buttons', fix: 'Make links and buttons at least 24×24px (44×44px is better for touch)', fixGe: 'Make links and buttons at least 24×24px (44×44px is better for touch)', details: `${SEVERITY_PHRASES.medium} Based on inline sizes only. WCAG 2.2 (2.5.8) asks for at least 24×24 CSS pixels.` });

  if (mobile && mobile.horizontalScrollRisk) {
    const fixedWidthExamples = mobile.fixedWidthList && mobile.fixedWidthList.length > 0
      ? `\nProblematic elements:\n${mobile.fixedWidthList.map((item: { width: string; context: string; elementId?: string | null; snippet?: string }) => `• ${item.snippet || item.context} (${item.width})${item.elementId ? ` [id="${item.elementId}"]` : ' [id missing]'}`).join('\n')}`
      : '';
    issues.push({ id: 'horizontal-scroll', severity: 'high', category: 'Mobile', issue: 'Horizontal scrolling detected on mobile', issueGe: 'Horizontal scrolling detected on mobile', location: 'Fixed-width elements', fix: 'Use max-width: 100% and responsive units', fixGe: 'Use max-width: 100% and responsive units', details: `${SEVERITY_PHRASES.high} Fixed-width elements cause horizontal scrolling. Use % or vw units.${fixedWidthExamples}` });
  }

  if (mobile && mobile.hasUserScalable) issues.push({ id: 'no-zoom', severity: 'medium', category: 'Accessibility', issue: 'Zooming is disabled (user-scalable=no)', issueGe: 'Zooming is disabled (user-scalable=no)', location: '<meta name="viewport" content="...user-scalable=no...">', fix: 'Remove user-scalable=no from viewport', fixGe: 'Remove user-scalable=no from viewport', details: `${SEVERITY_PHRASES.medium} Disabling zoom hurts users with vision problems. WCAG requires zoom capability.` });

  // URL Structure Issues
  const { urlStructure } = data;
  if (urlStructure && urlStructure.issues && urlStructure.issues.length > 0) {
    // Check for URL length issues
    if (urlStructure.length > 100) {
      issues.push({ id: 'url-too-long', severity: 'high', category: 'SEO', issue: `URL too long (${urlStructure.length} characters)`, issueGe: `URL too long (${urlStructure.length} characters)`, location: urlStructure.url?.substring(0, 80) + '...', fix: 'Shorten URL to under 75 characters for best SEO', fixGe: 'Shorten URL to under 75 characters for best SEO', details: `${SEVERITY_PHRASES.high} Long URLs are harder to share, look less trustworthy, and may be truncated in search results. Google recommends short, descriptive URLs.` });
    } else if (urlStructure.length > 75) {
      issues.push({ id: 'url-suboptimal-length', severity: 'medium', category: 'SEO', issue: `URL length suboptimal (${urlStructure.length} characters)`, issueGe: `URL length suboptimal (${urlStructure.length} characters)`, location: urlStructure.url?.substring(0, 80), fix: 'Consider shortening URL to under 75 characters', fixGe: 'Consider shortening URL to under 75 characters', details: `${SEVERITY_PHRASES.medium} Shorter URLs are easier to read and share. Aim for concise, descriptive URLs.` });
    }
    if (urlStructure.hasUppercase) {
      issues.push({ id: 'url-uppercase', severity: 'low', category: 'SEO', issue: 'URL contains uppercase letters', issueGe: 'URL contains uppercase letters', location: urlStructure.url?.substring(0, 80), fix: 'Use lowercase letters only in URLs', fixGe: 'Use lowercase letters only in URLs', details: `${SEVERITY_PHRASES.low} URLs are case-sensitive, so /Page and /page are different URLs. Lowercase avoids mistyped links and duplicates. Changing existing URLs needs redirects, so only worth it for new pages.` });
    }
    if (urlStructure.hasUnderscores) {
      issues.push({ id: 'url-underscores', severity: 'low', category: 'SEO', issue: 'URL uses underscores instead of hyphens', issueGe: 'URL uses underscores instead of hyphens', location: urlStructure.url?.substring(0, 80), fix: 'Use hyphens (-) instead of underscores (_)', fixGe: 'Use hyphens (-) instead of underscores (_)', details: `${SEVERITY_PHRASES.low} Google treats hyphens as word separators but underscores as word joiners. Use hyphens for better SEO.` });
    }
    if (urlStructure.depth > 4) {
      issues.push({ id: 'url-deep', severity: 'medium', category: 'SEO', issue: `URL too deep (${urlStructure.depth} levels)`, issueGe: `URL too deep (${urlStructure.depth} levels)`, location: urlStructure.url?.substring(0, 80), fix: 'Flatten site structure to max 3-4 levels', fixGe: 'Flatten site structure to max 3-4 levels', details: `${SEVERITY_PHRASES.medium} Deep URLs (more than 4 levels) indicate poor site structure and receive less link equity.` });
    }
    if (urlStructure.isDynamic) {
      issues.push({ id: 'url-dynamic', severity: 'medium', category: 'SEO', issue: 'URL contains a session ID', issueGe: 'URL contains a session ID', location: urlStructure.url?.substring(0, 80), fix: 'Keep session IDs in cookies, not in URLs', fixGe: 'Keep session IDs in cookies, not in URLs', details: `${SEVERITY_PHRASES.medium} Session IDs give every visitor a different URL for the same page, which creates endless duplicates for crawlers.` });
    }
  }

  return issues;
}

// ============================================
// CORE WEB VITALS ESTIMATION
// ============================================

function analyzeCoreWebVitals(doc: Document, images: any, performance: any, dom: any): any {
  const lcpIssues: string[] = [];
  const clsIssues: string[] = [];
  const fidIssues: string[] = [];

  // LCP Risk Analysis
  let lcpRisk: 'low' | 'medium' | 'high' = 'low';
  const heroImage = doc.querySelector('img[src]:not([loading="lazy"])');
  const heroImageOptimized = heroImage ? (heroImage.hasAttribute('fetchpriority') || heroImage.hasAttribute('decoding')) : true;

  if (images.withoutDimensions > 5) { lcpRisk = 'high'; lcpIssues.push('Many images without dimensions'); }
  else if (images.withoutDimensions > 0) { lcpRisk = 'medium'; lcpIssues.push(`${images.withoutDimensions} images without dimensions`); }

  if (performance.renderBlockingScripts > 3) { lcpRisk = 'high'; lcpIssues.push('Multiple render-blocking scripts'); }
  if (performance.fontsWithoutDisplay > 0) { lcpIssues.push('Fonts without display:swap'); }
  if (!heroImageOptimized && heroImage) { lcpIssues.push('Hero image not optimized (no fetchpriority)'); }

  // CLS Risk Analysis
  let clsRisk: 'low' | 'medium' | 'high' = 'low';
  const dynamicContent = doc.querySelectorAll('[data-src], [data-lazy], [data-load], [data-component], [class*="lazy"], [class*="dynamic"]').length;

  if (images.withoutDimensions > 3) { clsRisk = 'medium'; clsIssues.push('Images without explicit dimensions cause layout shift'); }
  if (images.withoutDimensions > 10) { clsRisk = 'high'; }
  if (performance.webFonts > 3) { clsIssues.push('Multiple web fonts may cause FOIT/FOUT'); }
  if (dynamicContent > 10) { clsIssues.push('Dynamic content may cause layout shifts'); }

  // FID/INP Risk Analysis
  let fidRisk: 'low' | 'medium' | 'high' = 'low';
  const longTasks = dom.inlineScripts > 5 ? dom.inlineScripts : 0;
  const thirdPartyScripts = performance.totalScripts - dom.inlineScripts;

  if (performance.totalScripts > 15) { fidRisk = 'high'; fidIssues.push('Too many scripts blocking main thread'); }
  else if (performance.totalScripts > 8) { fidRisk = 'medium'; fidIssues.push('Multiple scripts may delay interactivity'); }
  if (longTasks > 3) { fidIssues.push('Large inline scripts may cause long tasks'); }
  if (thirdPartyScripts > 5) { fidIssues.push('Third-party scripts impacting performance'); }

  // Calculate score
  const riskScores = { low: 100, medium: 70, high: 40 };
  const score = Math.round((riskScores[lcpRisk] + riskScores[clsRisk] + riskScores[fidRisk]) / 3);

  return {
    lcpRisk, lcpIssues, largestImage: heroImage?.getAttribute('src') || undefined, heroImageOptimized,
    clsRisk, clsIssues, imagesWithoutDimensions: images.withoutDimensions, dynamicContent,
    fidRisk, fidIssues, longTasks, thirdPartyScripts,
    score
  };
}

// ============================================
// URL STRUCTURE ANALYSIS
// ============================================

function analyzeUrlStructure(sourceUrl: string): any {
  const issues: string[] = [];
  let parsed: URL;

  try {
    parsed = new URL(sourceUrl);
  } catch {
    return { url: sourceUrl, length: sourceUrl.length, isOptimal: false, hasQueryParams: false, queryParamCount: 0, isDynamic: false, hasUnderscores: false, hasUppercase: false, depth: 0, hasTrailingSlash: false, hasFileExtension: false, issues: ['Invalid URL format'] };
  }

  // Judge the URL people and search engines see: "über-uns", not "%C3%BCber-uns".
  let path = parsed.pathname;
  try {
    path = decodeURIComponent(parsed.pathname);
  } catch {
    /* malformed escape: keep raw */
  }
  const displayUrl = `${parsed.protocol}//${parsed.host}${path}${parsed.search}`;
  const length = displayUrl.length;
  const hasQueryParams = parsed.search.length > 0;
  const queryParamCount = Array.from(parsed.searchParams).length;
  // Session IDs in URLs create endless duplicates; ordinary parameters like ?page=2 are fine.
  const isDynamic = /[?&;](sid|sessionid|session_id|phpsessid|jsessionid|aspsessionid\w*|cfid|cftoken)=/i.test(sourceUrl);
  const hasUnderscores = path.includes('_');
  const hasUppercase = /\p{Lu}/u.test(path);
  const depth = path.split('/').filter(s => s).length;
  const hasTrailingSlash = path.endsWith('/') && path !== '/';
  const hasFileExtension = /\.(html|htm|php|asp|aspx|jsp)$/i.test(path);

  if (length > 100) issues.push('URL too long (>100 chars)');
  else if (length > 75) issues.push('URL length suboptimal (>75 chars)');
  if (hasQueryParams && queryParamCount > 3) issues.push('Too many query parameters');
  if (isDynamic) issues.push('URL contains a session ID');
  if (hasUnderscores) issues.push('Use hyphens instead of underscores');
  if (hasUppercase) issues.push('URL contains uppercase letters');
  if (depth > 4) issues.push('URL too deep (>4 levels)');
  if (hasFileExtension) issues.push('URL has file extension (consider clean URLs)');

  return {
    url: sourceUrl, length, isOptimal: length <= 75 && !hasQueryParams && !hasUnderscores && !hasUppercase && depth <= 4,
    hasQueryParams, queryParamCount, isDynamic, hasUnderscores, hasUppercase, depth, hasTrailingSlash, hasFileExtension, issues
  };
}

// ============================================
// CRAWL DATA ANALYSIS
// ============================================

function analyzeCrawl(doc: Document, technical: any, content: any): any {
  const indexabilityIssues: string[] = [];
  const canonicalIssues: string[] = [];

  // Indexability
  const metaRobots = doc.querySelector('meta[name="robots"]')?.getAttribute('content') || null;
  const xRobotsTag = technical.robots?.xRobotsTag || null;
  const hasNoindex = metaRobots?.toLowerCase().includes('noindex') || xRobotsTag?.toLowerCase().includes('noindex');
  const hasNofollow = metaRobots?.toLowerCase().includes('nofollow');

  if (hasNoindex) indexabilityIssues.push('Page has noindex directive');
  if (hasNofollow) indexabilityIssues.push('Page has nofollow directive');
  if (technical.robotsTxt?.blocksAll) indexabilityIssues.push('robots.txt blocks all crawlers');

  // Canonicalization
  const canonical = getCanonicalLinks(doc)[0]?.getAttribute('href')?.trim();
  const selfCanonical = canonical === technical.canonical?.href;
  if (!canonical) canonicalIssues.push('Missing canonical tag');
  if (technical.canonical?.count > 1) canonicalIssues.push('Multiple canonical tags');
  if (technical.canonical?.isCrossDomain) canonicalIssues.push('Cross-domain canonical');

  // Pagination
  const relPrev = doc.querySelector('link[rel="prev"]');
  const relNext = doc.querySelector('link[rel="next"]');
  const hasPagination = !!(relPrev || relNext || doc.querySelector('.pagination, .pager, nav[aria-label*="pagination"]'));
  let paginationMethod: string | undefined;
  if (relPrev || relNext) paginationMethod = 'rel-prev-next';
  else if (doc.querySelector('[class*="load-more"], [data-load-more]')) paginationMethod = 'load-more';
  else if (doc.querySelector('[class*="infinite"], [data-infinite]')) paginationMethod = 'infinite-scroll';
  else if (hasPagination) paginationMethod = 'numbered';

  // Thin content / Soft 404 risk
  const thinContent = content.wordCount < 300;
  const softFourOFourRisk = thinContent && (content.headings.h1.length === 0 || content.headings.h1[0]?.toLowerCase().includes('not found') || content.headings.h1[0]?.toLowerCase().includes('error'));

  // Score
  let score = 100;
  if (hasNoindex) score -= 40;
  if (canonicalIssues.length > 0) score -= 15;
  if (thinContent) score -= 10;
  if (softFourOFourRisk) score -= 20;

  return {
    isIndexable: !hasNoindex,
    indexabilityIssues,
    redirectChainLength: 0, // Will be set by API
    redirectChain: undefined,
    hasRedirectLoop: false,
    hasPagination,
    paginationMethod,
    hasRelPrev: !!relPrev,
    hasRelNext: !!relNext,
    canonicalIssues,
    selfCanonical,
    softFourOFourRisk,
    thinContent,
    metaRobots,
    xRobotsTag,
    score: Math.max(0, score)
  };
}

// ============================================
// CONTENT QUALITY ANALYSIS
// ============================================

function analyzeContentQuality(doc: Document, content: any): any {
  // Content Freshness
  const publishDateMeta = doc.querySelector('meta[property="article:published_time"], meta[name="pubdate"], time[datetime][pubdate]');
  const modifiedDateMeta = doc.querySelector('meta[property="article:modified_time"], meta[name="last-modified"]');
  const publishDate = publishDateMeta?.getAttribute('content') || publishDateMeta?.getAttribute('datetime');
  const modifiedDate = modifiedDateMeta?.getAttribute('content');

  let contentAge: number | undefined;
  if (publishDate) {
    try {
      contentAge = Math.floor((Date.now() - new Date(publishDate).getTime()) / (1000 * 60 * 60 * 24));
    } catch { /* ignore */ }
  }

  // Content Structure
  const lists = doc.querySelectorAll('ul, ol');
  const tables = doc.querySelectorAll('table');
  const hasTableOfContents = !!doc.querySelector('[class*="toc"], [class*="table-of-contents"], #toc, nav[class*="content"]');
  const hasStructuredContent = lists.length > 2 || tables.length > 0 || hasTableOfContents;

  // Above the fold
  const hasHeroSection = !!doc.querySelector('[class*="hero"], [class*="banner"], header img, .jumbotron');
  const firstParagraph = doc.querySelector('main p, article p, .content p');
  const aboveFoldContent = !!(firstParagraph && firstParagraph.textContent && firstParagraph.textContent.length > 100);

  // Unique word ratio
  const words = content.keywordDensity?.map((k: any) => k.word) || [];
  const uniqueWordRatio = words.length > 0 ? words.length / content.wordCount : 0;

  // Boilerplate ratio estimation
  const mainContent = doc.querySelector('main, article, [role="main"], .content')?.textContent?.length || 0;
  const totalText = doc.body?.textContent?.length || 1;
  const boilerplateRatio = 1 - (mainContent / totalText);

  // Score
  let score = 100;
  if (content.wordCount < 300) score -= 20;
  if (content.wordCount < 100) score -= 20;
  if (!publishDate) score -= 5;
  if (contentAge && contentAge > 365) score -= 10;
  if (!hasStructuredContent) score -= 10;
  if (boilerplateRatio > 0.7) score -= 15;
  if (content.duplicateParagraphs > 2) score -= 10;

  return {
    hasPublishDate: !!publishDate,
    publishDate,
    hasModifiedDate: !!modifiedDate,
    modifiedDate,
    contentAge,
    isThinContent: content.wordCount < 300,
    wordCount: content.wordCount,
    uniqueWordRatio,
    aboveFoldContent,
    hasHeroSection,
    duplicateParagraphRatio: content.paragraphCount > 0 ? content.duplicateParagraphs / content.paragraphCount : 0,
    boilerplateRatio,
    hasTableOfContents,
    hasStructuredContent,
    listCount: lists.length,
    tableCount: tables.length,
    score: Math.max(0, score)
  };
}

// ============================================
// E-E-A-T SIGNALS ANALYSIS
// ============================================

function analyzeEEAT(doc: Document, trustSignals: any, security: any, schema: any): any {
  const issues: string[] = [];

  // Experience - First person narrative detection
  const bodyText = doc.body?.textContent?.toLowerCase() || '';
  const hasFirstPersonNarrative = /\b(i |i'|my |we |we'|our |myself|ourselves)\b/.test(bodyText);
  const hasOriginalContent = bodyText.length > 1000 && !bodyText.includes('lorem ipsum');

  // Expertise - Author information
  const authorElement = doc.querySelector('[rel="author"], .author, [class*="author"], [itemprop="author"]');
  const authorName = authorElement?.textContent?.trim();
  const hasAuthorBio = !!doc.querySelector('.author-bio, [class*="author-bio"], [class*="about-author"]');
  const hasCredentials = !!doc.querySelector('[class*="credential"], [class*="qualification"], .md, .phd, .expert');
  const hasExpertSchema = schema.types.some((t: string) => t.toLowerCase().includes('person') || t.toLowerCase().includes('author'));

  // Authoritativeness - Citations and references
  const citations = doc.querySelectorAll('cite, blockquote[cite], [class*="citation"], [class*="source"]');
  const externalLinks = doc.querySelectorAll('a[href^="http"]:not([href*="' + (new URL(doc.URL || 'http://example.com').hostname) + '"])');
  const hasAwards = !!doc.querySelector('[class*="award"], [class*="badge"], [class*="recognition"]');

  // Trustworthiness
  const hasSecureConnection = security.isHttps;
  const hasPrivacyPolicy = trustSignals.hasPrivacyPage;
  const hasContactInfo = trustSignals.hasContactPage || trustSignals.hasPhone || trustSignals.hasEmail;
  const hasPhysicalAddress = trustSignals.hasAddress;
  const hasAboutPage = trustSignals.hasAboutPage;
  const hasReviews = trustSignals.hasReviews || !!doc.querySelector('[class*="review"], [class*="testimonial"]');

  // Issues
  if (!hasAuthorBio) issues.push('No author bio/information');
  if (citations.length === 0) issues.push('No citations or references');
  if (!hasContactInfo) issues.push('No contact information');
  if (!hasPrivacyPolicy) issues.push('No privacy policy');
  if (!hasAboutPage) issues.push('No about page');

  // Score
  let score = 50; // Base score
  if (hasAuthorBio) score += 10;
  if (authorName) score += 5;
  if (hasCredentials) score += 10;
  if (citations.length > 0) score += 10;
  if (hasSecureConnection) score += 5;
  if (hasPrivacyPolicy) score += 5;
  if (hasContactInfo) score += 5;
  if (hasPhysicalAddress) score += 5;
  if (hasAboutPage) score += 5;
  if (hasReviews) score += 5;
  if (hasOriginalContent) score += 5;

  return {
    hasOriginalContent,
    hasFirstPersonNarrative,
    hasAuthorBio,
    authorName,
    hasCredentials,
    hasExpertSchema,
    hasCitations: citations.length > 0,
    citationCount: citations.length,
    hasExternalReferences: externalLinks.length > 0,
    hasAwards,
    hasSecureConnection,
    hasPrivacyPolicy,
    hasContactInfo,
    hasPhysicalAddress,
    hasAboutPage,
    hasReviews,
    score: Math.min(100, score),
    issues
  };
}

// ============================================
// DEFAULT SERVER RESPONSE (set by API)
// ============================================

function getDefaultServerResponse(): any {
  return {
    isHttp2: false,
    isHttp3: false,
    hasCompression: false,
    hasCacheControl: false,
    hasETag: false,
    score: 50
  };
}

// ============================================
// COLLECT PASSED
// ============================================

function collectPassed(data: any): string[] {
  const passed: string[] = [];
  const { technical, international, content, links, images, schema, social, accessibility, dom, performance, security, trustSignals, mobile } = data;

  if (technical.title.isOptimal) passed.push('Title is optimal ✓');
  if (technical.metaDesc.isOptimal) passed.push('Meta description is optimal ✓');
  if (content.headings.h1.length === 1) passed.push('Single H1 ✓');
  if (content.wordCount >= 300) passed.push(`Content (${content.wordCount} words) ✓`);
  if (content.readability.fleschScore >= 60) passed.push(`Flesch: ${content.readability.fleschScore} ✓`);
  if (images.withoutAlt === 0 && images.total > 0) passed.push('All images have alt ✓');
  if (images.withoutDimensions === 0 && images.total > 0) passed.push('Images have dimensions ✓');
  if (links.broken === 0) passed.push('No broken links ✓');
  if (schema.count > 0 && schema.invalid === 0) passed.push(`Schema.org (${schema.types.join(', ')}) ✓`);
  if (social.isComplete) passed.push('Open Graph complete ✓');
  if (social.twitter.card) passed.push('Twitter Card ✓');
  if (accessibility.hasLangAttribute) passed.push(`lang: ${technical.language} ✓`);
  if (technical.canonical.href && technical.canonical.count === 1) passed.push('Canonical ✓');
  if (technical.viewport.isMobileOptimized) passed.push('Viewport ✓');
  if (technical.favicon) passed.push('Favicon ✓');
  if (technical.appleTouchIcon) passed.push('Apple Touch Icon ✓');
  if (technical.charset) passed.push('Charset ✓');
  if (technical.llmsTxt.found) passed.push('llms.txt ✓');
  if (international.hreflangs.length > 0 && international.hasXDefault && international.hasSelfReference) passed.push(`Hreflang (${international.hreflangs.length}) ✓`);
  if (security.isHttps) passed.push('HTTPS ✓');
  if (security.mixedContentCount === 0 && security.isHttps) passed.push('No mixed content ✓');
  if (performance.preconnects > 0) passed.push(`Preconnect (${performance.preconnects}) ✓`);
  if (performance.preloads > 0) passed.push(`Preload (${performance.preloads}) ✓`);
  if (accessibility.hasSkipLink) passed.push('Skip link ✓');
  if (accessibility.hasMainLandmark) passed.push('Main landmark ✓');
  if (accessibility.aria.ariaLabels > 0) passed.push(`ARIA labels (${accessibility.aria.ariaLabels}) ✓`);
  if (dom.duplicateIds.length === 0) passed.push('Unique IDs ✓');
  if (dom.deprecatedElements.length === 0) passed.push('No deprecated elements ✓');
  if (trustSignals.hasAboutPage) passed.push('About page ✓');
  if (trustSignals.hasContactPage) passed.push('Contact page ✓');
  if (trustSignals.hasPrivacyPage) passed.push('Privacy page ✓');
  if (trustSignals.hasAuthor) passed.push('Author ✓');
  if (trustSignals.socialLinksCount > 0) passed.push(`Social (${trustSignals.socialPlatforms.join(', ')}) ✓`);

  // Mobile
  if (mobile && mobile.score >= 80) passed.push(`Mobile friendliness (${mobile.score}/100) ✓`);
  if (mobile && mobile.hasViewport && mobile.hasWidthDeviceWidth) passed.push('Viewport configuration ✓');
  if (mobile && mobile.hasMediaQueries) passed.push(`Media queries (${mobile.mediaQueryCount}) ✓`);
  if (mobile && (mobile.hasFlexbox || mobile.hasGrid)) passed.push('Responsive layout (flexbox/grid) ✓');
  if (mobile && mobile.hasManifest) passed.push('Web App Manifest ✓');
  if (mobile && mobile.responsiveImagesCount > 0) passed.push(`Responsive images (${mobile.responsiveImagesCount}) ✓`);
  if (mobile && !mobile.hasUserScalable) passed.push('Zooming enabled ✓');

  return passed;
}

// ============================================
// CALCULATE SCORE
// ============================================

/** One score for the whole app: the route uses this too after adding its network checks. */
export function calculateScore(issues: AuditIssue[], passed: string[]): number {
  let score = 100;
  issues.forEach((i) => { switch (i.severity) { case 'critical': score -= 15; break; case 'high': score -= 8; break; case 'medium': score -= 4; break; case 'low': score -= 1; break; } });
  score += Math.min(10, passed.length * 0.5);
  return Math.max(0, Math.min(100, Math.round(score)));
}
