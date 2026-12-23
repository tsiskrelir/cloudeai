// lib/crawl/overview.ts
//
// Site-wide summaries for the crawl report: what kinds of files the crawl
// found, the folder tree of crawled URLs, and title and meta description
// health. Pure functions over crawl records, so they can be tested and run
// on a restored crawl.
import type { CrawledPage, ResourceCheck, ResourceKind } from './types';

type Rec = Pick<CrawledPage, 'url' | 'finalUrl' | 'status' | 'contentType' | 'bytes' | 'isHtml' | 'noindex' | 'title' | 'metaDescription' | 'resources' | 'redirects' | 'canonical'> & { key: string; blockedByRobots?: boolean; ms?: number; error?: string };

/** Found but never fetched (crawl limits): no status, no time. */
const notFetched = (r: Rec) => r.ms === 0 && !r.status && !r.error;
type Res = Pick<ResourceCheck, 'url' | 'bytes' | 'contentType'> & { kind: ResourceKind };

/* ------------------------------------------------------------------ file types */

export type FileType = 'html' | 'image' | 'css' | 'js' | 'pdf' | 'font' | 'media' | 'document' | 'other';
export const FILE_TYPE_LABEL: Record<FileType, string> = {
  html: 'HTML pages', image: 'Images', css: 'CSS', js: 'JavaScript', pdf: 'PDF', font: 'Fonts', media: 'Audio and video', document: 'Office documents', other: 'Other files',
};
export interface FileTypeCount { type: FileType; label: string; count: number; /** Sum of known sizes, and how many files it covers. */ bytes: number; sized: number }

const EXT: [RegExp, FileType][] = [
  [/\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff?)$/i, 'image'],
  [/\.css$/i, 'css'],
  [/\.m?js$/i, 'js'],
  [/\.pdf$/i, 'pdf'],
  [/\.(?:woff2?|ttf|otf|eot)$/i, 'font'],
  [/\.(?:mp4|webm|mov|m4v|mp3|wav|ogg|m4a)$/i, 'media'],
  [/\.(?:docx?|xlsx?|pptx?|odt|ods|rtf|csv)$/i, 'document'],
];

/** File type from the content type first, then the URL's extension. */
export function fileTypeOf(url: string, contentType?: string | null, hint?: ResourceKind): FileType {
  const ct = (contentType || '').toLowerCase();
  if (/text\/html|application\/xhtml/.test(ct)) return 'html';
  if (ct.startsWith('image/')) return 'image';
  if (ct.includes('text/css')) return 'css';
  if (/javascript|ecmascript/.test(ct)) return 'js';
  if (ct.includes('application/pdf')) return 'pdf';
  if (/font\//.test(ct) || /font-woff|x-font/.test(ct)) return 'font';
  if (/^(?:audio|video)\//.test(ct)) return 'media';
  if (/msword|officedocument|opendocument|text\/csv|rtf/.test(ct)) return 'document';
  let path = url;
  try { path = new URL(url).pathname; } catch { /* keep */ }
  for (const [re, t] of EXT) if (re.test(path)) return t;
  if (hint && hint !== 'page' && hint !== 'other') return hint === 'media' ? 'media' : hint;
  return hint === 'page' ? 'html' : 'other';
}

/**
 * Unique URLs by file type: crawled URLs (by their content type) and the
 * files pages refer to (images, stylesheets, scripts, documents), whether or
 * not the crawl checked them. Redirects, errors and robots-blocked URLs are
 * counted by what they point to only when that is known, so they are left out.
 */
export function fileTypeCounts(records: Iterable<Rec>, checked: Iterable<Res> = []): FileTypeCount[] {
  const seen = new Map<string, { type: FileType; bytes: number | null }>();
  const sizes = new Map<string, Res>();
  for (const c of checked) sizes.set(c.url, c);
  for (const r of records) {
    if (r.blockedByRobots || !r.status || r.status >= 300) continue;
    seen.set(r.key, { type: r.isHtml ? 'html' : fileTypeOf(r.finalUrl || r.url, r.contentType), bytes: r.bytes || null });
    for (const res of r.resources ?? []) {
      if (seen.has(res.url)) continue;
      const c = sizes.get(res.url);
      seen.set(res.url, { type: fileTypeOf(res.url, c?.contentType, res.kind), bytes: c?.bytes ?? null });
    }
  }
  for (const c of sizes.values()) if (!seen.has(c.url)) seen.set(c.url, { type: fileTypeOf(c.url, c.contentType, c.kind), bytes: c.bytes ?? null });
  const out = new Map<FileType, FileTypeCount>();
  for (const { type, bytes } of seen.values()) {
    const e = out.get(type) ?? { type, label: FILE_TYPE_LABEL[type], count: 0, bytes: 0, sized: 0 };
    e.count++;
    if (bytes) { e.bytes += bytes; e.sized++; }
    out.set(type, e);
  }
  return [...out.values()].sort((a, b) => b.count - a.count);
}

/* ------------------------------------------------------------------ folder tree */

export interface TreeNode {
  name: string;
  /** Path of this folder, e.g. "/en/services/". For hosts: "https://host/". */
  path: string;
  /** Crawled URLs in this folder and below. */
  total: number;
  /** URLs answering 200 that may be indexed. */
  ok: number;
  redirects: number;
  errors: number;
  noindex: number;
  /** The URL at exactly this path, if crawled (e.g. the folder's index page). */
  url?: string;
  children: TreeNode[];
}

const emptyNode = (name: string, path: string): TreeNode => ({ name, path, total: 0, ok: 0, redirects: 0, errors: 0, noindex: 0, children: [] });

/**
 * Folder tree of crawled HTML pages (plus redirects and errors), by URL path.
 * One root per host. Query strings are folded into their path.
 */
export function siteTree(records: Iterable<Rec>): TreeNode[] {
  const hosts = new Map<string, TreeNode>();
  for (const r of records) {
    if (r.blockedByRobots || notFetched(r)) continue;
    const isPage = r.isHtml || r.status >= 300 || r.status === 0 || /html/.test(r.contentType || '');
    if (!isPage) continue;
    let u: URL;
    try { u = new URL(r.key || r.url); } catch { continue; }
    const origin = `${u.protocol}//${u.host}/`;
    let node = hosts.get(origin);
    if (!node) { node = emptyNode(u.host, origin); hosts.set(origin, node); }
    const parts = u.pathname.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
    const kind = r.status >= 300 && r.status < 400 ? 'redirects' : !r.status || r.status >= 400 ? 'errors' : r.noindex ? 'noindex' : 'ok';
    const path: TreeNode[] = [node];
    let cur = node;
    let p = '/';
    for (const part of parts) {
      p += part + '/';
      let next = cur.children.find((c) => c.name === part);
      if (!next) { next = emptyNode(part, p); cur.children.push(next); }
      cur = next;
      path.push(cur);
    }
    if (!cur.url || u.search === '') cur.url = u.href;
    for (const n of path) { n.total++; n[kind]++; }
  }
  const sort = (n: TreeNode) => { n.children.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)); n.children.forEach(sort); };
  const roots = [...hosts.values()];
  roots.forEach(sort);
  return roots.sort((a, b) => b.total - a.total);
}

/** Deepest folder level in a tree (root = 0). */
export function treeDepth(nodes: TreeNode[]): number {
  let max = 0;
  const walk = (n: TreeNode, d: number) => { max = Math.max(max, d); n.children.forEach((c) => walk(c, d + 1)); };
  nodes.forEach((n) => walk(n, 0));
  return max;
}

/* ------------------------------------------------------------------ titles and descriptions */

/** Same limits as the single-page audit: titles 30-60 characters, descriptions 70-160. */
export const META_LIMITS = { titleMin: 30, titleMax: 60, descMin: 70, descMax: 160 } as const;

export type MetaProblem = 'missing' | 'too-long' | 'too-short' | 'duplicate' | 'same-as-title';
export const META_PROBLEM_LABEL: Record<MetaProblem, string> = {
  missing: 'Missing', 'too-long': 'Too long', 'too-short': 'Too short', duplicate: 'Duplicate', 'same-as-title': 'Same as the title',
};

export interface MetaRow {
  url: string;
  title: string | null;
  titleLength: number;
  description: string | null;
  descriptionLength: number;
  titleProblems: MetaProblem[];
  descriptionProblems: MetaProblem[];
  /** How many indexable pages share this title / description (1 = unique). */
  titleShared: number;
  descriptionShared: number;
}

export interface MetaOverview {
  /** Indexable HTML pages checked. */
  pages: number;
  rows: MetaRow[];
  titles: Record<'missing' | 'too-long' | 'too-short' | 'duplicate', number> & { ok: number; duplicateGroups: number };
  descriptions: Record<'missing' | 'too-long' | 'too-short' | 'duplicate' | 'same-as-title', number> & { ok: number; duplicateGroups: number };
}

const norm = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();

/**
 * Title and meta description health of the indexable HTML pages (200, not
 * noindex, canonical to itself or none). Duplicates compare normalised text,
 * case-insensitive.
 */
export function metaOverview(records: Iterable<Rec>, isCanonicalSelf: (r: Rec) => boolean = () => true): MetaOverview {
  const pages = [...records].filter((r) => r.isHtml && r.status >= 200 && r.status < 300 && !r.noindex && !r.blockedByRobots && isCanonicalSelf(r));
  const count = (key: (r: Rec) => string) => {
    const m = new Map<string, number>();
    for (const r of pages) { const k = key(r); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
    return m;
  };
  const tCount = count((r) => norm(r.title).toLowerCase());
  const dCount = count((r) => norm(r.metaDescription).toLowerCase());
  const L = META_LIMITS;
  const rows: MetaRow[] = pages.map((r) => {
    const t = norm(r.title), d = norm(r.metaDescription);
    const tp: MetaProblem[] = [], dp: MetaProblem[] = [];
    const ts = t ? tCount.get(t.toLowerCase()) ?? 1 : 0;
    const ds = d ? dCount.get(d.toLowerCase()) ?? 1 : 0;
    if (!t) tp.push('missing');
    else {
      if (t.length > L.titleMax) tp.push('too-long');
      else if (t.length < L.titleMin) tp.push('too-short');
      if (ts > 1) tp.push('duplicate');
    }
    if (!d) dp.push('missing');
    else {
      if (d.length > L.descMax) dp.push('too-long');
      else if (d.length < L.descMin) dp.push('too-short');
      if (ds > 1) dp.push('duplicate');
      if (t && d.toLowerCase() === t.toLowerCase()) dp.push('same-as-title');
    }
    return { url: r.key, title: t || null, titleLength: t.length, description: d || null, descriptionLength: d.length, titleProblems: tp, descriptionProblems: dp, titleShared: ts, descriptionShared: ds };
  });
  const n = (list: MetaProblem[][], p: MetaProblem) => list.filter((x) => x.includes(p)).length;
  const tps = rows.map((r) => r.titleProblems), dps = rows.map((r) => r.descriptionProblems);
  return {
    pages: rows.length,
    rows,
    titles: { missing: n(tps, 'missing'), 'too-long': n(tps, 'too-long'), 'too-short': n(tps, 'too-short'), duplicate: n(tps, 'duplicate'), ok: tps.filter((x) => !x.length).length, duplicateGroups: [...tCount.values()].filter((c) => c > 1).length },
    descriptions: { missing: n(dps, 'missing'), 'too-long': n(dps, 'too-long'), 'too-short': n(dps, 'too-short'), duplicate: n(dps, 'duplicate'), 'same-as-title': n(dps, 'same-as-title'), ok: dps.filter((x) => !x.length).length, duplicateGroups: [...dCount.values()].filter((c) => c > 1).length },
  };
}
