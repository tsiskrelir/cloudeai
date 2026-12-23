// Near-duplicate and exact-duplicate content: completeness, large groups,
// exact copies inside similar groups, template text, thresholds and limits.
import { describe, it, expect } from 'vitest';
import { analyseDuplicates, pairsAt, pairCountAt, clustersAt, comparePassages, type DupInputPage } from '../lib/crawl/duplicates';
import { extractPage } from '../lib/crawl/extract';
import { duplicateRows, duplicateJson } from '../lib/crawl/dupExport';
import type { UrlRow } from '../lib/crawl/analyze';
import { createHash } from 'crypto';

// Deterministic pseudo-random words, so no 5-word shingle repeats by accident.
function words(n: number, seed: number): string[] {
  let x = seed * 2654435761 >>> 0;
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    out.push(`w${(x >>> 8) % 5000}`);
  }
  return out;
}
const BASE = [words(150, 1), words(150, 2), words(150, 3), words(150, 4)];
const hash = (s: string) => createHash('sha1').update(s).digest('hex');

/** A location page: the same four paragraphs, each naming the place, plus one sentence of its own. */
function locationPage(i: number, section = 'locations'): DupInputPage {
  const city = `city${i}x`;
  const paras = BASE.map((p, n) => {
    const w = [...p];
    w.splice(40 + n * 7, 0, city);
    if (n === 3) w.push(...words(8, 1000 + i));
    return w.join(' ');
  });
  const text = paras.join(' ');
  return { url: `https://site.example/${section}/${city}/`, title: `Tours in ${city}`, wordCount: text.split(' ').length, contentHash: hash(text), passages: paras.map((t) => ({ t })) };
}

describe('near duplicates: completeness', () => {
  it('lists every one of the 561 pairs among 34 similar pages', () => {
    const pages = Array.from({ length: 34 }, (_, i) => locationPage(i));
    const r = analyseDuplicates(pages);
    const at85 = pairsAt(r, 0.85);
    expect(at85).toHaveLength(561);
    expect(pairCountAt(r, 0.85)).toBe(561);
    expect(at85.every((p) => p.kind === 'near' && p.method === 'exact')).toBe(true);
    const urls = new Set(at85.flatMap((p) => [p.a, p.b]));
    expect(urls.size).toBe(34);
    const clusters = clustersAt(r, 0.85);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].urls).toHaveLength(34);
    expect(clusters[0].pairs).toBe(561);
  });

  it('does not skip a group of 201 similar pages', () => {
    const r = analyseDuplicates(Array.from({ length: 201 }, (_, i) => locationPage(i)));
    expect(pairsAt(r, 0.85)).toHaveLength((201 * 200) / 2);
    expect(r.stats.estimated).toBe(0);
  });

  it('compares candidate buckets of more than 200 pages in full', () => {
    const r = analyseDuplicates(Array.from({ length: 300 }, (_, i) => locationPage(i)));
    expect(r.stats.oversizedBuckets).toBeGreaterThan(0);
    expect(r.stats.largestBucket).toBeGreaterThan(200);
    expect(pairsAt(r, 0.85)).toHaveLength((300 * 299) / 2);
    expect(r.notes.join(' ')).toMatch(/compared in full/);
  });

  it('keeps exact copies traceable inside a group of similar pages', () => {
    const a = locationPage(1);
    const copy = { ...a, url: 'https://site.example/locations/city1x-copy/' };
    const b = locationPage(2);
    const r = analyseDuplicates([a, copy, b]);
    expect(r.exactGroups).toEqual([{ urls: [a.url, copy.url] }]);
    const pairs = pairsAt(r, 0.85).map((p) => `${p.kind}:${p.a}|${p.b}`);
    expect(pairs).toContain(`exact:${a.url}|${copy.url}`);
    expect(pairs.filter((p) => p.startsWith('near:'))).toHaveLength(2); // a–b and copy–b
    expect(r.pages[copy.url].exactOf).toBe(a.url);
    const [cluster] = clustersAt(r, 0.85);
    expect(cluster.urls).toHaveLength(3);
    expect(cluster.exact).toEqual([[a.url, copy.url]]);
  });

  it('recalculates with the threshold: higher thresholds keep a subset', () => {
    const pages = [...Array.from({ length: 6 }, (_, i) => locationPage(i)), ...Array.from({ length: 4 }, (_, i) => locationPage(50 + i, 'other'))];
    // Make the second set less similar: drop a paragraph.
    for (const p of pages.slice(6)) p.passages = p.passages!.slice(0, 3).concat({ t: [...BASE[3].slice(0, 90), ...words(60, 900 + pages.indexOf(p))].join(' ') });
    const r = analyseDuplicates(pages);
    const low = pairsAt(r, 0.6).length, mid = pairsAt(r, 0.85).length, high = pairsAt(r, 0.99).length;
    expect(low).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(high);
    expect(pairCountAt(r, 0.6)).toBe(low);
    expect(clustersAt(r, 0.85).length).toBeGreaterThanOrEqual(1);
  });

  it('states storage and verification limits instead of dropping pairs silently', () => {
    const pages = Array.from({ length: 34 }, (_, i) => locationPage(i));
    const r = analyseDuplicates(pages, { maxPairs: 100, maxVerify: 50 });
    expect(r.pairs).toHaveLength(100);
    expect(r.stats.pairsBeyondLimit).toBe(461);
    expect(pairCountAt(r, 0.6)).toBe(561);
    expect(r.stats.estimated).toBeGreaterThan(0);
    expect(r.notes.join(' ')).toMatch(/not stored one by one/);
    expect(r.notes.join(' ')).toMatch(/MinHash estimate/);
    // Every page is still accounted for: in stored pairs or listed as beyond the limit.
    const inPairs = new Set(r.pairs.flatMap((p) => [p.a, p.b]));
    for (const p of pages) expect(inPairs.has(p.url) || r.stats.urlsBeyondLimit.includes(p.url)).toBe(true);
    expect(clustersAt(r, 0.85)[0].urls).toHaveLength(34);
  });
});

describe('duplicate exports', () => {
  it('contain every pair, with full URLs and page details', () => {
    const pages = Array.from({ length: 34 }, (_, i) => locationPage(i));
    const r = analyseDuplicates(pages);
    const rows = pages.map((p, i) => ({ url: p.url, title: p.title, wordCount: p.wordCount, indexable: i !== 0, reason: i === 0 ? 'noindex' : null, canonicalised: false, canonical: null }) as unknown as UrlRow);
    const csv = duplicateRows(r, rows, 0.85);
    expect(csv).toHaveLength(562);
    expect(csv[0]).toEqual(expect.arrayContaining(['URL A', 'URL B', 'Similarity %', 'Indexability A', 'Canonical B']));
    expect(csv.slice(1).every((row) => row[5].startsWith('https://') && row[10].startsWith('https://'))).toBe(true);
    expect(csv.filter((row) => row[4] === 'Not both indexable')).toHaveLength(33);
    const json = duplicateJson(r, rows, 0.85, { complete: true, crawled: 34 });
    expect(json.pairs).toHaveLength(561);
    expect(json.totals).toMatchObject({ pairs: 561, pairsIncludingBeyondStorageLimit: 561, clusters: 1, affectedUrls: 34 });
    expect(duplicateRows(r, rows, 0.99)).toHaveLength(1); // header only: none is 99 % similar
  });
});

describe('near duplicates: template text', () => {
  const template = (main: string, i: number) => `<!doctype html><html><body>
    <div class="hero"><p>${words(60, 77).join(' ')} welcome to our travel agency with friendly local guides</p></div>
    <div class="booking"><h3>Booking conditions</h3><p>${words(80, 78).join(' ')} cancellation free up to 30 days before departure, deposit and payment terms apply</p></div>
    <div class="content"><h1>Page ${i}</h1><p>${main}</p></div>
    <div class="cta"><p>${words(40, 79).join(' ')} contact us today for a quote</p></div>
  </body></html>`;
  const pages: DupInputPage[] = Array.from({ length: 12 }, (_, i) => {
    const p = extractPage({ url: `https://site.example/tours/t${i}/`, finalUrl: `https://site.example/tours/t${i}/`, status: 200, html: template(words(120, 500 + i).join(' '), i), headers: {} });
    return { url: `https://site.example/tours/t${i}/`, title: `Tour ${i}`, wordCount: p.wordCount, contentHash: p.contentHash, passages: p.passages };
  });

  it('does not report identical templates with different main content', () => {
    const r = analyseDuplicates(pages);
    expect(pairsAt(r, 0.6)).toHaveLength(0);
    expect(r.exactGroups).toHaveLength(0);
    const kinds = new Set(r.shared.map((s) => s.kind));
    expect(kinds.has('legal')).toBe(true); // the booking conditions
    expect(kinds.has('template')).toBe(true);
    expect(r.shared.some((s) => s.kind === 'content')).toBe(false);
    expect(Object.values(r.pages).every((p) => p.compared && p.templateWords > 100)).toBe(true);
  });

  it('still finds pages that copy each other inside the same template', () => {
    const copied = words(120, 999).join(' ');
    const twins = [0, 1].map((i) => {
      const html = template(i ? `${copied} plus one extra closing sentence here` : copied, 100 + i);
      const p = extractPage({ url: `https://site.example/tours/twin${i}/`, finalUrl: `https://site.example/tours/twin${i}/`, status: 200, html, headers: {} });
      return { url: `https://site.example/tours/twin${i}/`, title: 'Twin', wordCount: p.wordCount, contentHash: p.contentHash, passages: p.passages };
    });
    const r = analyseDuplicates([...pages, ...twins]);
    const found = pairsAt(r, 0.85);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ a: twins[0].url, b: twins[1].url, kind: 'near' });
  });
});

describe('side-by-side comparison', () => {
  it('aligns identical, similar and one-sided passages', () => {
    const rows = comparePassages(
      [{ t: 'Shared paragraph about the Kazbegi tour and Gergeti church' }, { t: 'A day in Tbilisi old town with sulphur baths and wine bars' }, { t: 'Prices include transfers, lunch and entrance tickets' }],
      [{ t: 'Shared paragraph about the Kazbegi tour and Gergeti church' }, { t: 'A day in Kutaisi old town with sulphur baths and wine bars' }, { t: 'Our guides speak English, German and Russian fluently' }],
      new Set(),
    );
    expect(rows.map((r) => r.status)).toEqual(['same', 'similar', 'only-a', 'only-b']);
  });
});

it('retains long substantive shared prose even if all four pages contain it', () => {
  const common = Array.from({ length: 1000 }, (_, i) => 'sharedword' + i).join(' ');
  const pages = Array.from({ length: 4 }, (_, i) => {
    const unique = Array.from({ length: 60 }, (_, j) => 'unique' + i + 'word' + j).join(' ');
    return { url: 'https://site.example/service/' + i, title: 'Service', wordCount: 1060, contentHash: hash(common + unique), passages: [{ t: common }, { t: unique }] };
  });
  const result = analyseDuplicates(pages);
  expect(result.shared.find(x => x.text.startsWith('sharedword0'))?.kind).toBe('content');
  expect(pairsAt(result, 0.85)).toHaveLength(6);
});
