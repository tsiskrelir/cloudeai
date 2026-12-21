// Audit history in IndexedDB. Full results are kept (they are needed to reopen,
// compare and share an entry), and they are too big for localStorage: a page
// with a large sitemap tree alone can take most of its 5 MB.
import type { AuditResult } from './types';

const DB_NAME = 'seo-audit';
const STORE = 'history';
const KEY = 'entries';
const LEGACY_KEY = 'seo-audit-history';
export const HISTORY_LIMIT = 25;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = op(tx.objectStore(STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(req.result);
        };
        tx.onerror = tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      })
  );
}

const isEntry = (x: unknown): x is AuditResult =>
  !!x && typeof x === 'object' && typeof (x as AuditResult).url === 'string' && typeof (x as AuditResult).score === 'number';

function readLegacy(): AuditResult[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LEGACY_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
  } catch {
    return [];
  }
}

/** Saved history, newest first. Moves entries left in localStorage by older versions. */
export async function loadHistory(): Promise<AuditResult[]> {
  if (typeof indexedDB === 'undefined') return readLegacy();
  try {
    const stored = await run<unknown>('readonly', (s) => s.get(KEY));
    const entries = Array.isArray(stored) ? stored.filter(isEntry) : [];
    const legacy = readLegacy();
    if (legacy.length) {
      const merged = mergeHistory(entries, legacy);
      await saveHistory(merged);
      localStorage.removeItem(LEGACY_KEY);
      return merged;
    }
    return entries;
  } catch {
    return readLegacy();
  }
}

export async function saveHistory(entries: AuditResult[]): Promise<void> {
  const items = entries.slice(0, HISTORY_LIMIT);
  if (typeof indexedDB !== 'undefined') {
    try {
      await run('readwrite', (s) => s.put(items, KEY));
      return;
    } catch {
      /* private mode or blocked storage: fall back below */
    }
  }
  // Fallback: as many entries as localStorage takes.
  for (let limit = items.length; limit > 0; limit = Math.floor(limit / 2)) {
    try {
      localStorage.setItem(LEGACY_KEY, JSON.stringify(items.slice(0, limit)));
      return;
    } catch {
      /* quota exceeded: try fewer */
    }
  }
}

export async function clearHistory(): Promise<void> {
  try {
    localStorage.removeItem(LEGACY_KEY);
    if (typeof indexedDB !== 'undefined') await run('readwrite', (s) => s.delete(KEY));
  } catch {
    /* nothing stored */
  }
}

/** New entries first, one entry per (url, timestamp), at most HISTORY_LIMIT. */
export function mergeHistory(newer: AuditResult[], older: AuditResult[]): AuditResult[] {
  const seen = new Set<string>();
  const out: AuditResult[] = [];
  for (const e of [...newer, ...older]) {
    const k = `${e.url}\n${e.timestamp}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(e);
  }
  return out.slice(0, HISTORY_LIMIT);
}
