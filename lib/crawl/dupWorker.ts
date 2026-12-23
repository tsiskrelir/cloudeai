// lib/crawl/dupWorker.ts
// Runs the duplicate-content analysis off the main thread, so a large crawl
// does not freeze the report while thousands of pairs are compared.
import { analyseDuplicates, type DupInputPage, type DupOptions } from './duplicates';

self.onmessage = (e: MessageEvent<{ id: number; pages: DupInputPage[]; options?: DupOptions }>) => {
  const { id, pages, options } = e.data;
  try {
    (self as unknown as Worker).postMessage({ id, result: analyseDuplicates(pages, options) });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: err instanceof Error ? err.message : 'Duplicate analysis failed' });
  }
};
