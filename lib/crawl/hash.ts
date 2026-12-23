// lib/crawl/hash.ts
// Hashing for duplicate detection. Pure functions, used on the server and in tests.

export const MINHASH_SIZE = 64;
/** Words of main content kept as passages for duplicate comparison. */
export const PASSAGE_WORDS = 3000;
const SHINGLE = 5;

/** FNV-1a, 32 bit. */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Murmur3's finaliser: spreads the bits of a 32-bit value. */
function fmix32(h: number): number {
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

// Fixed seeds, so signatures from different requests compare.
const SEEDS = Array.from({ length: MINHASH_SIZE }, (_, i) => fmix32(0x9e3779b9 + Math.imul(i + 1, 0x7f4a7c15)));

/** Lower case, letters and digits only (any script), single spaces. */
export function normaliseText(text: string): string {
  return text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * MinHash signature of the text's 5-word shingles. The share of equal positions
 * in two signatures estimates the Jaccard similarity of their shingle sets.
 */
export function minhash(normalised: string): number[] | null {
  const words = normalised.split(' ').filter(Boolean);
  if (words.length < SHINGLE) return null;
  const sig = new Array<number>(MINHASH_SIZE).fill(0xffffffff);
  for (let i = 0; i + SHINGLE <= words.length; i++) {
    const x = fnv1a(words.slice(i, i + SHINGLE).join(' '));
    for (let k = 0; k < MINHASH_SIZE; k++) {
      const h = fmix32(x ^ SEEDS[k]);
      if (h < sig[k]) sig[k] = h;
    }
  }
  return sig;
}

/** Estimated Jaccard similarity of two signatures, 0..1. */
export function similarity(a: number[], b: number[]): number {
  let same = 0;
  for (let i = 0; i < MINHASH_SIZE; i++) if (a[i] === b[i]) same++;
  return same / MINHASH_SIZE;
}

/** Sorted, distinct 32-bit hashes of the text's 5-word shingles (the whole set, for exact comparison). */
export function shingleSet(normalised: string): Uint32Array {
  const words = normalised.split(' ').filter(Boolean);
  if (words.length < SHINGLE) return new Uint32Array(0);
  const out = new Uint32Array(words.length - SHINGLE + 1);
  for (let i = 0; i + SHINGLE <= words.length; i++) out[i] = fnv1a(words.slice(i, i + SHINGLE).join(' '));
  out.sort();
  let n = 0;
  for (let i = 0; i < out.length; i++) if (i === 0 || out[i] !== out[i - 1]) out[n++] = out[i];
  return out.slice(0, n);
}

/** Exact Jaccard similarity of two sorted shingle sets, 0..1. */
export function jaccard(a: Uint32Array, b: Uint32Array): number {
  if (!a.length || !b.length) return 0;
  let i = 0, j = 0, inter = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { inter++; i++; j++; } else if (a[i] < b[j]) i++; else j++;
  }
  return inter / (a.length + b.length - inter);
}

/** MinHash signature of a shingle set with `size` hash functions (for locality-sensitive hashing). */
export function minhashOfSet(set: Uint32Array, size = 128): Uint32Array {
  const seeds = size === MINHASH_SIZE ? SEEDS : Array.from({ length: size }, (_, i) => fmix32(0x9e3779b9 + Math.imul(i + 1, 0x7f4a7c15)));
  const sig = new Uint32Array(size).fill(0xffffffff);
  for (let n = 0; n < set.length; n++) {
    const x = set[n];
    for (let k = 0; k < size; k++) {
      const h = fmix32(x ^ seeds[k]);
      if (h < sig[k]) sig[k] = h;
    }
  }
  return sig;
}
