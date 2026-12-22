// lib/crawl/extract.ts
// Turns a fetched HTML page into the compact record the crawler works with.
import { createHash } from 'crypto';
import { JSDOM } from 'jsdom';
import type { CrawledPage, PageLink, PageResource, LinkPosition, ResourceKind, ContentBlock } from './types';
import { normaliseText, minhash, fnv1a } from './hash';

const MAX_LINKS = 1500;
const MAX_RESOURCES = 400;
const MAX_BLOCKS = 60;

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

function robotsFlags(values: string[]): { noindex: boolean; nofollow: boolean } {
  const v = values.join(',').toLowerCase();
  return { noindex: /\b(noindex|none)\b/.test(v), nofollow: /\b(nofollow|none)\b/.test(v) };
}

/** X-Robots-Tag values that apply to Google: unprefixed or googlebot-prefixed. */
function headerRobots(header: string | string[] | undefined): string[] {
  const all = Array.isArray(header) ? header : header ? [header] : [];
  return all.flatMap((h) => h.split(/,(?=\s*[a-z-]+\s*:)/i)).map((p) => p.trim())
    .filter((p) => !/^[a-z-]+\s*:/i.test(p) || /^googlebot\s*:/i.test(p))
    .map((p) => p.replace(/^googlebot\s*:/i, ''));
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
}

export function extractPage(input: ExtractInput): Omit<CrawledPage, 'url' | 'finalUrl' | 'status' | 'redirects' | 'contentType' | 'bytes' | 'ms' | 'isHtml'> {
  const dom = new JSDOM(input.html.toWellFormed(), { url: input.finalUrl });
  const doc = dom.window.document;
  const base = doc.baseURI || input.finalUrl;

  const metaRobots = Array.from(doc.querySelectorAll('meta[name="robots" i], meta[name="googlebot" i]')).map((m) => m.getAttribute('content') || '');
  const fromMeta = robotsFlags(metaRobots);
  const fromHeader = robotsFlags(headerRobots(input.headers['x-robots-tag']));
  const noindex = fromMeta.noindex || fromHeader.noindex;
  const nofollowPage = fromMeta.nofollow || fromHeader.nofollow;

  let canonical = resolveUrl(doc.querySelector('link[rel~="canonical" i][href]')?.getAttribute('href'), base);
  if (!canonical) {
    const link = String(input.headers['link'] || '');
    const m = link.match(/<([^>]+)>\s*;[^,]*rel="?canonical"?/i);
    if (m) canonical = resolveUrl(m[1], input.finalUrl);
  }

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

  return {
    noindex,
    nofollowPage,
    canonical,
    title: doc.querySelector('head title, title') ? clean(doc.querySelector('head title, title')!.textContent) : null,
    metaDescription: (() => { const m = doc.querySelector('meta[name="description" i]'); return m ? clean(m.getAttribute('content')) : null; })(),
    h1: Array.from(doc.querySelectorAll('h1')).map((h) => clean(h.textContent)).filter(Boolean).slice(0, 5),
    h2Count: doc.querySelectorAll('h2').length,
    lang: doc.documentElement.getAttribute('lang'),
    hreflangCount: doc.querySelectorAll('link[rel~="alternate" i][hreflang]').length,
    wordCount,
    contentHash: mainText ? createHash('sha1').update(mainText).digest('hex') : null,
    minhash: minhash(mainText),
    blocks,
    links,
    resources,
  };
}
