// app/components/crawl/persist.ts
// The last crawl, kept in IndexedDB so a reload does not lose it. One slot;
// credentials are never part of a snapshot (CrawlEngine.snapshot drops them).
import type { CrawlSnapshot } from '@/lib/crawl/engine';

const DB = 'seo-audit-crawl';
const STORE = 'snapshots';
const KEY = 'last';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB is not available')); return; }
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB failed'));
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = run(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result as T);
      t.onerror = () => reject(t.error ?? new Error('IndexedDB failed'));
      t.onabort = () => reject(t.error ?? new Error('IndexedDB aborted'));
    });
  } finally {
    db.close();
  }
}

export const saveSnapshot = (s: CrawlSnapshot) => tx<IDBValidKey>('readwrite', (st) => st.put(s, KEY)).then(() => true, () => false);
export const loadSnapshot = () => tx<CrawlSnapshot | undefined>('readonly', (st) => st.get(KEY)).then((s) => (s && s.version === 1 ? s : null), () => null);
export const clearSnapshot = () => tx<undefined>('readwrite', (st) => st.delete(KEY)).then(() => true, () => false);

// Reduced, terminal-run history, stored separately from the resumable crawl.
import { HISTORY_LIMIT, type HistoricCrawl } from '@/lib/crawl/history';
const HISTORY_KEY = 'history-v1';
export const loadCrawlHistory = () => tx<HistoricCrawl[] | undefined>('readonly', st => st.get(HISTORY_KEY)).then(v => (v ?? []).filter(s => s.version === 1), () => []);
export async function saveCrawlHistory(run: HistoricCrawl): Promise<boolean> {
  const db = await open().catch(() => null);
  if (!db) return false;
  try {
    return await new Promise<boolean>(resolve => {
      const t = db.transaction(STORE, 'readwrite'), st = t.objectStore(STORE);
      const req = st.get(HISTORY_KEY);
      req.onsuccess = () => {
        const previous = (req.result ?? []) as HistoricCrawl[];
        st.put([run, ...previous.filter(s => s.id !== run.id)].slice(0, HISTORY_LIMIT), HISTORY_KEY);
      };
      t.oncomplete = () => resolve(true);
      t.onabort = t.onerror = () => resolve(false);
    });
  } finally { db.close(); }
}
export const clearCrawlHistory = () => tx<undefined>('readwrite', st => st.delete(HISTORY_KEY)).then(() => true, () => false);
