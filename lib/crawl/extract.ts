// lib/crawl/extract.ts
// Turns a fetched HTML page into the compact record the crawler works with.
import { createHash } from 'crypto';
import { JSDOM } from 'jsdom';
import type { CrawledPage, PageLink, PageResource, LinkPosition, ResourceKind, ContentBlock, PageDirectives, ContentPassage, SearchEngine, EngineDirectives } from './types';
import { htmlAlternates, headerAlternates, MAX_ALTERNATES } from './hreflang';
import { normaliseText, minhash, fnv1a, PASSAGE_WORDS } from './hash';
import { analyzeSchema } from '../audit/analyzers/schema';
import type { PageStructuredData } from './types';
import { pageSignals } from './signals';

const MAX_LINKS = 1500;
const MAX_RESOURCES = 400;
const MAX_BLOCKS = 60;

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME', 'BUTTON', 'SELECT', 'OPTION']);
const INLINE = new Set(['A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'CODE', 'DATA', 'DFN', 'EM', 'I', 'KBD', 'MARK', 'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'VAR', 'WBR', 'BR', 'LABEL', 'FONT', 'DEL', 'INS']);

/**
 * Splits main content into passages: text is grouped by its nearest block-level
 * element, so text in page-builder <div>s is kept as well as <p> and <li>.
 */
export function contentPassages(root: Element): { passages: ContentPassage[]; truncated: boolean } {
  const passages: ContentPassage[] = [];
  let words = 0;
  let truncated = false;
  // Listing pages repeat the excerpts of the pages they list.
  const listing = root.querySelectorAll('article').length > 1;
  const kindOf = (el: Element): ContentPassage['k'] => (el.closest('table, dl') ? 'spec' : el.closest('[class~="booking"], [class~="booking-conditions"], [class~="legal-notice"], [class~="terms-and-conditions"], [class~="cookie-notice"]') ? 'legal' : el.closest('[class~="hero"], [class~="cta"], [class~="call-to-action"], [class~="newsletter"], [class~="social-share"]') ? 'template' : el.closest(TEASER) || (listing && el.closest('article')) ? 'teaser' : undefined);
  const flush = (text: string, el: Element) => {
    const t = clean(text);
    if (!t || !/[\p{L}\p{N}]/u.test(t)) return;
    const all = t.split(' ');
    // Keep the part that fits the word budget, then stop.
    const room = PASSAGE_WORDS - words;
    const part = all.length > room ? all.slice(0, room).join(' ') : t;
    if (all.length > room) truncated = true;
    if (room <= 0 || !part) return;
    words += Math.min(all.length, room);
    const k = kindOf(el);
    passages.push(k ? { t: part, k } : { t: part });
  };
  const walk = (el: Element) => {
    let run = '';
    for (const node of Array.from(el.childNodes)) {
      if (truncated) return;
      if (node.nodeType === 3) { run += node.textContent ?? ''; continue; }
      if (node.nodeType !== 1) continue;
      const child = node as Element;
      if (SKIP.has(child.tagName)) continue;
      if (INLINE.has(child.tagName) && !child.querySelector('p, div, li, h1, h2, h3, h4, h5, h6, table, ul, ol, section, article')) { run += ` ${child.textContent ?? ''} `; continue; }
      flush(run, el);
      run = '';
      walk(child);
    }
    flush(run, el);
  };
  walk(root);
  return { passages, truncated };
}

/** Cards, excerpts, sliders and related-posts widgets. */
const TEASER = 'a, [class*="excerpt" i], [class*="teaser" i], [class*="card" i], [class*="related" i], [class*="carousel" i], [class*="slider" i], [class*="swiper" i], [class*="post-content-container" i], [class*="blog-shortcode" i], [class*="recent-posts" i], [class*="testimonial" i]';

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** Absolute http(s) URL without the #fragment, or null. */
export function resolveUrl(href: string | null | undefined, base: string): string | null {
  const h = (href ?? '').trim();
  if (!h || /^(javascript|mailto|tel|sms|data|blob|about):/i.test(h) || h.startsWith('#')) return null;
  try {
    const u = new URL(h, base);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

export function kindFromUrl(url: string): ResourceKind {
  const path = (() => { try { return new URL(url).pathname.toLowerCase(); } catch { return url.toLowerCase(); } })();
  if (/\.(jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?)$/.test(path)) return 'image';
  if (/\.pdf$/.test(path)) return 'pdf';
  if (/\.css$/.test(path)) return 'css';
  if (/\.m?js$/.test(path)) return 'js';
  if (/\.(mp4|webm|mov|mp3|wav|ogg|m4a)$/.test(path)) return 'media';
  if (/\.(zip|rar|7z|gz|docx?|xlsx?|pptx?|csv|txt|xml|json|epub)$/.test(path)) return 'other';
  return 'page';
}

function positionOf(el: Element): LinkPosition {
  for (let e: Element | null = el.parentElement; e; e = e.parentElement) {
    const tag = e.tagName.toLowerCase();
    const role = (e.getAttribute('role') || '').toLowerCase();
    if (tag === 'nav' || role === 'navigation') return 'nav';
    if (tag === 'footer' || role === 'contentinfo') return 'footer';
    if (tag === 'header' || role === 'banner') return 'header';
    if (tag === 'aside' || role === 'complementary') return 'aside';
    if (tag === 'main' || tag === 'article' || role === 'main') return 'content';
  }
  return 'content';
}

/** "Not found" and "no results" wording in the supported languages (title or H1 of a page that answered 200). */
const NOT_FOUND = /\b(?:404\b|page not found|not found|nothing (?:was )?found|no results(?: found)?|page (?:does not|doesn't) exist|seite nicht gefunden|nicht gefunden|keine ergebnisse|p[áa]gina no encontrada|no se encontr|p[áa]gina n[ãa]o encontrada|n[ãa]o encontrad|nenhum resultado)|страница не найдена|не найден|ничего не найдено|сторінк\S* не знайдено|не знайдено|нічого не знайдено|ვერ მოიძებნა|არ მოიძებნა/i;

export function notFoundWording(title: string | null, h1: string | null): string | null {
  for (const t of [title, h1]) {
    const m = (t ?? '').match(NOT_FOUND);
    if (m) return m[0];
  }
  return null;
}

function robotsFlags(values: string[]): { noindex: boolean; nofollow: boolean } {
  const v = values.join(',').toLowerCase();
  return { noindex: /\b(noindex|none)\b/.test(v), nofollow: /\b(nofollow|none)\b/.test(v) };
}

/** Robots tokens of each engine (meta name or X-Robots-Tag prefix); "robots" and unprefixed values apply to all. */
const ENGINE_TOKENS: Record<SearchEngine, string[]> = { google: ['googlebot'], bing: ['bingbot', 'msnbot'] };
// Directive names that contain a colon themselves, so they are no user-agent prefix.
const VALUE_WITH_COLON = /^(?:unavailable_after|max-snippet|max-image-preview|max-video-preview)\s*:/i;

/** X-Robots-Tag split into its parts: [user agent or null, value]. */
function headerParts(header: string | string[] | undefined): [string | null, string][] {
  const all = Array.isArray(header) ? header : header ? [header] : [];
  return all.flatMap((h) => h.split(/,(?=\s*[a-z][a-z0-9_-]*\s*:)/i)).map((p) => p.trim()).filter(Boolean).map((p): [string | null, string] => {
    const m = p.match(/^([a-z][a-z0-9_-]*)\s*:\s*(.*)$/i);
    return m && !VALUE_WITH_COLON.test(p) ? [m[1].toLowerCase(), m[2]] : [null, p];
  });
}

/** X-Robots-Tag values that apply to one engine: unprefixed, or prefixed with one of its tokens. */
function headerRobots(header: string | string[] | undefined, engine: SearchEngine = 'google'): string[] {
  return headerParts(header).filter(([ua]) => ua === null || ENGINE_TOKENS[engine].includes(ua)).map(([, v]) => v);
}

/** Robots directives per engine from meta tags and X-Robots-Tag. */
export function engineDirectives(meta: { name: string; content: string }[], header: string | string[] | undefined): Record<SearchEngine, EngineDirectives> {
  const out = {} as Record<SearchEngine, EngineDirectives>;
  for (const engine of Object.keys(ENGINE_TOKENS) as SearchEngine[]) {
    const names = ['robots', ...ENGINE_TOKENS[engine]];
    const m = meta.filter((t) => names.includes(t.name));
    const h = headerParts(header).filter(([ua]) => ua === null || ENGINE_TOKENS[engine].includes(ua));
    const flags = robotsFlags([...m.map((t) => t.content), ...h.map(([, v]) => v)]);
    out[engine] = { ...flags, sources: [...m.map((t) => `meta ${t.name}: ${t.content}`), ...h.map(([ua, v]) => `X-Robots-Tag${ua ? ` ${ua}:` : ':'} ${v}`)] };
  }
  return out;
}

/** The page's main content: <main>/<article> when present, else the body without navigation, header, footer and sidebars. */
function mainContent(doc: Document): Element | null {
  const body = doc.body;
  if (!body) return null;
  const root = (doc.querySelector('main, [role="main"]') || (doc.querySelectorAll('article').length === 1 ? doc.querySelector('article') : null) || body).cloneNode(true) as Element;
  root.querySelectorAll('script, style, noscript, template, svg, iframe, nav, header, footer, aside, form, [role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"], [aria-hidden="true"], [hidden]').forEach((e) => e.remove());
  return root;
}

export interface ExtractInput {
  url: string;
  finalUrl: string;
  status: number;
  html: string;
  headers: Record<string, string | string[] | undefined>;
  /** Whose directives decide noindex/nofollow: the crawl's user agent. Default Google. */
  engine?: SearchEngine;
}

export function extractPage(input: ExtractInput): Omit<CrawledPage, 'url' | 'finalUrl' | 'status' | 'redirects' | 'contentType' | 'bytes' | 'ms' | 'isHtml'> {
  const dom = new JSDOM(input.html.toWellFormed(), { url: input.finalUrl });
  const doc = dom.window.document;
  const base = doc.baseURI || input.finalUrl;

  // Robots meta for every engine; noindex/nofollow below are the crawl's engine (Google unless crawling as Bingbot).
  const engine = input.engine ?? 'google';
  const allMeta = Array.from(doc.querySelectorAll('meta[name]')).map((m) => ({ el: m, name: (m.getAttribute('name') || '').trim().toLowerCase(), content: clean(m.getAttribute('content')) }))
    .filter((m) => m.name === 'robots' || Object.values(ENGINE_TOKENS).flat().includes(m.name));
  const engines = engineDirectives(allMeta, input.headers['x-robots-tag']);
  const metaTags = allMeta.filter((m) => m.name === 'robots' || ENGINE_TOKENS[engine].includes(m.name)).map((m) => m.el);
  const headerValues = headerRobots(input.headers['x-robots-tag'], engine);
  const noindex = engines[engine].noindex;
  const nofollowPage = engines[engine].nofollow;

  const canonicalTags = Array.from(doc.querySelectorAll('link[rel~="canonical" i][href]'));
  let canonical = resolveUrl(canonicalTags[0]?.getAttribute('href'), base);
  const headerCanonicals = [...String(input.headers['link'] || '').matchAll(/<([^>]+)>\s*;[^,]*rel="?canonical"?/gi)].map((m) => resolveUrl(m[1], input.finalUrl)).filter((u): u is string => !!u);
  if (!canonical) canonical = headerCanonicals[0] ?? null;
  const refresh = doc.querySelector('meta[http-equiv="refresh" i]')?.getAttribute('content') ?? null;
  const refreshUrl = refresh === null ? null : (() => { const m = refresh.match(/url\s*=\s*['"]?([^'"]+)/i); return m ? resolveUrl(m[1], base) ?? '' : ''; })();
  const h1First = clean(doc.querySelector('h1')?.textContent);
  const titleText = doc.querySelector('head title, title') ? clean(doc.querySelector('head title, title')!.textContent) : null;
  const directives: PageDirectives = {
    metaRobots: metaTags.map((m) => `${(m.getAttribute('name') || '').toLowerCase()}: ${clean(m.getAttribute('content'))}`),
    headerRobots: headerValues.map(clean),
    headerRobotsAll: headerParts(input.headers['x-robots-tag']).map(([ua, v]) => clean(ua ? `${ua}: ${v}` : v)),
    engines,
    canonicals: [...new Set([...canonicalTags.map((l) => resolveUrl(l.getAttribute('href'), base)).filter((u): u is string => !!u), ...headerCanonicals])],
    canonicalInBody: canonicalTags.some((l) => !!l.closest('body')),
    metaRefresh: refreshUrl,
    notFoundText: notFoundWording(titleText, h1First),
  };

  const links: PageLink[] = [];
  for (const a of Array.from(doc.querySelectorAll('a[href], area[href]'))) {
    if (links.length >= MAX_LINKS) break;
    const url = resolveUrl(a.getAttribute('href'), base);
    if (!url) continue;
    const rel = clean(a.getAttribute('rel')).toLowerCase();
    const text = clean(a.textContent);
    const img = a.querySelector('img');
    const anchor = text || (img ? `[image] ${clean(img.getAttribute('alt'))}`.trim() : clean(a.getAttribute('aria-label') || a.getAttribute('title') || a.getAttribute('alt')));
    links.push({ url, anchor: anchor.slice(0, 120), rel, follow: !nofollowPage && !/\b(nofollow|ugc|sponsored)\b/.test(rel), position: positionOf(a) });
  }

  const resources: PageResource[] = [];
  const seenRes = new Set<string>();
  const addRes = (raw: string | null | undefined, kind: ResourceKind | null, label?: string) => {
    if (resources.length >= MAX_RESOURCES) return;
    const url = resolveUrl(raw, base);
    if (!url || seenRes.has(url)) return;
    seenRes.add(url);
    resources.push({ url, kind: kind ?? kindFromUrl(url), ...(label ? { label: label.slice(0, 100) } : {}) });
  };
  doc.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || '';
    const real = !src || src.startsWith('data:') ? (img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('data-orig-src') || (img.getAttribute('data-srcset') || '').trim().split(/\s+/)[0]) : src;
    addRes(real, 'image', clean(img.getAttribute('alt')));
  });
  doc.querySelectorAll('link[rel~="stylesheet" i][href]').forEach((l) => addRes(l.getAttribute('href'), 'css'));
  doc.querySelectorAll('script[src]').forEach((s) => addRes(s.getAttribute('src'), 'js'));
  doc.querySelectorAll('video[src], audio[src], source[src]').forEach((s) => addRes(s.getAttribute('src'), 'media'));
  for (const l of links) { const k = kindFromUrl(l.url); if (k !== 'page') addRes(l.url, k, l.anchor); }

  const main = mainContent(doc);
  const { passages, truncated: passagesTruncated } = main ? contentPassages(main) : { passages: [], truncated: false };
  const mainText = normaliseText(main?.textContent || '');
  const wordCount = mainText ? mainText.split(' ').length : 0;

  const blocks: ContentBlock[] = [];
  const seenBlock = new Set<string>();
  // Listing pages repeat the excerpts of the pages they list: those are teasers, not copied text.
  const listing = (main?.querySelectorAll('article').length ?? 0) > 1;
  main?.querySelectorAll('p, li, blockquote, dd').forEach((el) => {
    if (blocks.length >= MAX_BLOCKS) return;
    if (el.querySelector('p, li')) return; // only the innermost blocks
    if (el.closest(TEASER) || (listing && el.closest('article'))) return;
    const raw = clean(el.textContent);
    const norm = normaliseText(raw);
    if (norm.split(' ').length < 12) return;
    const h = fnv1a(norm).toString(16);
    if (seenBlock.has(h)) return;
    seenBlock.add(h);
    blocks.push({ h, text: raw.slice(0, 160) });
  });

  const hreflangs = [...htmlAlternates(doc, base), ...headerAlternates(input.headers.link, input.finalUrl)];
  const imgs = Array.from(doc.querySelectorAll('img'));
  const missingAlt = imgs.filter((i) => !i.hasAttribute('alt') && i.getAttribute('aria-hidden') !== 'true' && i.getAttribute('role') !== 'presentation')
    .map((i) => resolveUrl(i.getAttribute('src') && !i.getAttribute('src')!.startsWith('data:') ? i.getAttribute('src') : i.getAttribute('data-src') || i.getAttribute('src'), base) ?? '(inline image)');
  return {
    noindex,
    nofollowPage,
    canonical,
    directives,
    title: titleText,
    metaDescription: (() => { const m = doc.querySelector('meta[name="description" i]'); return m ? clean(m.getAttribute('content')) : null; })(),
    h1: Array.from(doc.querySelectorAll('h1')).map((h) => clean(h.textContent)).filter(Boolean).slice(0, 5),
    h2Count: doc.querySelectorAll('h2').length,
    lang: doc.documentElement.getAttribute('lang'),
    hreflangCount: hreflangs.length,
    hreflangs: hreflangs.slice(0, MAX_ALTERNATES),
    ...(hreflangs.length > MAX_ALTERNATES ? { hreflangsTruncated: true } : {}),
    wordCount,
    contentHash: mainText ? createHash('sha1').update(mainText).digest('hex') : null,
    minhash: minhash(mainText),
    blocks,
    passages,
    ...(passagesTruncated ? { passagesTruncated } : {}),
    links,
    resources,
    structured: structuredOf(doc),
    images: { total: imgs.length, missingAlt: [...new Set(missingAlt)].slice(0, 30) },
    signals: pageSignals(doc, main, base),
  };
}

/** Structured data summary from the single-page validator (same rules, compact). */
export function structuredOf(doc: Document): PageStructuredData {
  const s = analyzeSchema(doc);
  const errors: string[] = [];
  for (const d of s.details) for (const e of d.errors ?? []) if (errors.length < 8) errors.push(`${d.type}: ${e}`);
  return {
    types: [...new Set(s.types)].slice(0, 30),
    blocks: doc.querySelectorAll('script[type="application/ld+json" i]').length,
    parseErrors: s.parseErrors,
    invalid: s.invalid,
    warnings: s.withWarnings,
    errors,
    deprecated: [...s.deprecatedTypes.map((d) => `${d.type} (use ${d.replacement})`), ...s.retiredFeatures].slice(0, 10),
    microdata: !!doc.querySelector('[itemscope]'),
    rdfa: !!doc.querySelector('[typeof][property], [vocab]'),
  };
}
