// lib/crawl/dupExport.ts
// Every duplicate match as CSV rows or JSON, for the dedicated exports.
import { clustersAt, pairCountAt, pairsAt, type ContentDuplicates } from './duplicates';
import type { UrlRow } from './analyze';

export type PairStatus = 'issue' | 'canonical' | 'not-indexable';

/** Whether a pair is a problem to fix: both pages indexable and neither pointing to the other. */
export function pairStatus(a: UrlRow | undefined, b: UrlRow | undefined): PairStatus {
  if (!a || !b) return 'not-indexable';
  if (a.canonicalised || b.canonicalised) return 'canonical';
  if (!a.indexable || !b.indexable) return 'not-indexable';
  return 'issue';
}
export const PAIR_STATUS_LABEL: Record<PairStatus, string> = { issue: 'Both indexable: to fix', canonical: 'Handled by a canonical', 'not-indexable': 'Not both indexable' };

const indexLabel = (r: UrlRow | undefined) => (!r ? 'Not crawled' : r.indexable ? 'Indexable' : r.reason ?? 'Not indexable');

export function duplicateRows(dup: ContentDuplicates, rows: UrlRow[], threshold: number): string[][] {
  const rowOf = new Map(rows.map((r) => [r.url, r]));
  const clusterOf = new Map<string, number>();
  for (const c of clustersAt(dup, threshold)) for (const u of c.urls) clusterOf.set(u, c.id);
  const head = ['Match', 'Similarity %', 'Method', 'Cluster', 'Status', 'URL A', 'Title A', 'Words A', 'Indexability A', 'Canonical A', 'URL B', 'Title B', 'Words B', 'Indexability B', 'Canonical B'];
  const out = [head];
  for (const p of pairsAt(dup, threshold)) {
    const a = rowOf.get(p.a), b = rowOf.get(p.b);
    out.push([
      p.kind === 'exact' ? 'Exact duplicate' : 'Near duplicate', (p.similarity * 100).toFixed(1), p.method === 'exact' ? 'Verified (exact shingle comparison)' : 'Estimated (MinHash)', String(clusterOf.get(p.a) ?? ''), PAIR_STATUS_LABEL[pairStatus(a, b)],
      p.a, a?.title ?? '', String(a?.wordCount ?? ''), indexLabel(a), a?.canonical ?? '',
      p.b, b?.title ?? '', String(b?.wordCount ?? ''), indexLabel(b), b?.canonical ?? '',
    ]);
  }
  return out;
}

export function duplicateJson(dup: ContentDuplicates, rows: UrlRow[], threshold: number, coverage: { complete: boolean; crawled: number }) {
  const rowOf = new Map(rows.map((r) => [r.url, r]));
  const pairs = pairsAt(dup, threshold);
  return {
    threshold,
    coverage: { crawlComplete: coverage.complete, crawledUrls: coverage.crawled, pagesCompared: dup.stats.compared, pagesConsidered: dup.stats.pages, notes: dup.notes, limits: dup.limits },
    totals: { pairs: pairs.length, pairsIncludingBeyondStorageLimit: pairCountAt(dup, threshold), exactGroups: dup.exactGroups.length, clusters: clustersAt(dup, threshold).length, affectedUrls: new Set(pairs.flatMap((p) => [p.a, p.b])).size },
    pairs: pairs.map((p) => ({ ...p, status: pairStatus(rowOf.get(p.a), rowOf.get(p.b)) })),
    clusters: clustersAt(dup, threshold),
    exactGroups: dup.exactGroups,
    sharedText: dup.shared,
    notCompared: Object.entries(dup.pages).filter(([, p]) => !p.compared).map(([url, p]) => ({ url, reason: p.reason })),
    urlsBeyondStorageLimit: dup.stats.urlsBeyondLimit,
  };
}
