// lib/fetch/stylesheets.ts
import { requestUrl } from './request';
import { validateStylesheets } from '../checks/css';
import type { CssReport } from '../audit/types';

const MAX_LINKED = 10;
const MAX_BYTES = 1.5 * 1024 * 1024;

/** Decode the character references HTML allows in attribute values (&amp;, &#38;, &#x26;, …). */
function decodeEntities(v: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
  return v.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, e: string) => {
    if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m; }
    return named[e.toLowerCase()] ?? m;
  });
}

const attr = (tag: string, name: string) => {
  const raw = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find((x) => x !== undefined);
  return raw === undefined ? null : decodeEntities(raw).trim();
};

/** Linked stylesheet URLs as the browser resolves them: decoded attributes, against the first <base href>. */
export function stylesheetUrls(html: string, pageUrl: string): string[] {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, '');
  let base = pageUrl;
  const baseTag = noComments.match(/<base\b[^>]*>/i)?.[0];
  const baseHref = baseTag ? attr(baseTag, 'href') : null;
  if (baseHref) { try { base = new URL(baseHref, pageUrl).href; } catch { /* invalid base: browsers fall back to the document URL */ } }
  const links = (noComments.match(/<link\b[^>]*>/gi) || [])
    .filter((t) => /(^|\s)stylesheet(\s|$)/i.test(attr(t, 'rel') || '') && attr(t, 'href'))
    .map((t) => { try { return new URL(attr(t, 'href')!, base).href; } catch { return null; } })
    .filter((u): u is string => !!u && /^https?:/.test(u));
  return [...new Set(links)];
}

/** Fetch the page's stylesheets (linked and inline) and validate them. */
export async function checkStylesheets(html: string, pageUrl: string): Promise<CssReport> {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, '');
  const linked = stylesheetUrls(html, pageUrl);
  const inline = [...noComments.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).filter((c) => c.trim());
  const styleAttributes = (noComments.match(/<[a-z][^>]*\sstyle\s*=\s*["'][^"']+["']/gi) || []).length;

  const failed: { url: string; reason: string }[] = [];
  const fetched = await Promise.all(linked.slice(0, MAX_LINKED).map(async (url) => {
    try {
      const res = await requestUrl({ url, timeout: 8000, maxBodySize: MAX_BYTES });
      const type = String(res.headers['content-type'] || '');
      if (res.status !== 200) { failed.push({ url, reason: `HTTP ${res.status}` }); return null; }
      if (type && !/text\/css|text\/plain|application\/octet-stream/i.test(type)) { failed.push({ url, reason: `Served as ${type.split(';')[0]}, not text/css: browsers in standards mode ignore it` }); return null; }
      return { source: url, css: res.body };
    } catch (e) {
      failed.push({ url, reason: e instanceof Error ? e.message : 'request failed' });
      return null;
    }
  }));
  const sheets = [
    ...fetched.filter((x): x is { source: string; css: string } => !!x),
    ...inline.map((css, i) => ({ source: `<style> block ${i + 1}`, css })),
  ];
  const v = validateStylesheets(sheets);
  return { ...v, linked: linked.length, fetched: sheets.length - inline.length, inlineBlocks: inline.length, styleAttributes, ...(failed.length ? { failed } : {}) };
}
