// lib/audit/soft404Check.ts
//
// Soft 404 check for a single-page audit: the page's own signals, and how the
// site answers URLs that cannot exist in the root and in the page's folder.
import { randomUUID } from 'crypto';
import { extractPage } from '@/lib/crawl/extract';
import { crawlPage } from '@/lib/crawl/fetchPage';
import { isAllowed, type ParsedRobots } from '@/lib/checks/robots';
import { assessSoft404, classifyProbe, probePath, siteProbeClass, toProbe, type ProbeClass, type Soft404Result } from '@/lib/crawl/soft404';

export interface SinglePageSoft404 {
  verdict: ProbeClass | 'untested';
  probes: { url: string; base: string; status: number; finalUrl: string; chain: string[]; cls: ProbeClass; detail: string }[];
  skippedByRobots: string[];
  page: Soft404Result | null;
}

const key = (u: string) => { try { const x = new URL(u); return x.origin + x.pathname; } catch { return null; } };

export async function checkSoft404(html: string, finalUrl: string, headers: Record<string, string | string[] | undefined>, robots: ParsedRobots | null): Promise<SinglePageSoft404> {
  const url = new URL(finalUrl);
  const folder = url.pathname.replace(/[^/]*$/, '');
  const wanted = [...new Set(['/', folder])];
  const bases = wanted.filter((b) => !robots || isAllowed(robots, b + 'x', '*'));
  const token = randomUUID().slice(0, 8);
  const probes = await Promise.all(bases.map(async (b) => toProbe(await crawlPage(new URL(probePath(b, token), url.origin).href, { userAgent: 'chrome-mobile', render: 'html' }), b)));
  const home = url.origin + '/';
  const verdicts = probes.map((p) => ({ p, v: classifyProbe(p, home, key) }));
  const page = extractPage({ url: finalUrl, finalUrl, status: 200, html, headers });
  const assessed = assessSoft404({
    url: finalUrl, title: page.title ?? null, h1: page.h1?.[0] ?? null, wordCount: page.wordCount ?? 0,
    contentHash: page.contentHash ?? null, minhash: page.minhash ?? null,
    text: (page.passages ?? []).slice(0, 6).map((x) => x.t).join(' '),
  }, verdicts.filter((x) => x.v.cls === 'soft-404').map((x) => x.p), { medianWords: 0 });
  return {
    verdict: siteProbeClass(verdicts.map((x) => x.v)),
    probes: verdicts.map(({ p, v }) => ({ url: p.url, base: p.base, status: p.status, finalUrl: p.finalUrl, chain: [...(p.chain ?? []).map((h) => `${h.url} (${h.status})`), `${p.finalUrl} (${p.status || 'no answer'})`], cls: v.cls, detail: v.detail })),
    skippedByRobots: wanted.filter((b) => !bases.includes(b)),
    page: assessed,
  };
}
