// lib/crawl/dupClient.ts
// Starts the duplicate analysis in a Web Worker; where workers are not
// available (tests, very old browsers) it runs in place.
import { analyseDuplicates, type ContentDuplicates, type DupInputPage, type DupOptions } from './duplicates';

export interface DupJob { promise: Promise<ContentDuplicates>; cancel: () => void }

let nextId = 1;

export function runDuplicateAnalysis(pages: DupInputPage[], options?: DupOptions): DupJob {
  if (typeof Worker === 'undefined') {
    return { promise: new Promise((resolve) => setTimeout(() => resolve(analyseDuplicates(pages, options)), 0)), cancel: () => {} };
  }
  const worker = new Worker(new URL('./dupWorker.ts', import.meta.url), { type: 'module' });
  const id = nextId++;
  let settle: ((r: ContentDuplicates) => void) | null = null;
  let fail: ((e: Error) => void) | null = null;
  const promise = new Promise<ContentDuplicates>((resolve, reject) => { settle = resolve; fail = reject; });
  worker.onmessage = (e: MessageEvent<{ id: number; result?: ContentDuplicates; error?: string }>) => {
    if (e.data.id !== id) return;
    worker.terminate();
    if (e.data.result) settle?.(e.data.result); else fail?.(new Error(e.data.error || 'Duplicate analysis failed'));
  };
  worker.onerror = (e) => { worker.terminate(); fail?.(new Error(e.message || 'Duplicate analysis failed')); };
  worker.postMessage({ id, pages, options });
  return { promise, cancel: () => { worker.terminate(); fail?.(new Error('cancelled')); } };
}
