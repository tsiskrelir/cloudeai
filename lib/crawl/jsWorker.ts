/// <reference lib="webworker" />
// Runs custom-extraction JavaScript rules off the page's thread. The page kills
// this worker when a rule does not answer in time (an endless loop), so a bad
// rule cannot freeze the app. Network and storage APIs are removed before any
// rule runs; the worker script is also served with a CSP that blocks every
// connection (next.config.js).
import { parseHTML } from 'linkedom';

const scope = self as unknown as Record<string, unknown>;
const BLOCKED = ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport', 'EventSource', 'importScripts', 'Worker', 'SharedWorker', 'indexedDB', 'caches', 'BroadcastChannel', 'Request', 'Response'];
for (const name of BLOCKED) {
  for (let o: object | null = scope; o; o = Object.getPrototypeOf(o)) {
    try { delete (o as Record<string, unknown>)[name]; } catch { /* not configurable */ }
  }
  try { Object.defineProperty(scope, name, { value: undefined, writable: false, configurable: false }); } catch { /* ignore */ }
}

type Json = Record<string, unknown>;
// Rules may use await.
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...args: string[]) => (...a: unknown[]) => Promise<unknown>;

function ldNodes(doc: { querySelectorAll(s: string): ArrayLike<{ textContent: string | null }> }): Json[] {
  const out: Json[] = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n && typeof n === 'object') { out.push(n as Json); if ((n as Json)['@graph']) walk((n as Json)['@graph']); }
  };
  Array.from(doc.querySelectorAll('script[type="application/ld+json"]')).forEach((s) => { try { walk(JSON.parse(s.textContent || '')); } catch { /* invalid JSON-LD */ } });
  return out;
}

const get = (o: unknown, path: string) => path.split('.').reduce<unknown>((v, k) => {
  if (v == null) return undefined;
  if (Array.isArray(v)) v = v[0];
  return (v as Json)?.[k];
}, o);

function toStrings(v: unknown): string[] {
  const list = v == null ? [] : Array.isArray(v) ? v : typeof v === 'object' && typeof (v as { length?: unknown }).length === 'number' && !(v as { nodeType?: number }).nodeType ? Array.from(v as ArrayLike<unknown>) : [v];
  return list.slice(0, 20).map((x) => {
    if (x && typeof x === 'object' && (x as { nodeType?: number }).nodeType === 1) return String((x as { textContent?: string }).textContent ?? '');
    return typeof x === 'object' ? JSON.stringify(x) : String(x);
  });
}

self.onmessage = async (ev: MessageEvent) => {
  const m = ev.data as { id: number; html: string; url: string; rules: { id: string; expr: string }[] };
  const { document } = parseHTML(m.html);
  const nodes = ldNodes(document);
  const jsonLd = (path: string) => { for (const n of nodes) { const v = get(n, path); if (v != null && v !== '') return v; } return null; };
  const jsonLdAll = () => nodes;
  const results: Record<string, string[]> = {};
  for (const r of m.rules) {
    try {
      const fn = new AsyncFunction('document', 'html', 'url', 'jsonLd', 'jsonLdAll', r.expr);
      results[r.id] = toStrings(await fn(document, m.html, m.url, jsonLd, jsonLdAll));
    } catch (e) {
      results[r.id] = [`Error: ${e instanceof Error ? e.message : String(e)}`];
    }
  }
  postMessage({ id: m.id, results });
};
