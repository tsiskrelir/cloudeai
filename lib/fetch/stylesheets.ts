// lib/fetch/stylesheets.ts
import { requestUrl } from './request';
import { validateStylesheets } from '../checks/css';
import type { CssReport } from '../audit/types';

const MAX_LINKED = 10;
const MAX_BYTES = 1.5 * 1024 * 1024;

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find((x) => x !== undefined) ?? null;

/** Fetch the page's stylesheets (linked and inline) and validate them. */
export async function checkStylesheets(html: string, pageUrl: string): Promise<CssReport> {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, '');
  const links = (noComments.match(/<link\b[^>]*>/gi) || [])
    .filter((t) => /(^|\s)stylesheet(\s|$)/i.test(attr(t, 'rel') || '') && attr(t, 'href'))
    .map((t) => { try { return new URL(attr(t, 'href')!, pageUrl).href; } catch { return null; } })
    .filter((u): u is string => !!u && /^https?:/.test(u));
  const linked = [...new Set(links)];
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
