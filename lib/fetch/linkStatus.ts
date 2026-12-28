// lib/fetch/linkStatus.ts
//
// The HTTP answer of one link target, through every redirect to the final URL,
// and a polite batch runner. All requests go through requestUrl, so the SSRF
// guard checks every hop (private addresses, ports, DNS rebinding).
import { requestUrl } from './request';
import type { LinkHop, LinkKind, LinkStatus, LinkState } from '../audit/linkCheck';

const MAX_HOPS = 5;
const REDIRECT = new Set([301, 302, 303, 307, 308]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Fetch = typeof requestUrl;

/** HEAD first; GET when HEAD fails, because many servers answer HEAD wrongly. */
async function answer(url: string, fetcher: Fetch) {
  const head = await fetcher({ url, method: 'HEAD', timeout: 8000, followRedirects: false, readBody: false });
  if (head.status < 400 && head.status !== 0) return head;
  return fetcher({ url, method: 'GET', timeout: 10000, followRedirects: false, readBody: false });
}

/**
 * Classify one link:
 * - ok: 2xx without redirects; redirect: 3xx chain ending in 2xx
 * - broken: 404/410 (also at the end of a redirect chain), a redirect loop,
 *   or a redirect to a domain that does not exist
 * - unreachable: the link's own domain does not resolve (DNS ENOTFOUND)
 * - server-error: 5xx other than 503, twice in a row
 * - unverified: 401/403/429/503, bot walls, timeouts, refused connections,
 *   blocked addresses: no conclusion either way
 */
export async function checkLinkStatus(href: string, kind: LinkKind, fetcher: Fetch = requestUrl): Promise<LinkStatus> {
  const chain: LinkHop[] = [];
  const seen = new Set<string>();
  let url = href;
  const done = (state: LinkState, error?: string): LinkStatus => {
    const last = chain[chain.length - 1];
    return { href, kind, status: chain[0]?.status ?? 0, chain, finalUrl: last?.url ?? url, finalStatus: last?.status ?? 0, state, ...(error ? { error: error.slice(0, 200) } : {}) };
  };
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (seen.has(url)) return done('broken', 'Redirect loop');
    seen.add(url);
    let res;
    try {
      res = await answer(url, fetcher);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Connection error';
      if (/Blocked/i.test(msg)) return done('unverified', msg);
      // The name does not exist (NXDOMAIN). EAI_AGAIN and timeouts stay unverified.
      if (/ENOTFOUND/.test(msg)) return done(chain.length ? 'broken' : 'unreachable', chain.length ? `Redirects to a domain that does not exist (${new URL(url).host})` : `Domain not found: ${safeHost(url)}`);
      return done('unverified', msg);
    }
    let status = res.status;
    // One retry for server errors: a single 500 can be a hiccup.
    if (status >= 500 && status !== 503) {
      await sleep(400);
      try { status = (await answer(url, fetcher)).status; } catch { /* keep the first answer */ }
    }
    chain.push({ url, status });
    const location = res.headers?.location;
    if (REDIRECT.has(status) && location) {
      try { url = new URL(String(location), url).href; } catch { return done('unverified', 'Invalid redirect location'); }
      continue;
    }
    if (status >= 200 && status < 300) return done(chain.length > 1 ? 'redirect' : 'ok');
    if (status === 404 || status === 410) return done('broken');
    if (status >= 500 && status !== 503) return done('server-error');
    return done('unverified', `HTTP ${status}`);
  }
  return done('unverified', `More than ${MAX_HOPS} redirects`);
}

function safeHost(url: string) { try { return new URL(url).host; } catch { return url; } }

/**
 * Check targets with at most `concurrency` requests at a time and at most
 * `perHost` at a time to the same host, so no site gets a burst.
 */
export async function checkLinkBatch(targets: { href: string; kind: LinkKind }[], { concurrency = 8, perHost = 2, fetcher = requestUrl }: { concurrency?: number; perHost?: number; fetcher?: Fetch } = {}): Promise<LinkStatus[]> {
  const out: LinkStatus[] = new Array(targets.length);
  const active = new Map<string, number>();
  const pending = targets.map((t, i) => ({ ...t, i, host: safeHost(t.href) }));
  await new Promise<void>((resolve) => {
    let running = 0;
    const pump = () => {
      if (!pending.length && !running) return resolve();
      while (running < concurrency) {
        const k = pending.findIndex((t) => (active.get(t.host) ?? 0) < perHost);
        if (k < 0) break;
        const t = pending.splice(k, 1)[0];
        running++;
        active.set(t.host, (active.get(t.host) ?? 0) + 1);
        checkLinkStatus(t.href, t.kind, fetcher)
          .catch((e): LinkStatus => ({ href: t.href, kind: t.kind, status: 0, chain: [], finalUrl: t.href, finalStatus: 0, state: 'unverified', error: e instanceof Error ? e.message : 'Error' }))
          .then((r) => { out[t.i] = r; })
          .finally(() => { running--; active.set(t.host, (active.get(t.host) ?? 1) - 1); pump(); });
      }
    };
    pump();
  });
  return out;
}
