// lib/crawl/analyze.ts
// Site-wide analyses over a finished crawl: internal linking (inlinks, click
// depth, orphans, link score) and duplicate content. Pure functions.
import type { CrawlRecord, CrawlStartInfo } from './engine';
import type { LinkPosition } from './types';
import { similarity, MINHASH_SIZE } from './hash';

export interface AnchorCount { text: string; count: number }

export interface UrlRow {
  url: string;
  status: number;
  statusLabel: string;
  indexable: boolean;
  /** Why the URL is not indexable. */
  reason: string | null;
  title: string | null;
  /** Clicks from the start page over followed links; null = not reachable that way. */
  depth: number | null;
  inlinks: number;
  uniqueInlinks: number;
  followInlinks: number;
  nofollowInlinks: number;
  /** Inlinks from page content, not navigation, header, footer or sidebar. */
  contentInlinks: number;
  outlinks: number;
  externalOutlinks: number;
  anchors: AnchorCount[];
  /** Pages linking here (first 50). */
  sources: string[];
  /** 0-100, from PageRank over followed internal links. */
  linkScore: number;
  inSitemap: boolean;
  orphan: boolean;
  redirectTo: string | null;
  canonical: string | null;
  canonicalised: boolean;
  wordCount: number;
  responseMs: number;
  /** Why the page looks like an error page although it answers 200 (a heuristic). */
  soft404: string | null;
  /** Indexing signals on this URL that contradict each other. */
  conflicts: string[];
}

export type ConflictKind = 'robots' | 'canonical' | 'sitemap' | 'refresh';
export interface Conflict { url: string; kind: ConflictKind; detail: string }
export interface OrphanCandidate { url: string; why: string }
export interface AnchorUse { text: string; links: number; targets: string[] }
export type ProbeVerdict = 'ok' | 'soft-200' | 'redirect-home' | 'redirect' | 'error' | 'unverified';

export interface LinkProblem { from: string; to: string; anchor: string; status: number; target: string | null; follow: boolean }

export interface DuplicateGroup { value: string; urls: string[] }
export interface NearDuplicate { a: string; b: string; similarity: number }
export interface RepeatedBlock { text: string; urls: string[] }
export interface ParamVariant { path: string; variants: string[] }
export interface Cannibalisation { urls: string[]; shared: string[]; titles: string[] }

export interface SiteAnalysis {
  rows: UrlRow[];
  internal: {
    pages: number;
    orphans: string[];
    /** Sitemap URLs the crawl did not reach before its limit (may or may not be linked). */
    notReached: string[];
    deepPages: string[];
    singleLinkPages: string[];
    unreachable: string[];
    toRedirects: LinkProblem[];
    toCanonicalised: LinkProblem[];
    toBroken: LinkProblem[];
    toNoindex: LinkProblem[];
    nofollowInternal: LinkProblem[];
    genericAnchors: LinkProblem[];
    depthHistogram: { depth: string; count: number }[];
    /** Indexable pages that are only weakly reachable through links. */
    orphanCandidates: OrphanCandidate[];
  };
  indexability: {
    breakdown: { label: string; count: number }[];
    soft404: { url: string; signal: string }[];
    /** Internal URLs that redirect to the start page (Google treats these as soft 404s). */
    toHome: { url: string; status: number }[];
    probe: { verdict: ProbeVerdict; url: string; status: number; finalUrl: string } | null;
    conflicts: Conflict[];
  };
  graph: {
    sections: { section: string; pages: number; indexable: number; avgDepth: number | null; inlinksFromOtherSections: number }[];
    /** Followed internal links between sections. */
    matrix: { from: string; to: string; links: number }[];
  };
  anchors: {
    /** Anchor texts by use, generic and empty ones left out. */
    top: AnchorUse[];
    /** The same anchor text pointing to different pages. */
    shared: AnchorUse[];
    /** Indexable pages whose incoming anchors are all generic or empty. */
    onlyGeneric: string[];
  };
  duplicates: {
    titles: DuplicateGroup[];
    descriptions: DuplicateGroup[];
    h1s: DuplicateGroup[];
    exact: DuplicateGroup[];
    near: NearDuplicate[];
    nearGroups: DuplicateGroup[];
    repeatedBlocks: RepeatedBlock[];
    paramVariants: ParamVariant[];
    caseOrSlashVariants: ParamVariant[];
    cannibalisation: Cannibalisation[];
  };
}

export interface AnalyseOptions {
  startUrl: string;
  /** Maps a raw link URL to its record key (the crawler's normaliser). */
  key: (url: string) => string | null;
  isInternal: (url: string) => boolean;
  sitemapKeys?: Set<string>;
  /** The crawl reached every URL it could; sitemap URLs it never saw can then count as orphans. */
  complete?: boolean;
  /** The site's answer to a made-up URL (soft 404 check). */
  probe?: CrawlStartInfo['probe'];
  /** Near-duplicate threshold on estimated Jaccard similarity, 0..1. */
  nearThreshold?: number;
}

// "click here" and friends in the crawled languages.
const GENERIC = /^(click here|here|read more|more|learn more|details|more info|link|this|go|continue|weiterlesen|mehr|hier|mehr erfahren|details ansehen|подробнее|читать далее|здесь|тут|далее|детальніше|читати далі|тут|leer más|más|aquí|ver más|saiba mais|leia mais|aqui|mais|ვრცლად|მეტი|აქ|დეტალურად)$/i;

/** Empty, an image without alt text, or "click here"-style wording. */
export const isGenericAnchor = (anchor: string) => { const a = anchor.trim().replace(/^\[image\]\s*/, ''); return !a || GENERIC.test(a); };

/** Counters and pagination labels, in the supported languages. */
const UI_LABEL = /^(?:\d+\s*\S*|[«‹<←]?\s*(?:next|previous|prev|older|newer|weiter|zurück|vorherige|nächste|siguiente|anterior|próxim[oa]|далее|назад|следующая|предыдущая|наступна|попередня|далі|შემდეგი|წინა)(?:\s+\S+)?\s*[»›>→]?)$/i;
const PAGINATED = /\/page\/([2-9]|\d{2,})\/?$|[?&](?:page|paged|p|pg)=([2-9]|\d{2,})(?:&|$)/i;
/** Root-like paths whose redirect to the home page is normal (/, /index.php, /en/). */
const HOME_LIKE = /^\/(?:index\.(?:php|html?|aspx?))?$|^\/[a-z]{2}(?:-[a-z]{2})?\/?$/i;

function robotsTokens(values: string[]): Set<string> {
  return new Set(values.flatMap((v) => v.replace(/^[a-z-]+:\s*/i, '').toLowerCase().split(/[\s,]+/)).filter(Boolean));
}
const contradicts = (t: Set<string>) => (t.has('index') || t.has('all')) && (t.has('noindex') || t.has('none'));

const STOP = new Set(('a an and the of for to in on at by with from or is are your our you we best top new how what why who page home ' +
  'und der die das den dem des ein eine für mit von zu im am auf ist sind ihr ihre wir sie ' +
  'и в во на с по для от до из к о об не как что это ваш наш ' +
  'y el la los las de del en con por para un una su sus ' +
  'e o os as do da dos das em com por para um uma ' +
  'і в на з по для від до що це ' +
  'და ში თუ რომ ეს ის').split(/\s+/));

const STATUS_TEXT: Record<number, string> = { 200: 'OK', 301: 'Moved permanently', 302: 'Found (temporary)', 303: 'See other', 307: 'Temporary redirect', 308: 'Permanent redirect', 404: 'Not found', 410: 'Gone', 403: 'Forbidden', 401: 'Unauthorised', 429: 'Too many requests', 500: 'Server error', 503: 'Unavailable' };

export function statusLabel(r: Pick<CrawlRecord, 'status' | 'error' | 'blockedByRobots' | 'ms'>): string {
  if (r.blockedByRobots) return 'Blocked by robots.txt';
  if (r.ms === 0) return 'Not crawled';
  if (r.error && !r.status) return r.error;
  if (r.error) return `${r.status}, not read: ${r.error}`;
  return `${r.status} ${STATUS_TEXT[r.status] ?? ''}`.trim();
}

const isRedirect = (r: CrawlRecord) => r.status >= 300 && r.status < 400;
const isBroken = (r: CrawlRecord) => !r.blockedByRobots && r.ms !== 0 && (r.status >= 400 || (!r.status && !!r.error));

function groupBy(items: [string, string][], minSize = 2): DuplicateGroup[] {
  const map = new Map<string, string[]>();
  for (const [value, url] of items) {
    if (!value) continue;
    const list = map.get(value) ?? [];
    list.push(url);
    map.set(value, list);
  }
  return [...map.entries()].filter(([, urls]) => urls.length >= minSize).map(([value, urls]) => ({ value, urls })).sort((a, b) => b.urls.length - a.urls.length);
}

function tokens(text: string): Set<string> {
  return new Set(text.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 2 && !STOP.has(t) && !/^\d+$/.test(t)));
}

/** PageRank over the followed internal link graph, scaled to 0-100 on a log scale. */
export function linkScores(nodes: string[], edges: Map<string, string[]>, iterations = 40, damping = 0.85): Map<string, number> {
  const n = nodes.length;
  const scores = new Map<string, number>();
  if (!n) return scores;
  const index = new Map(nodes.map((u, i) => [u, i]));
  let pr = new Float64Array(n).fill(1 / n);
  for (let it = 0; it < iterations; it++) {
    const next = new Float64Array(n).fill((1 - damping) / n);
    let dangling = 0;
    for (let i = 0; i < n; i++) {
      const outs = (edges.get(nodes[i]) ?? []).map((t) => index.get(t)).filter((t): t is number => t !== undefined);
      if (!outs.length) { dangling += pr[i]; continue; }
      const share = (damping * pr[i]) / outs.length;
      for (const t of outs) next[t] += share;
    }
    const d = (damping * dangling) / n;
    for (let i = 0; i < n; i++) next[i] += d;
    pr = next;
  }
  const logs = Array.from(pr, (p) => Math.log(p));
  const min = Math.min(...logs), max = Math.max(...logs);
  nodes.forEach((u, i) => scores.set(u, max - min < 1e-9 ? 100 : Math.round(1 + (99 * (logs[i] - min)) / (max - min))));
  return scores;
}

export function analyseSite(records: CrawlRecord[], opts: AnalyseOptions): SiteAnalysis {
  const byKey = new Map(records.map((r) => [r.key, r]));
  const startKey = opts.key(opts.startUrl);
  const resolve = (url: string) => { const k = opts.key(url); return k ? byKey.get(k) ?? null : null; };
  /** Follow redirects to the page that answers. */
  const answer = (r: CrawlRecord | null) => {
    let cur = r;
    for (let i = 0; cur && isRedirect(cur) && i < 10; i++) cur = byKey.get(cur.finalUrl) ?? null;
    return cur;
  };

  const fetched = records.filter((r) => r.ms !== 0 && !r.blockedByRobots);
  const htmlPages = fetched.filter((r) => r.isHtml && r.status >= 200 && r.status < 300);

  // ---- link graph ----
  type In = { from: string; anchor: string; follow: boolean; position: LinkPosition };
  const incoming = new Map<string, In[]>();
  const edges = new Map<string, string[]>();
  const outCount = new Map<string, number>();
  const extCount = new Map<string, number>();
  const problems = { toRedirects: [] as LinkProblem[], toCanonicalised: [] as LinkProblem[], toBroken: [] as LinkProblem[], toNoindex: [] as LinkProblem[], nofollowInternal: [] as LinkProblem[], genericAnchors: [] as LinkProblem[] };
  const seenProblem = new Set<string>();
  const addProblem = (list: LinkProblem[], p: LinkProblem, kind: string) => {
    const id = `${kind}|${p.from}|${p.to}`;
    if (seenProblem.has(id) || list.length >= 2000) return;
    seenProblem.add(id);
    list.push(p);
  };
  const rawInternal: string[] = [];

  for (const page of htmlPages) {
    const outs = new Set<string>();
    const followed = new Set<string>();
    let ext = 0;
    for (const link of page.links) {
      if (!opts.isInternal(link.url)) { ext++; continue; }
      rawInternal.push(link.url);
      const target = resolve(link.url);
      const key = target?.key ?? opts.key(link.url);
      if (!key || key === page.key) continue;
      outs.add(key);
      if (link.follow) followed.add(key);
      const list = incoming.get(key) ?? [];
      list.push({ from: page.key, anchor: link.anchor, follow: link.follow, position: link.position });
      incoming.set(key, list);
      if (!target) continue;
      const base = { from: page.key, to: key, anchor: link.anchor, status: target.status, follow: link.follow };
      if (isRedirect(target)) addProblem(problems.toRedirects, { ...base, target: target.finalUrl }, 'r');
      else if (isBroken(target)) addProblem(problems.toBroken, { ...base, target: null }, 'b');
      else if (target.isHtml && target.canonical && opts.key(target.canonical) !== target.key) addProblem(problems.toCanonicalised, { ...base, target: target.canonical }, 'c');
      else if (target.noindex) addProblem(problems.toNoindex, { ...base, target: null }, 'n');
      if (!link.follow && !page.nofollowPage) addProblem(problems.nofollowInternal, { ...base, target: null }, 'f');
      if (isGenericAnchor(link.anchor)) addProblem(problems.genericAnchors, { ...base, target: null }, 'g');
    }
    outCount.set(page.key, outs.size);
    extCount.set(page.key, ext);
    // Only followed links pass link equity.
    edges.set(page.key, [...followed]);
  }
  // A redirect passes its equity on to the target.
  for (const r of records) if (isRedirect(r) && byKey.has(r.finalUrl)) edges.set(r.key, [r.finalUrl]);

  // ---- click depth (BFS over followed links, through redirects) ----
  const depth = new Map<string, number>();
  if (startKey && byKey.has(startKey)) {
    const queue = [startKey];
    depth.set(startKey, 0);
    while (queue.length) {
      const cur = queue.shift()!;
      const d = depth.get(cur)!;
      for (const next of edges.get(cur) ?? []) {
        if (depth.has(next)) continue;
        // A redirect hop is not a click.
        depth.set(next, isRedirect(byKey.get(cur)!) ? d : d + 1);
        queue.push(next);
      }
    }
  }

  const nodes = [...new Set([...records.map((r) => r.key)])].filter((k) => { const r = byKey.get(k)!; return !r.blockedByRobots; });
  const scores = linkScores(nodes, edges);

  const rows: UrlRow[] = records.map((r) => {
    const ins = incoming.get(r.key) ?? [];
    const anchors = new Map<string, number>();
    for (const i of ins) { const t = i.anchor || '(no anchor text)'; anchors.set(t, (anchors.get(t) ?? 0) + 1); }
    const canonicalKey = r.canonical ? opts.key(r.canonical) : null;
    const canonicalised = !!(r.isHtml && canonicalKey && canonicalKey !== r.key);
    let reason: string | null = null;
    if (r.blockedByRobots) reason = 'Blocked by robots.txt';
    else if (r.ms === 0) reason = 'Not crawled';
    else if (isRedirect(r)) reason = 'Redirect';
    else if (isBroken(r)) reason = r.status ? `HTTP ${r.status}` : 'No response';
    else if (r.status < 200 || r.status >= 300) reason = `HTTP ${r.status}`;
    else if (r.error) reason = 'Could not be read';
    else if (r.noindex) reason = 'noindex';
    else if (canonicalised) reason = 'Canonicalised';
    else if (!r.isHtml) reason = 'Not HTML';
    const uniqueFrom = new Set(ins.map((i) => i.from));
    const followFrom = ins.filter((i) => i.follow).length;
    return {
      url: r.key,
      status: r.status,
      statusLabel: statusLabel(r),
      indexable: !reason,
      reason,
      title: r.title,
      depth: depth.get(r.key) ?? null,
      inlinks: ins.length,
      uniqueInlinks: uniqueFrom.size,
      followInlinks: followFrom,
      nofollowInlinks: ins.length - followFrom,
      contentInlinks: ins.filter((i) => i.position === 'content').length,
      outlinks: outCount.get(r.key) ?? 0,
      externalOutlinks: extCount.get(r.key) ?? 0,
      anchors: [...anchors.entries()].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count).slice(0, 8),
      sources: [...uniqueFrom].slice(0, 50),
      linkScore: scores.get(r.key) ?? 0,
      inSitemap: r.inSitemap || !!opts.sitemapKeys?.has(r.key),
      orphan: false,
      redirectTo: isRedirect(r) ? r.finalUrl : null,
      canonical: r.canonical,
      canonicalised,
      wordCount: r.wordCount,
      responseMs: Math.max(0, r.ms),
      soft404: null,
      conflicts: [],
    };
  });
  const rowOf = new Map(rows.map((r) => [r.url, r]));

  // Orphans: known from a sitemap or the URL list, answer 200, but no crawled page links to them.
  const unlinkedSoFar: string[] = [];
  for (const row of rows) {
    const r = byKey.get(row.url)!;
    if (row.url === startKey) continue;
    // After an incomplete crawl, a page that links to it may simply not have been crawled.
    if ((r.inSitemap || r.inList || opts.sitemapKeys?.has(row.url)) && row.uniqueInlinks === 0 && row.status >= 200 && row.status < 300) {
      if (opts.complete) row.orphan = true;
      else unlinkedSoFar.push(row.url);
    }
  }
  // Sitemap URLs the crawl never reached: orphans if the crawl was complete, otherwise unknown.
  const orphans = rows.filter((r) => r.orphan).map((r) => r.url);
  const notReached: string[] = [...unlinkedSoFar];
  if (opts.sitemapKeys) {
    for (const k of opts.sitemapKeys) {
      if (byKey.has(k) || incoming.has(k) || k === startKey) continue;
      // Files listed in a sitemap (KML, images) are not pages.
      if (/\.(kml|xml|jpe?g|png|webp|gif|pdf)$/i.test(new URL(k).pathname)) continue;
      (opts.complete ? orphans : notReached).push(k);
    }
  }

  const indexable = rows.filter((r) => r.indexable);
  const histogram = new Map<string, number>();
  for (const r of indexable) { const d = r.depth === null ? 'Not linked' : r.depth >= 6 ? '6+' : String(r.depth); histogram.set(d, (histogram.get(d) ?? 0) + 1); }
  const order = ['0', '1', '2', '3', '4', '5', '6+', 'Not linked'];

  // ---- duplicates (indexable HTML pages only) ----
  const indexableKeys = new Set(indexable.map((r) => r.url));
  const idx = htmlPages.filter((p) => indexableKeys.has(p.key));
  const norm = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const titles = groupBy(idx.map((p) => [norm(p.title), p.key]));
  const descriptions = groupBy(idx.map((p) => [norm(p.metaDescription), p.key]));
  const h1s = groupBy(idx.map((p) => [norm(p.h1[0]), p.key]));
  const exact = groupBy(idx.filter((p) => p.wordCount >= 20).map((p) => [p.contentHash ?? '', p.key]));
  const exactSet = new Set(exact.flatMap((g) => g.urls.slice(1)));

  // Near duplicates: MinHash + LSH (16 bands of 4 rows), then the estimate checks each candidate pair.
  const threshold = opts.nearThreshold ?? 0.85;
  const withSig = idx.filter((p) => p.minhash && p.minhash.length === MINHASH_SIZE && p.wordCount >= 50 && !exactSet.has(p.key));
  const buckets = new Map<string, number[]>();
  withSig.forEach((p, i) => {
    for (let b = 0; b < 16; b++) {
      const k = `${b}:${p.minhash!.slice(b * 4, b * 4 + 4).join(',')}`;
      const list = buckets.get(k) ?? [];
      list.push(i);
      buckets.set(k, list);
    }
  });
  const pairs = new Set<string>();
  const near: NearDuplicate[] = [];
  for (const list of buckets.values()) {
    if (list.length < 2 || list.length > 200) continue;
    for (let x = 0; x < list.length; x++) for (let y = x + 1; y < list.length; y++) {
      const id = `${list[x]}-${list[y]}`;
      if (pairs.has(id)) continue;
      pairs.add(id);
      const a = withSig[list[x]], b = withSig[list[y]];
      if (a.contentHash && a.contentHash === b.contentHash) continue;
      const sim = similarity(a.minhash!, b.minhash!);
      if (sim >= threshold) near.push({ a: a.key, b: b.key, similarity: Math.round(sim * 100) / 100 });
    }
  }
  near.sort((a, b) => b.similarity - a.similarity);
  // Clusters of near duplicates (union-find).
  const parent = new Map<string, string>();
  const find = (u: string): string => { const p = parent.get(u) ?? u; if (p === u) return u; const root = find(p); parent.set(u, root); return root; };
  for (const { a, b } of near) parent.set(find(a), find(b));
  const nearGroups = groupBy(near.flatMap(({ a, b }) => [a, b]).filter((u, i, all) => all.indexOf(u) === i).map((u) => [find(u), u]));

  // Paragraphs repeated on several pages: template text, or copied service descriptions.
  const blockPages = new Map<string, { text: string; urls: Set<string> }>();
  for (const p of idx) for (const b of p.blocks) {
    const e = blockPages.get(b.h) ?? { text: b.text, urls: new Set<string>() };
    e.urls.add(p.key);
    blockPages.set(b.h, e);
  }
  // Text on more than half of all pages (10+) is site-wide template text, not page content.
  const templateLimit = idx.length >= 10 ? idx.length / 2 : Infinity;
  const repeatedBlocks = [...blockPages.values()].filter((e) => e.urls.size >= 2 && e.urls.size <= templateLimit).map((e) => ({ text: e.text, urls: [...e.urls] })).sort((a, b) => b.urls.length - a.urls.length).slice(0, 100);

  // URL variants: the same path with different parameters, or differing only in case or a trailing slash.
  const variants = new Map<string, Set<string>>();
  const shapes = new Map<string, Set<string>>();
  for (const raw of [...rawInternal, ...records.map((r) => r.key)]) {
    let u: URL;
    try { u = new URL(raw); } catch { continue; }
    u.hash = '';
    if (u.search) {
      const path = u.origin + u.pathname;
      const set = variants.get(path) ?? new Set<string>();
      set.add(u.href);
      variants.set(path, set);
    }
    const shape = (u.origin + u.pathname).toLowerCase().replace(/\/+$/, '') + u.search;
    const set = shapes.get(shape) ?? new Set<string>();
    set.add(u.origin + u.pathname + u.search);
    shapes.set(shape, set);
  }
  const paramVariants = [...variants.entries()].map(([path, set]) => ({ path, variants: [...set].slice(0, 30) })).sort((a, b) => b.variants.length - a.variants.length).slice(0, 200);
  const caseOrSlashVariants = [...shapes.entries()].filter(([, set]) => set.size > 1).map(([path, set]) => ({ path, variants: [...set] })).slice(0, 200);

  // Possible cannibalisation: indexable pages whose title and H1 share most of their topic words.
  const topic = idx.map((p) => ({ url: p.key, title: p.title ?? '', words: tokens(`${p.title ?? ''} ${p.h1[0] ?? ''}`) })).filter((t) => t.words.size >= 2);
  const cannibalisation: Cannibalisation[] = [];
  const taken = new Set<string>();
  for (let i = 0; i < topic.length && cannibalisation.length < 100; i++) {
    if (taken.has(topic[i].url)) continue;
    const group = [topic[i]];
    let shared = new Set(topic[i].words);
    for (let j = i + 1; j < topic.length; j++) {
      if (taken.has(topic[j].url)) continue;
      const inter = [...shared].filter((w) => topic[j].words.has(w));
      const union = new Set([...topic[i].words, ...topic[j].words]);
      if (inter.length >= 2 && inter.length / union.size >= 0.6) {
        group.push(topic[j]);
        shared = new Set(inter);
      }
    }
    if (group.length < 2) continue;
    group.forEach((g) => taken.add(g.url));
    cannibalisation.push({ urls: group.map((g) => g.url), shared: [...shared], titles: group.map((g) => g.title) });
  }

  const singleLink = rows.filter((r) => r.indexable && r.url !== startKey && r.uniqueInlinks === 1).map((r) => r.url);

  // ---- indexability: soft 404s ----
  const probe = opts.probe ?? null;
  const probeKey = probe ? opts.key(probe.finalUrl) : null;
  let verdict: ProbeVerdict = 'unverified';
  if (probe) {
    if (probe.status === 404 || probe.status === 410) verdict = 'ok';
    else if (probe.status >= 200 && probe.status < 300 && probe.redirects > 0 && probeKey === startKey) verdict = 'redirect-home';
    else if (probe.status >= 200 && probe.status < 300) verdict = probe.redirects > 0 ? 'redirect' : 'soft-200';
    else if (probe.status >= 400) verdict = 'ok';
    else verdict = probe.error ? 'error' : 'unverified';
  }
  const words = htmlPages.map((p) => p.wordCount).sort((x, y) => x - y);
  const medianWords = words.length ? words[Math.floor(words.length / 2)] : 0;
  const soft404: { url: string; signal: string }[] = [];
  for (const p of htmlPages) {
    const row = rowOf.get(p.key)!;
    if (p.error || row.reason === 'noindex' || row.canonicalised) continue;
    let signal: string | null = null;
    if (p.directives?.notFoundText) signal = `"Not found" wording in the title or H1: "${p.directives.notFoundText}"`;
    else if (probe && verdict !== 'ok' && probe.contentHash && p.contentHash === probe.contentHash) signal = "Same content as the site's answer to a missing page";
    else if (probe && verdict !== 'ok' && probe.minhash && p.minhash && probe.minhash.length === p.minhash.length && similarity(probe.minhash, p.minhash) >= 0.9) signal = "Nearly the same content as the site's answer to a missing page";
    else if (p.wordCount < 20 && medianWords >= 100) signal = `Almost no content (${p.wordCount} words; the site's median is ${medianWords})`;
    if (signal) { row.soft404 = signal; soft404.push({ url: p.key, signal }); }
  }
  const toHome = records.filter((r) => {
    if (!isRedirect(r) || r.key === startKey) return false;
    const end = answer(r);
    if (!end || end.key !== startKey) return false;
    try { return !HOME_LIKE.test(new URL(r.key).pathname); } catch { return false; }
  }).map((r) => ({ url: r.key, status: r.status }));

  // ---- indexability: conflicting signals ----
  const conflicts: Conflict[] = [];
  const conflict = (url: string, kind: ConflictKind, detail: string) => { conflicts.push({ url, kind, detail }); rowOf.get(url)?.conflicts.push(detail); };
  for (const r of records) {
    const row = rowOf.get(r.key)!;
    const listed = row.inSitemap;
    if (r.blockedByRobots) {
      if (listed) conflict(r.key, 'sitemap', 'In the sitemap but blocked by robots.txt');
      continue;
    }
    if (r.ms === 0) continue;
    if (listed && isRedirect(r)) conflict(r.key, 'sitemap', 'In the sitemap but redirects');
    else if (listed && isBroken(r)) conflict(r.key, 'sitemap', `In the sitemap but answers HTTP ${r.status || 'error'}`);
    if (!(r.isHtml && r.status >= 200 && r.status < 300)) continue;
    const d = r.directives;
    const meta = robotsTokens(d?.metaRobots ?? []);
    const header = robotsTokens(d?.headerRobots ?? []);
    if (contradicts(meta)) conflict(r.key, 'robots', 'Meta robots says both index and noindex (Google applies noindex)');
    if (((meta.has('noindex') || meta.has('none')) && (header.has('index') || header.has('all'))) || ((header.has('noindex') || header.has('none')) && (meta.has('index') || meta.has('all')))) conflict(r.key, 'robots', 'Meta robots and the X-Robots-Tag header disagree about indexing');
    if (meta.has('follow') && meta.has('nofollow')) conflict(r.key, 'robots', 'Meta robots says both follow and nofollow');
    if (r.noindex && row.canonicalised) conflict(r.key, 'robots', `noindex together with a canonical to another URL (${r.canonical})`);
    if (listed && r.noindex) conflict(r.key, 'sitemap', 'In the sitemap but noindex');
    if (listed && row.canonicalised) conflict(r.key, 'sitemap', 'In the sitemap but canonicalised to another URL');
    const canon = (d?.canonicals ?? []).map((u) => opts.key(u) ?? u);
    if (new Set(canon).size > 1) conflict(r.key, 'canonical', `${new Set(canon).size} different canonical URLs: ${[...new Set(canon)].join(', ')}`);
    if (d?.canonicalInBody) conflict(r.key, 'canonical', 'Canonical tag in <body>, where Google ignores it');
    if (row.canonicalised && r.canonical) {
      const target = resolve(r.canonical);
      if (target?.blockedByRobots) conflict(r.key, 'canonical', 'Canonical points to a URL blocked by robots.txt');
      else if (target && isRedirect(target)) conflict(r.key, 'canonical', `Canonical points to a redirect (to ${target.finalUrl})`);
      else if (target && isBroken(target)) conflict(r.key, 'canonical', `Canonical points to an HTTP ${target.status || 'error'} page`);
      else if (target?.noindex) conflict(r.key, 'canonical', 'Canonical points to a noindex page');
      else if (target?.canonical && opts.key(target.canonical) !== target.key && opts.key(target.canonical) !== r.key) conflict(r.key, 'canonical', `Canonical chain: the target's canonical is ${target.canonical}`);
      if (PAGINATED.test(r.key) && !PAGINATED.test(r.canonical)) conflict(r.key, 'canonical', 'Paginated page with a canonical to the first page (Google recommends a self-canonical)');
    }
    if (d?.metaRefresh !== null && d?.metaRefresh !== undefined) conflict(r.key, 'refresh', d.metaRefresh ? `Meta refresh redirect to ${d.metaRefresh}` : 'Meta refresh reloads the page');
  }

  const breakdown = new Map<string, number>();
  for (const r of rows) { const l = r.indexable ? (r.soft404 ? 'Indexable, but looks like a soft 404' : 'Indexable') : r.reason!.startsWith('HTTP') ? (r.status >= 500 ? 'Server error (5xx)' : r.status >= 400 ? 'Client error (4xx)' : r.reason!) : r.reason!; breakdown.set(l, (breakdown.get(l) ?? 0) + 1); }

  // ---- orphan candidates: indexable pages that links barely reach ----
  const indexableSet = new Set(rows.filter((r) => r.indexable).map((r) => r.url));
  const orphanCandidates: OrphanCandidate[] = [];
  for (const row of rows) {
    if (!row.indexable || row.url === startKey) continue;
    const ins = incoming.get(row.url) ?? [];
    if (row.orphan) orphanCandidates.push({ url: row.url, why: 'No internal links (listed in the sitemap or URL list)' });
    else if (!ins.length) { if (opts.complete && !unlinkedSoFar.includes(row.url)) orphanCandidates.push({ url: row.url, why: 'Reached only through a redirect or canonical, not a link' }); }
    else if (!ins.some((i) => i.follow)) orphanCandidates.push({ url: row.url, why: 'Linked only with nofollow' });
    else if (!ins.some((i) => indexableSet.has(i.from))) orphanCandidates.push({ url: row.url, why: 'Linked only from pages that are not indexable' });
    else if (!PAGINATED.test(row.url) && ins.every((i) => PAGINATED.test(i.from))) orphanCandidates.push({ url: row.url, why: 'Linked only from paginated listing pages (page 2 and later)' });
  }

  // ---- anchors ----
  const anchorUse = new Map<string, { text: string; links: number; targets: Set<string> }>();
  const onlyGeneric: string[] = [];
  for (const [target, ins] of incoming) {
    const t = answer(byKey.get(target) ?? null)?.key ?? target;
    let meaningful = false;
    for (const i of ins) {
      if (isGenericAnchor(i.anchor)) continue;
      meaningful = true;
      const text = i.anchor.replace(/^\[image\]\s*/, '').trim();
      const k = text.toLowerCase().replace(/\s+/g, ' ').replace(/[\s→›»>|·-]+$/, '');
      const e = anchorUse.get(k) ?? { text, links: 0, targets: new Set<string>() };
      e.links++;
      e.targets.add(t);
      anchorUse.set(k, e);
    }
    if (!meaningful && ins.length && indexableSet.has(target) && target !== startKey) onlyGeneric.push(target);
  }
  const uses = [...anchorUse.values()].map((e) => ({ text: e.text, links: e.links, targets: [...e.targets] }));
  const topAnchors = [...uses].sort((a, b) => b.links - a.links).slice(0, 300);
  // A label used for many different pages ("Gallery", "View tour") is interface text, not a keyword anchor.
  // Language versions of one page (/kontakt/ and /en/contact/) are not competing pages:
  // count targets per language folder.
  const langOf = (u: string) => { try { const seg = new URL(u).pathname.split('/')[1] ?? ''; return /^[a-z]{2}(?:[-_][a-z]{2,4})?$/i.test(seg) ? seg.toLowerCase() : ''; } catch { return ''; } };
  const competing = (targets: string[]) => { const n = new Map<string, number>(); for (const t of targets) n.set(langOf(t), (n.get(langOf(t)) ?? 0) + 1); return Math.max(...n.values()) > 1; };
  const sharedAnchors = uses.filter((u) => u.targets.length > 1 && u.targets.length <= 8 && u.text.length >= 4 && !UI_LABEL.test(u.text) && competing(u.targets))
    .sort((a, b) => b.links - a.links || b.targets.length - a.targets.length).slice(0, 200);

  // ---- link graph by site section ----
  const startHost = (() => { try { return new URL(opts.startUrl).host.replace(/^www\./, ''); } catch { return ''; } })();
  const sectionOf = (u: string) => {
    try {
      const x = new URL(u);
      const host = x.host.replace(/^www\./, '');
      const seg = x.pathname.split('/').filter(Boolean)[0];
      const sec = seg && x.pathname.split('/').filter(Boolean).length > 1 ? `/${seg}/` : seg ? 'Top-level pages' : '/';
      return host === startHost ? sec : `${host}${sec === '/' ? '' : sec}`;
    } catch { return 'other'; }
  };
  const secStats = new Map<string, { pages: number; indexable: number; depthSum: number; depthN: number; inOther: number }>();
  for (const r of rows) {
    if (!(r.status >= 200 && r.status < 300)) continue;
    const sec = sectionOf(r.url);
    const e = secStats.get(sec) ?? { pages: 0, indexable: 0, depthSum: 0, depthN: 0, inOther: 0 };
    e.pages++;
    if (r.indexable) e.indexable++;
    if (r.depth !== null) { e.depthSum += r.depth; e.depthN++; }
    secStats.set(sec, e);
  }
  const matrixMap = new Map<string, number>();
  for (const [from, outs] of edges) {
    if (!byKey.get(from)?.isHtml) continue;
    const fs = sectionOf(from);
    for (const to of outs) {
      const ts = sectionOf(to);
      const k = `${fs}\u0000${ts}`;
      matrixMap.set(k, (matrixMap.get(k) ?? 0) + 1);
      if (fs !== ts && secStats.has(ts)) secStats.get(ts)!.inOther++;
    }
  }
  const sections = [...secStats.entries()].map(([section, e]) => ({ section, pages: e.pages, indexable: e.indexable, avgDepth: e.depthN ? Math.round((e.depthSum / e.depthN) * 10) / 10 : null, inlinksFromOtherSections: e.inOther }))
    .sort((a, b) => b.pages - a.pages).slice(0, 40);
  const shown = new Set(sections.map((x) => x.section));
  const matrix = [...matrixMap.entries()].map(([k, links]) => { const [from, to] = k.split('\u0000'); return { from, to, links }; })
    .filter((m) => shown.has(m.from) && shown.has(m.to)).sort((a, b) => b.links - a.links);

  return {
    rows,
    internal: {
      pages: htmlPages.length,
      orphans,
      notReached,
      deepPages: rows.filter((r) => r.indexable && r.depth !== null && r.depth > 3).map((r) => r.url),
      singleLinkPages: singleLink,
      unreachable: rows.filter((r) => r.indexable && r.depth === null && r.url !== startKey).map((r) => r.url),
      ...problems,
      depthHistogram: order.filter((d) => histogram.has(d)).map((d) => ({ depth: d, count: histogram.get(d)! })),
      orphanCandidates,
    },
    indexability: {
      breakdown: [...breakdown.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
      soft404,
      toHome,
      probe: probe ? { verdict, url: probe.url, status: probe.status, finalUrl: probe.finalUrl } : null,
      conflicts,
    },
    graph: { sections, matrix },
    anchors: { top: topAnchors, shared: sharedAnchors, onlyGeneric },
    duplicates: { titles, descriptions, h1s, exact, near, nearGroups, repeatedBlocks, paramVariants, caseOrSlashVariants, cannibalisation },
  };
}
