// lib/crawl/duplicates.ts
// Exact and near-duplicate content across a crawl. Pure functions: they run in
// a Web Worker in the browser (dupWorker.ts) and directly in tests.
//
// 1. Exact duplicates: same hash of the whole main content.
// 2. Text shared verbatim by many pages of a section (theme text, booking
//    conditions, specification tables) is set aside, so identical templates
//    with different main content are not reported as duplicates.
// 3. Candidates: MinHash (128 hashes) with locality-sensitive hashing
//    (32 bands of 4 rows). No bucket is skipped, whatever its size.
// 4. Verification: every candidate pair is scored with the exact Jaccard
//    similarity of the two pages' 5-word shingle sets; only when the
//    verification budget is used up is the MinHash estimate kept, and the
//    result says so.
import { fnv1a, jaccard, minhashOfSet, normaliseText, shingleSet, PASSAGE_WORDS } from './hash';
import type { ContentPassage } from './types';

export interface DupInputPage {
  url: string;
  title: string | null;
  wordCount: number;
  contentHash: string | null;
  passages?: ContentPassage[];
  passagesTruncated?: boolean;
}

export interface DupOptions {
  /** Lowest similarity kept (the threshold control goes from here to 100 %). */
  minThreshold?: number;
  /** Pairs stored individually; beyond this they are counted and their URLs kept. */
  maxPairs?: number;
  /** Candidate pairs verified with the exact Jaccard similarity. */
  maxVerify?: number;
  /** Words of compared (non-template) text a page needs to be compared. */
  minWords?: number;
}

export interface DupPair {
  a: string;
  b: string;
  /** 0..1, three decimals. */
  similarity: number;
  /** exact: the same main content; near: similar compared text. */
  kind: 'exact' | 'near';
  /** exact: Jaccard of the full shingle sets; estimate: MinHash estimate (budget used up). */
  method: 'exact' | 'estimate';
}

export interface PageDupInfo {
  words: number;
  /** Words compared after shared template text was set aside. */
  comparedWords: number;
  templateWords: number;
  truncated: boolean;
  compared: boolean;
  reason?: string;
  /** Representative of the page's exact-duplicate group, when it has one. */
  exactOf?: string;
}

export type SharedKind = 'template' | 'spec' | 'legal' | 'content';
export interface SharedPassage { text: string; key: string; kind: SharedKind; urls: string[] }

export interface ContentDuplicates {
  pairs: DupPair[];
  exactGroups: { urls: string[] }[];
  pages: Record<string, PageDupInfo>;
  /** Passages found verbatim on two or more pages, classified. */
  shared: SharedPassage[];
  /** Keys of passages set aside as template text (see passageKey). */
  boilerplate: string[];
  stats: {
    pages: number;
    compared: number;
    candidates: number;
    verified: number;
    estimated: number;
    /** LSH buckets with more than 200 pages: compared in full, not skipped. */
    oversizedBuckets: number;
    largestBucket: number;
    pairsBeyondLimit: number;
    /** URLs that appear only in pairs beyond the storage limit. */
    urlsBeyondLimit: string[];
    /** Pair counts per whole percent, index 0 = 60 %, 40 = 100 %. */
    histogram: number[];
  };
  /** Union-find parents of pairs beyond the storage limit, per 5 % step from minThreshold. */
  beyond: { step: number; parent: Record<string, string> }[];
  limits: Required<DupOptions> & { passageWords: number };
  notes: string[];
}

const DEFAULTS: Required<DupOptions> = { minThreshold: 0.6, maxPairs: 250_000, maxVerify: 500_000, minWords: 50 };
const BANDS = 32;
const ROWS = 4;
const SIG = BANDS * ROWS;
const BIG_BUCKET = 200;

/** Booking, payment, shipping, returns, privacy and legal wording in the supported languages. */
const LEGAL = /\b(terms|conditions|cancellation|booking|refund|payment|deposit|privacy|cookies?|shipping|delivery|returns?|warranty|disclaimer|liability|agb|stornierung|widerruf|datenschutz|haftung|versand|rückgabe|zahlung|condiciones|cancelaci[oó]n|reserva|env[ií]o|devoluci[oó]n|pago|privacidad|termos|condi[cç][oõ]es|cancelamento|devolu[cç][aã]o|pagamento)\b|услови|отмен|бронир|доставк|возврат|оплат|конфиденциальн|умов|скасуван|бронюван|поверненн|წესები|პირობები|გაუქმება|დაჯავშნ|გადახდ/i;

/** Stable key of a passage's normalised text. */
export const passageKey = (text: string) => fnv1a(normaliseText(text)).toString(36);

/** Site section of a URL: the first folder, or the first two when the first is a language. */
export function sectionOf(url: string): string {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    if (parts.length <= 1) return '/';
    if (/^[a-z]{2}(?:[-_][a-z]{2,4})?$/i.test(parts[0])) return parts.length > 2 ? `/${parts[0]}/${parts[1]}/` : `/${parts[0]}/`;
    return `/${parts[0]}/`;
  } catch { return '/'; }
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

function sigSimilarity(a: Uint32Array, b: Uint32Array): number {
  let same = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === b[i]) same++;
  return same / a.length;
}

export function analyseDuplicates(input: DupInputPage[], options: DupOptions = {}): ContentDuplicates {
  const opt = { ...DEFAULTS, ...options };
  const minT = Math.min(1, Math.max(0, opt.minThreshold));
  const pages: Record<string, PageDupInfo> = {};
  const notes: string[] = [];

  // ---- exact duplicates (whole main content) ----
  const byHash = new Map<string, string[]>();
  for (const p of input) {
    if (!p.contentHash || p.wordCount < 20) continue;
    const list = byHash.get(p.contentHash) ?? [];
    list.push(p.url);
    byHash.set(p.contentHash, list);
  }
  const exactGroups = [...byHash.values()].filter((g) => g.length > 1).map((urls) => ({ urls }));
  const repOf = new Map<string, string>();
  const membersOf = new Map<string, string[]>();
  for (const g of exactGroups) { for (const u of g.urls) repOf.set(u, g.urls[0]); membersOf.set(g.urls[0], g.urls); }

  // ---- passages shared verbatim across pages ----
  const sectionSize = new Map<string, number>();
  for (const p of input) sectionSize.set(sectionOf(p.url), (sectionSize.get(sectionOf(p.url)) ?? 0) + 1);
  const occ = new Map<string, { text: string; urls: Set<string>; tags: Set<string>; words: number }>();
  for (const p of input) {
    for (const ps of p.passages ?? []) {
      if (ps.k === 'teaser') continue;
      const k = passageKey(ps.t);
      const e = occ.get(k) ?? { text: ps.t, urls: new Set<string>(), tags: new Set<string>(), words: ps.t.split(' ').length };
      e.urls.add(p.url);
      e.tags.add(ps.k ?? 'content');
      occ.set(k, e);
    }
  }
  const boilerplate = new Set<string>();
  const shared: SharedPassage[] = [];
  const total = input.length;
  for (const [key, e] of occ) {
    const n = e.urls.size;
    if (n < 2) continue;
    const bySection = new Map<string, number>();
    for (const u of e.urls) bySection.set(sectionOf(u), (bySection.get(sectionOf(u)) ?? 0) + 1);
    const sectionShare = Math.max(...[...bySection].map(([s, c]) => ((sectionSize.get(s) ?? 0) >= 4 ? c / sectionSize.get(s)! : 0)));
    const frequent = n >= 3 && (sectionShare >= 0.5 || (total >= 6 && n / total >= 0.3));
    // Repetition is evidence of duplication, not of boilerplate. Require explicit
    // markup evidence in every occurrence; never erase substantive shared prose.
    const tagged = (tag: string) => e.tags.size === 1 && e.tags.has(tag);
    const kind: SharedKind = tagged('spec') && e.words <= 40 ? 'spec'
      : tagged('legal') && LEGAL.test(e.text) && e.words <= 200 ? 'legal'
      : tagged('template') && frequent && e.words <= 100 ? 'template' : 'content';
    if (kind !== 'content') boilerplate.add(key);
    if (e.words >= 8) shared.push({ text: e.text.slice(0, 400), key, kind, urls: [...e.urls] });
  }
  shared.sort((x, y) => y.urls.length - x.urls.length);

  // ---- the text each page is compared on ----
  type Doc = { url: string; set: Uint32Array; sig: Uint32Array };
  const docs: Doc[] = [];
  let truncatedPages = 0;
  for (const p of input) {
    const ps = p.passages ?? [];
    const teaserWords = ps.filter((x) => x.k === 'teaser').reduce((n, x) => n + x.t.split(' ').length, 0);
    const allWords = ps.reduce((n, x) => n + x.t.split(' ').length, 0);
    // A page whose own text sits in a "card" element is not a listing of teasers.
    const keepTeasers = allWords > 0 && teaserWords / allWords > 0.6;
    const kept: string[] = [];
    let templateWords = 0;
    for (const x of ps) {
      if (x.k === 'teaser' && !keepTeasers) continue;
      if (boilerplate.has(passageKey(x.t))) { templateWords += x.t.split(' ').length; continue; }
      kept.push(normaliseText(x.t));
    }
    const text = kept.join(' ').trim();
    const comparedWords = text ? text.split(' ').length : 0;
    if (p.passagesTruncated) truncatedPages++;
    const info: PageDupInfo = { words: p.wordCount, comparedWords, templateWords, truncated: !!p.passagesTruncated, compared: false, ...(repOf.has(p.url) && repOf.get(p.url) !== p.url ? { exactOf: repOf.get(p.url) } : {}) };
    pages[p.url] = info;
    if (!p.passages) { info.reason = 'No main-content text was recorded'; continue; }
    if (comparedWords < opt.minWords) { info.reason = templateWords > 0 ? `Only ${comparedWords} words left after setting aside ${templateWords} words of shared template text` : `Only ${comparedWords} words of main content`; continue; }
    info.compared = true;
    // Copies of a page with the same main content are compared once, through their representative.
    if (repOf.has(p.url) && repOf.get(p.url) !== p.url) continue;
    const set = shingleSet(text);
    if (!set.length) { info.compared = false; info.reason = 'Too short to compare'; continue; }
    docs.push({ url: p.url, set, sig: minhashOfSet(set, SIG) });
  }

  // ---- pair bookkeeping ----
  const pairs: DupPair[] = [];
  const histogram = new Array<number>(41).fill(0);
  const steps = Array.from({ length: Math.floor((1 - minT) * 20 + 1e-9) + 1 }, (_, i) => round3(minT + i * 0.05));
  const beyond = steps.map((step) => ({ step, parent: {} as Record<string, string> }));
  const find = (parent: Record<string, string>, u: string): string => { let r = u; while (parent[r] && parent[r] !== r) r = parent[r]; let c = u; while (parent[c] && parent[c] !== r) { const n = parent[c]; parent[c] = r; c = n; } return r; };
  const urlsBeyond = new Set<string>();
  const stored = new Set<string>();
  let pairsBeyondLimit = 0;
  const emit = (a: string, b: string, similarity: number, kind: DupPair['kind'], method: DupPair['method']) => {
    histogram[Math.min(40, Math.max(0, Math.floor(similarity * 100 + 1e-9) - 60))]++;
    if (pairs.length < opt.maxPairs) { pairs.push({ a, b, similarity, kind, method }); stored.add(a); stored.add(b); return; }
    pairsBeyondLimit++;
    urlsBeyond.add(a); urlsBeyond.add(b);
    for (const s of beyond) if (similarity + 1e-9 >= s.step) { const ra = find(s.parent, a), rb = find(s.parent, b); s.parent[a] ??= a; s.parent[b] ??= b; if (ra !== rb) s.parent[ra] = rb; }
  };
  for (const g of exactGroups) for (let x = 0; x < g.urls.length; x++) for (let y = x + 1; y < g.urls.length; y++) emit(g.urls[x], g.urls[y], 1, 'exact', 'exact');

  // ---- candidates (LSH) and verification ----
  const buckets = new Map<string, number[]>();
  docs.forEach((d, i) => {
    for (let b = 0; b < BANDS; b++) {
      const o = b * ROWS;
      const k = `${b}:${d.sig[o]},${d.sig[o + 1]},${d.sig[o + 2]},${d.sig[o + 3]}`;
      const list = buckets.get(k);
      if (list) list.push(i); else buckets.set(k, [i]);
    }
  });
  let oversizedBuckets = 0, largestBucket = 0;
  const bucketsOf: number[][][] = docs.map(() => []);
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    if (list.length > BIG_BUCKET) oversizedBuckets++;
    largestBucket = Math.max(largestBucket, list.length);
    for (const i of list) bucketsOf[i].push(list);
  }
  let candidates = 0, verified = 0, estimated = 0;
  const margin = 0.12;
  for (let i = 0; i < docs.length; i++) {
    const seen = new Set<number>();
    for (const list of bucketsOf[i]) for (const j of list) if (j > i) seen.add(j);
    for (const j of seen) {
      candidates++;
      const est = sigSimilarity(docs[i].sig, docs[j].sig);
      if (est < minT - margin) continue;
      let sim: number, method: DupPair['method'];
      if (verified < opt.maxVerify) { sim = jaccard(docs[i].set, docs[j].set); method = 'exact'; verified++; } else { sim = est; method = 'estimate'; estimated++; }
      if (sim + 1e-9 < minT) continue;
      sim = round3(sim);
      const as = membersOf.get(docs[i].url) ?? [docs[i].url];
      const bs = membersOf.get(docs[j].url) ?? [docs[j].url];
      for (const a of as) for (const b of bs) emit(a, b, sim, 'near', method);
    }
  }
  pairs.sort((x, y) => y.similarity - x.similarity || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));

  const compared = Object.values(pages).filter((p) => p.compared).length;
  const skipped = total - compared;
  notes.push('Boilerplate exclusion requires repeated, structurally marked template, legal or specification text. Repetition alone never excludes main content.');
  if (skipped) notes.push(`${skipped} of ${total} pages were not compared for near duplicates (too little main content of their own); see the coverage list.`);
  if (truncatedPages) notes.push(`${truncatedPages} long page${truncatedPages === 1 ? ' was' : 's were'} compared on their first ${PASSAGE_WORDS} words of main content.`);
  if (estimated) notes.push(`${estimated.toLocaleString('en')} candidate pairs were scored with the MinHash estimate (about ±5 %) because the exact-comparison budget of ${opt.maxVerify.toLocaleString('en')} pairs was used up.`);
  if (pairsBeyondLimit) notes.push(`${pairsBeyondLimit.toLocaleString('en')} pairs beyond the first ${opt.maxPairs.toLocaleString('en')} are counted and their pages listed, but not stored one by one.`);
  if (oversizedBuckets) notes.push(`${oversizedBuckets} large group${oversizedBuckets === 1 ? '' : 's'} of similar pages (up to ${largestBucket} pages) were compared in full.`);

  return {
    pairs,
    exactGroups,
    pages,
    shared,
    boilerplate: [...boilerplate],
    stats: { pages: total, compared, candidates, verified, estimated, oversizedBuckets, largestBucket, pairsBeyondLimit, urlsBeyondLimit: [...urlsBeyond].filter((u) => !stored.has(u)), histogram },
    beyond,
    limits: { ...opt, minThreshold: minT, passageWords: PASSAGE_WORDS },
    notes,
  };
}

/** Pairs at or above a threshold (0..1). */
export function pairsAt(r: ContentDuplicates, threshold: number): DupPair[] {
  return r.pairs.filter((p) => p.similarity + 1e-9 >= threshold);
}

/** All pairs at or above a threshold, including those beyond the storage limit. */
export function pairCountAt(r: ContentDuplicates, threshold: number): number {
  const from = Math.max(0, Math.ceil(threshold * 100 - 1e-9) - 60);
  return r.stats.histogram.slice(from).reduce((n, x) => n + x, 0);
}

export interface DupCluster { id: number; urls: string[]; pairs: number; maxSimilarity: number; minSimilarity: number; exact: string[][] }

/** Groups of pages linked by pairs at or above the threshold (and exact copies). */
export function clustersAt(r: ContentDuplicates, threshold: number): DupCluster[] {
  const parent = new Map<string, string>();
  const find = (u: string): string => { let x = u; while (parent.has(x) && parent.get(x) !== x) x = parent.get(x)!; parent.set(u, x); return x; };
  const union = (a: string, b: string) => { if (!parent.has(a)) parent.set(a, a); if (!parent.has(b)) parent.set(b, b); const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  const list = pairsAt(r, threshold);
  for (const p of list) union(p.a, p.b);
  // Pairs beyond the storage limit, at the nearest lower 5 % step.
  const step = [...r.beyond].reverse().find((s) => s.step <= threshold + 1e-9);
  if (step) for (const u of Object.keys(step.parent)) { let root = u; while (step.parent[root] && step.parent[root] !== root) root = step.parent[root]; union(u, root); }
  const groups = new Map<string, DupCluster>();
  for (const u of parent.keys()) {
    const root = find(u);
    const g = groups.get(root) ?? { id: 0, urls: [], pairs: 0, maxSimilarity: 0, minSimilarity: 1, exact: [] };
    g.urls.push(u);
    groups.set(root, g);
  }
  for (const p of list) { const g = groups.get(find(p.a))!; g.pairs++; g.maxSimilarity = Math.max(g.maxSimilarity, p.similarity); g.minSimilarity = Math.min(g.minSimilarity, p.similarity); }
  const out = [...groups.values()].filter((g) => g.urls.length > 1);
  for (const g of out) {
    const inGroup = new Set(g.urls);
    g.exact = r.exactGroups.map((e) => e.urls.filter((u) => inGroup.has(u))).filter((e) => e.length > 1);
    g.urls.sort();
  }
  out.sort((x, y) => y.urls.length - x.urls.length || y.maxSimilarity - x.maxSimilarity);
  out.forEach((g, i) => { g.id = i + 1; });
  return out;
}

export type PassageRow = { a?: string; b?: string; status: 'same' | 'similar' | 'only-a' | 'only-b' | 'template'; similarity?: number };

const wordSet = (t: string) => new Set(normaliseText(t).split(' ').filter((w) => w.length > 1));

/** Aligns the passages of two pages for a side-by-side view. */
export function comparePassages(a: ContentPassage[], b: ContentPassage[], boilerplate: Set<string>): PassageRow[] {
  const rows: PassageRow[] = [];
  const bKeys = b.map((p) => passageKey(p.t));
  const bWords = b.map((p) => wordSet(p.t));
  const used = new Set<number>();
  for (const pa of a) {
    const ka = passageKey(pa.t);
    if (boilerplate.has(ka)) {
      const j = bKeys.findIndex((k, i) => k === ka && !used.has(i));
      if (j >= 0) used.add(j);
      rows.push({ a: pa.t, b: j >= 0 ? b[j].t : undefined, status: 'template' });
      continue;
    }
    const same = bKeys.findIndex((k, i) => k === ka && !used.has(i));
    if (same >= 0) { used.add(same); rows.push({ a: pa.t, b: b[same].t, status: 'same', similarity: 1 }); continue; }
    const wa = wordSet(pa.t);
    let best = -1, bestSim = 0;
    if (wa.size >= 3) {
      bWords.forEach((wb, i) => {
        if (used.has(i) || wb.size < 3) return;
        let inter = 0;
        for (const w of wa) if (wb.has(w)) inter++;
        const s = inter / (wa.size + wb.size - inter);
        if (s > bestSim) { bestSim = s; best = i; }
      });
    }
    if (best >= 0 && bestSim >= 0.5) { used.add(best); rows.push({ a: pa.t, b: b[best].t, status: 'similar', similarity: Math.round(bestSim * 100) / 100 }); }
    else rows.push({ a: pa.t, status: 'only-a' });
  }
  b.forEach((pb, i) => { if (!used.has(i)) rows.push({ b: pb.t, status: boilerplate.has(bKeys[i]) ? 'template' : 'only-b' }); });
  return rows;
}
