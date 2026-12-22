// lib/render/snapshot.ts
//
// The SEO-relevant facts of a page, measured the same way on the HTML the
// server sent (parsed with jsdom) and on the page after JavaScript ran (in
// Chromium). The extraction is plain JavaScript in a string so the bundler
// cannot add helpers that would not exist inside the browser.
import { JSDOM } from 'jsdom';
import type { RenderDifference, RenderSnapshot } from '../audit/types';
import { normalizeUrlForComparison } from '../audit/shared';

/** Body of a function (document, pageUrl) => RenderSnapshot. */
export const SNAPSHOT_SOURCE = `
  var text = function (el) { return (el && el.textContent || '').replace(/\\s+/g, ' ').trim(); };
  var attr = function (sel, name) { var el = document.querySelector(sel); return el ? (el.getAttribute(name) || '').trim() : ''; };
  var host = ''; try { host = new URL(pageUrl).host; } catch (e) {}
  var canonical = null;
  var links = document.querySelectorAll('head link[rel]');
  for (var i = 0; i < links.length; i++) {
    if ((links[i].getAttribute('rel') || '').toLowerCase().split(/\\s+/).indexOf('canonical') >= 0) {
      try { canonical = new URL(links[i].getAttribute('href') || '', pageUrl).href; } catch (e) { canonical = links[i].getAttribute('href'); }
      break;
    }
  }
  var robots = [];
  document.querySelectorAll('head meta[name]').forEach(function (m) { if (/^(robots|googlebot)$/i.test(m.getAttribute('name') || '')) robots.push((m.getAttribute('content') || '').toLowerCase()); });
  var body = document.body ? document.body.cloneNode(true) : null;
  if (body) body.querySelectorAll('script, style, noscript, template, svg').forEach(function (n) { n.remove(); });
  // Join text nodes with spaces: <h1>One</h1><p>Two</p> is two words, not "OneTwo".
  var parts = [];
  if (body) { var tw = document.createTreeWalker(body, 4); while (tw.nextNode()) parts.push(tw.currentNode.nodeValue); }
  var words = parts.join(' ').split(/\\s+/).filter(function (w) { return /[\\p{L}\\p{N}]/u.test(w); }).length;
  var internal = new Set();
  document.querySelectorAll('a[href]').forEach(function (a) {
    try { var u = new URL(a.getAttribute('href') || '', pageUrl); if (/^https?:$/.test(u.protocol) && u.host === host) { u.hash = ''; internal.add(u.href); } } catch (e) {}
  });
  var types = new Set();
  var visit = function (v, d) {
    if (!v || typeof v !== 'object' || d > 6) return;
    if (Array.isArray(v)) { v.forEach(function (x) { visit(x, d + 1); }); return; }
    var t = v['@type']; (Array.isArray(t) ? t : t ? [t] : []).forEach(function (x) { types.add(String(x)); });
    Object.keys(v).forEach(function (k) { if (k !== '@context') visit(v[k], d + 1); });
  };
  document.querySelectorAll('script[type="application/ld+json" i]').forEach(function (s) { try { visit(JSON.parse(s.textContent || ''), 0); } catch (e) {} });
  return {
    title: text(document.querySelector('title')),
    metaDescription: attr('head meta[name="description" i]', 'content'),
    canonical: canonical,
    robots: robots.join(', '),
    lang: (document.documentElement && document.documentElement.getAttribute('lang')) || null,
    h1: Array.prototype.map.call(document.querySelectorAll('h1'), text).filter(Boolean).slice(0, 5),
    wordCount: words,
    internalLinks: internal.size,
    hreflangs: document.querySelectorAll('head link[rel~="alternate" i][hreflang]').length,
    schemaTypes: Array.from(types).sort(),
    images: document.querySelectorAll('body img[src], body picture source[srcset]').length,
    // Separate mobile URLs: the desktop page names its mobile twin with rel="alternate" media="...".
    mobileAlternate: (function () { var l = document.querySelector('head link[rel~="alternate" i][media][href]'); if (!l) return null; try { return new URL(l.getAttribute('href') || '', pageUrl).href; } catch (e) { return null; } })(),
  };
`;

type SnapshotFn = (document: Document, pageUrl: string) => RenderSnapshot;
const snapshotFn = new Function('document', 'pageUrl', SNAPSHOT_SOURCE) as SnapshotFn;

/** Snapshot of HTML as the server sent it (no scripts run). */
export function snapshotFromHtml(html: string, pageUrl: string): RenderSnapshot {
  const dom = new JSDOM(html, { url: pageUrl });
  try {
    return snapshotFn(dom.window.document, pageUrl);
  } finally {
    dom.window.close();
  }
}

const noindex = (robots: string) => /\b(noindex|none)\b/.test(robots);
const short = (s: string | null | undefined, n = 120) => (!s ? '(none)' : s.length > n ? `${s.slice(0, n)}…` : s);

/** What changes when JavaScript runs, and what it means for search engines and AI crawlers. */
export function compareSnapshots(raw: RenderSnapshot, rendered: RenderSnapshot): RenderDifference[] {
  const out: RenderDifference[] = [];
  const d = (id: string, label: string, r: string, x: string, impact: RenderDifference['impact'], note: string) => out.push({ id, label, raw: r, rendered: x, impact, note });

  if (noindex(raw.robots) !== noindex(rendered.robots)) {
    d('robots', 'Robots meta', short(raw.robots), short(rendered.robots), 'high', noindex(raw.robots)
      ? 'The HTML says noindex and JavaScript removes it. Google sees the noindex first and does not render the page, so it stays out of the index.'
      : 'JavaScript adds noindex. Google renders the page and then drops it from the index; the HTML does not show this.');
  }
  if ((raw.canonical || '') !== (rendered.canonical || '')) {
    d('canonical', 'Canonical', short(raw.canonical), short(rendered.canonical), raw.canonical ? 'high' : 'medium', raw.canonical
      ? 'JavaScript changes the canonical. Google may use either; send the right one in the HTML.'
      : 'The canonical only exists after JavaScript. Google can use it, but recommends putting it in the HTML.');
  }
  if (raw.title !== rendered.title) {
    d('title', 'Title', short(raw.title), short(rendered.title), raw.title ? 'medium' : 'high', raw.title
      ? 'JavaScript changes the title. Search engines may show either version.'
      : 'The title only exists after JavaScript. Crawlers that do not run scripts see a page without a title.');
  }
  if (raw.metaDescription !== rendered.metaDescription) {
    d('meta-description', 'Meta description', short(raw.metaDescription), short(rendered.metaDescription), 'low', 'The description differs after JavaScript; snippets may use either.');
  }
  if (!raw.h1.length && rendered.h1.length) {
    d('h1', 'H1', '(none)', short(rendered.h1.join(' | ')), 'medium', 'The main heading only exists after JavaScript.');
  }
  if (rendered.wordCount > 150 && rendered.wordCount >= raw.wordCount * 1.5 + 100) {
    d('content', 'Text content', `${raw.wordCount} words`, `${rendered.wordCount} words`, 'high',
      'Most of the text only appears after JavaScript. Google renders it, later and not always completely; AI crawlers (GPTBot, ClaudeBot, PerplexityBot) do not run scripts and see the HTML only.');
  }
  if (rendered.internalLinks >= raw.internalLinks + 10 && rendered.internalLinks >= raw.internalLinks * 1.5) {
    d('links', 'Internal links', String(raw.internalLinks), String(rendered.internalLinks), 'medium',
      'Many links only appear after JavaScript. Google finds them later, after rendering; crawlers that do not run scripts never see them.');
  }
  if (raw.hreflangs !== rendered.hreflangs) {
    d('hreflang', 'Hreflang tags', String(raw.hreflangs), String(rendered.hreflangs), 'medium', 'Hreflang changes after JavaScript. Put it in the HTML or the HTTP header.');
  }
  const added = rendered.schemaTypes.filter((t) => !raw.schemaTypes.includes(t));
  if (added.length) {
    d('schema', 'Structured data', raw.schemaTypes.join(', ') || '(none)', rendered.schemaTypes.join(', '), 'low', `Added by JavaScript: ${added.join(', ')}. Google reads it; most other consumers (AI crawlers, social previews) do not.`);
  }
  if ((raw.lang || '') !== (rendered.lang || '')) {
    d('lang', 'lang attribute', raw.lang || '(none)', rendered.lang || '(none)', 'low', 'The page language changes after JavaScript.');
  }
  return out;
}

/** What differs between the page Google indexes (mobile) and the desktop page. */
export interface ParityResult {
  serving: 'responsive' | 'dynamic' | 'separate-urls';
  differences: { id: string; label: string; mobile: string; desktop: string; impact: 'high' | 'medium' | 'low'; note: string }[];
}


/**
 * Compare the page rendered as a phone with the page rendered as a desktop.
 * Google indexes the mobile version only (mobile-first indexing), so what
 * exists only on desktop is invisible to it.
 */
export function compareMobileDesktop(
  mobile: RenderSnapshot, desktop: RenderSnapshot,
  urls: { mobile: string; desktop: string },
  raw?: { mobile?: RenderSnapshot; desktop?: RenderSnapshot; varyUserAgent?: boolean },
): ParityResult {
  const out: ParityResult['differences'] = [];
  const d = (id: string, label: string, m: string, x: string, impact: 'high' | 'medium' | 'low', note: string) => out.push({ id, label, mobile: m, desktop: x, impact, note });
  const separate = new URL(urls.mobile).host !== new URL(urls.desktop).host;
  const rm = raw?.mobile, rd = raw?.desktop;
  const dynamic = !separate && !!rm && !!rd && (rm.title !== rd.title || Math.abs(rm.wordCount - rd.wordCount) > Math.max(50, rd.wordCount * 0.15) || Math.abs(rm.internalLinks - rd.internalLinks) > Math.max(10, rd.internalLinks * 0.2));
  const serving: ParityResult['serving'] = separate ? 'separate-urls' : dynamic ? 'dynamic' : 'responsive';

  if (noindex(mobile.robots) !== noindex(desktop.robots)) {
    d('robots', 'Robots meta', short(mobile.robots), short(desktop.robots), 'high', noindex(mobile.robots) ? 'Only the mobile version says noindex, and Google indexes the mobile version: the page drops out of search.' : 'Only the desktop version says noindex. Google indexes the mobile version, so the noindex is ignored.');
  }
  if (separate) {
    // Separate mobile URLs (m.example.com): each version must point to this exact counterpart, not just its host.
    const same = (a: string | null | undefined, ...b: (string | null | undefined)[]) => !!a && b.some((x) => !!x && normalizeUrlForComparison(a) === normalizeUrlForComparison(x));
    if (!same(mobile.canonical, urls.desktop, desktop.canonical)) {
      d('separate-canonical', 'Mobile page canonical', short(mobile.canonical), short(desktop.canonical || urls.desktop), 'high', 'Phones are sent to a separate mobile URL. Its canonical should point to this desktop page, or Google may index both as duplicates or pair the wrong pages.');
    }
    if (!same(desktop.mobileAlternate, urls.mobile)) {
      d('separate-alternate', 'Desktop rel="alternate" media', short(desktop.mobileAlternate), short(urls.mobile), 'medium', 'The desktop page should name this mobile URL with <link rel="alternate" media="only screen and (max-width: 640px)" href="…">, so Google pairs the two.');
    }
  } else if ((mobile.canonical || '') !== (desktop.canonical || '')) {
    d('canonical', 'Canonical', short(mobile.canonical), short(desktop.canonical), 'high', 'Mobile and desktop name different canonicals. Google uses the mobile one.');
  }
  if (mobile.title !== desktop.title) {
    d('title', 'Title', short(mobile.title), short(desktop.title), mobile.title ? 'medium' : 'high', 'The titles differ; Google takes the mobile one.');
  }
  if (mobile.metaDescription !== desktop.metaDescription) {
    d('meta-description', 'Meta description', short(mobile.metaDescription), short(desktop.metaDescription), 'low', 'The descriptions differ; snippets come from the mobile version.');
  }
  if (desktop.h1.length && !mobile.h1.length) {
    d('h1', 'H1', '(none)', short(desktop.h1.join(' | ')), 'high', 'The main heading exists only on desktop.');
  }
  if (desktop.wordCount >= 150 && mobile.wordCount < desktop.wordCount * 0.8 && desktop.wordCount - mobile.wordCount >= 100) {
    d('content', 'Text content', `${mobile.wordCount} words`, `${desktop.wordCount} words`, 'high', `About ${desktop.wordCount - mobile.wordCount} words exist only on desktop. Google indexes the mobile version, so that text does not count. Text hidden in tabs or accordions is fine as long as it is in the mobile HTML.`);
  }
  if (desktop.internalLinks - mobile.internalLinks >= 10 && mobile.internalLinks < desktop.internalLinks * 0.7) {
    d('links', 'Internal links', String(mobile.internalLinks), String(desktop.internalLinks), 'medium', 'Many internal links exist only on desktop. Google discovers pages and passes link value through the mobile version.');
  }
  const missingSchema = desktop.schemaTypes.filter((t) => !mobile.schemaTypes.includes(t));
  if (missingSchema.length) {
    d('schema', 'Structured data', mobile.schemaTypes.join(', ') || '(none)', desktop.schemaTypes.join(', '), 'high', `Only on desktop: ${missingSchema.join(', ')}. Google reads structured data from the mobile version, so these rich results are lost.`);
  }
  if (mobile.hreflangs < desktop.hreflangs) {
    d('hreflang', 'Hreflang tags', String(mobile.hreflangs), String(desktop.hreflangs), 'medium', 'Some hreflang tags exist only on desktop; Google reads them from the mobile version.');
  }
  const mi = mobile.images ?? 0, di = desktop.images ?? 0;
  if (di - mi >= 5 && mi < di * 0.7) {
    d('images', 'Images', String(mi), String(di), 'low', 'Some images exist only on desktop. Google Images indexes the mobile version. Lazy-loaded images count as long as the <img> is in the mobile HTML.');
  }
  if ((mobile.lang || '') !== (desktop.lang || '')) {
    d('lang', 'lang attribute', mobile.lang || '(none)', desktop.lang || '(none)', 'low', 'The page language differs between mobile and desktop.');
  }
  if (serving === 'dynamic' && raw && raw.varyUserAgent === false) {
    d('vary', 'Vary: User-Agent', 'missing', 'missing', 'low', 'The server sends different HTML to phones and desktops (dynamic serving). Send "Vary: User-Agent" so caches and CDNs do not give phones the desktop HTML or the other way round.');
  }
  return { serving, differences: out };
}
