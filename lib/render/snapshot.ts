// lib/render/snapshot.ts
//
// The SEO-relevant facts of a page, measured the same way on the HTML the
// server sent (parsed with jsdom) and on the page after JavaScript ran (in
// Chromium). The extraction is plain JavaScript in a string so the bundler
// cannot add helpers that would not exist inside the browser.
import { JSDOM } from 'jsdom';
import type { RenderDifference, RenderSnapshot } from '../audit/types';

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
