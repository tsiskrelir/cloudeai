// lib/integrations/backlinks/analysis.ts
//
// What a set of backlinks says, without verdicts: referring domains, anchor
// mix, which of the site's pages are linked (and whether the crawl found them
// broken or redirected), new and lost links between two snapshots, and
// observations worth a manual look. No link is ever called "toxic" or
// "spammy", and no disavow file is produced: tool metrics and patterns are
// hints, and Google ignores most unnatural links on its own.
import type { BacklinkRow } from './csv';
import { urlKey } from '../normalization';

export type AnchorCategory = 'brand' | 'url' | 'exact' | 'partial' | 'generic' | 'empty' | 'other';

export interface BacklinkAnalysis {
  totals: { links: number; live: number; lost: number; referringDomains: number; followLinks: number; followShare: number; imageLinks: number; targets: number };
  domains: { domain: string; links: number; follow: number; targets: number; firstSeen: string | null; lastSeen: string | null; metric: number | null }[];
  anchors: { anchor: string; links: number; domains: number; category: AnchorCategory }[];
  anchorMix: Record<AnchorCategory, number>;
  targets: { url: string; links: number; domains: number; crawl: string | null; problem: 'error' | 'redirect' | 'noindex' | null }[];
  changes: { compared: boolean; newLinks: BacklinkRow[]; lostLinks: BacklinkRow[]; newDomains: string[]; lostDomains: string[] } ;
  observations: { id: string; title: string; detail: string; examples: string[] }[];
}

export interface CrawlState { status: number; indexable: boolean; reason: string | null; redirectTo: string | null }

const GENERIC = new Set(['click here', 'here', 'read more', 'more', 'learn more', 'website', 'site', 'link', 'this', 'this page', 'visit', 'visit website', 'home', 'homepage', 'source', 'go', 'view', 'details', 'more info',
  'hier', 'mehr', 'weiterlesen', 'mehr erfahren', 'webseite', 'ici', 'cliquez ici', 'en savoir plus', 'aquí', 'más', 'leer más', 'qui', 'clicca qui', 'тут', 'здесь', 'подробнее', 'сайт', 'აქ', 'ვრცლად']);

export const hostOf = (u: string) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
const words = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function anchorCategory(anchor: string, o: { brand: string[]; domain: string; keywords: string[] }): AnchorCategory {
  const a = anchor.trim();
  if (!a || /^\[?(image|img)\]?$/i.test(a)) return 'empty';
  const w = words(a);
  const label = o.domain.split('.')[0] ?? '';
  if (/^(https?:\/\/|www\.)/i.test(a) || (o.domain && a.toLowerCase().includes(o.domain))) return 'url';
  const brands = [...o.brand.map(words), words(label), label.replace(/-/g, '')].filter((b) => b.length >= 3);
  if (brands.some((b) => w.includes(b) || w.replace(/ /g, '').includes(b.replace(/ /g, '')))) return 'brand';
  if (GENERIC.has(w)) return 'generic';
  const kws = o.keywords.map(words).filter(Boolean);
  if (kws.includes(w)) return 'exact';
  if (kws.some((k) => k.split(' ').filter((t) => t.length > 2).some((t) => w.split(' ').includes(t)))) return 'partial';
  return 'other';
}

const linkKey = (r: BacklinkRow) => `${urlKey(r.sourceUrl) ?? r.sourceUrl}|${r.targetUrl ? urlKey(r.targetUrl) ?? r.targetUrl : ''}`;

export function analyseBacklinks(links: BacklinkRow[], o: { domain: string; brand: string[]; keywords: string[]; crawl?: Map<string, CrawlState>; previous?: BacklinkRow[] | null; now?: Date }): BacklinkAnalysis {
  const live = links.filter((l) => !l.lost);
  const byDomain = new Map<string, BacklinkRow[]>();
  for (const l of live) { const d = hostOf(l.sourceUrl); if (d) (byDomain.get(d) ?? byDomain.set(d, []).get(d)!).push(l); }
  const domains = [...byDomain].map(([domain, ls]) => ({
    domain, links: ls.length, follow: ls.filter((l) => !/nofollow|ugc|sponsored/.test(l.rel)).length, targets: new Set(ls.map((l) => l.targetUrl)).size,
    firstSeen: ls.map((l) => l.firstSeen).filter(Boolean).sort()[0] ?? null, lastSeen: ls.map((l) => l.lastSeen).filter(Boolean).sort().at(-1) ?? null,
    metric: ls.reduce<number | null>((m, l) => (l.sourceMetric == null ? m : m == null ? l.sourceMetric : Math.max(m, l.sourceMetric)), null),
  })).sort((a, b) => b.links - a.links || a.domain.localeCompare(b.domain));

  const anchorMap = new Map<string, { links: number; domains: Set<string> }>();
  for (const l of live) { const k = l.linkType === 'image' && !l.anchor ? '' : l.anchor.trim(); const e = anchorMap.get(k) ?? { links: 0, domains: new Set() }; e.links++; e.domains.add(hostOf(l.sourceUrl)); anchorMap.set(k, e); }
  const ctx = { brand: o.brand, domain: o.domain.replace(/^www\./, ''), keywords: o.keywords };
  const anchors = [...anchorMap].map(([anchor, e]) => ({ anchor, links: e.links, domains: e.domains.size, category: anchorCategory(anchor, ctx) })).sort((a, b) => b.domains - a.domains || b.links - a.links);
  const anchorMix: Record<AnchorCategory, number> = { brand: 0, url: 0, exact: 0, partial: 0, generic: 0, empty: 0, other: 0 };
  for (const a of anchors) anchorMix[a.category] += a.links;

  const byTarget = new Map<string, BacklinkRow[]>();
  for (const l of live) if (l.targetUrl) { const k = urlKey(l.targetUrl) ?? l.targetUrl; (byTarget.get(k) ?? byTarget.set(k, []).get(k)!).push(l); }
  const targets = [...byTarget].map(([url, ls]) => {
    const c = o.crawl?.get(url);
    const problem: BacklinkAnalysis['targets'][number]['problem'] = !c ? null : c.status >= 400 || c.status === 0 ? 'error' : c.redirectTo || (c.status >= 300 && c.status < 400) ? 'redirect' : !c.indexable ? 'noindex' : null;
    return { url, links: ls.length, domains: new Set(ls.map((l) => hostOf(l.sourceUrl))).size, crawl: c ? (c.status ? `${c.status}${c.reason ? ` · ${c.reason}` : ''}` : c.reason ?? 'no answer') : null, problem };
  }).sort((a, b) => b.domains - a.domains || b.links - a.links);

  // Changes between snapshots of the same source.
  const prev = o.previous ?? null;
  let changes: BacklinkAnalysis['changes'] = { compared: false, newLinks: [], lostLinks: [], newDomains: [], lostDomains: [] };
  if (prev) {
    const before = new Map(prev.filter((l) => !l.lost).map((l) => [linkKey(l), l]));
    const now = new Map(live.map((l) => [linkKey(l), l]));
    const dBefore = new Set([...before.values()].map((l) => hostOf(l.sourceUrl)));
    const dNow = new Set(byDomain.keys());
    changes = {
      compared: true,
      newLinks: [...now].filter(([k]) => !before.has(k)).map(([, l]) => l),
      lostLinks: [...before].filter(([k]) => !now.has(k)).map(([, l]) => l),
      newDomains: [...dNow].filter((d) => !dBefore.has(d)).sort(),
      lostDomains: [...dBefore].filter((d) => !dNow.has(d)).sort(),
    };
  }
  // Links the provider itself reports as lost, also without a previous snapshot.
  if (!changes.compared) changes.lostLinks = links.filter((l) => l.lost);

  const followLinks = live.filter((l) => !/nofollow|ugc|sponsored/.test(l.rel)).length;
  const observations: BacklinkAnalysis['observations'] = [];
  const top = domains[0];
  if (top && live.length >= 20 && (top.links / live.length > 0.3 || top.links > 200)) observations.push({ id: 'one-domain', title: `${Math.round((top.links / live.length) * 100)} % of the links come from ${top.domain}`, detail: 'Many links from one domain are usually site-wide links (footer, sidebar, blogroll). They count roughly like one link; check that they are intended.', examples: domains.slice(0, 3).map((d) => `${d.domain}: ${d.links} links`) });
  const anchored = live.length;
  if (o.keywords.length && anchored >= 20 && anchorMix.exact / anchored > 0.3) observations.push({ id: 'exact-anchors', title: `${Math.round((anchorMix.exact / anchored) * 100)} % of the links use an exact tracked keyword as anchor`, detail: 'Natural link profiles are mostly brand, URL and varied anchors. A high share of exact-match anchors is something to check, for example links that were placed or bought.', examples: anchors.filter((a) => a.category === 'exact').slice(0, 5).map((a) => `"${a.anchor}" (${a.links})`) });
  const recentDays = 30, nowMs = (o.now ?? new Date()).getTime();
  const recent = domains.filter((d) => d.firstSeen && nowMs - Date.parse(d.firstSeen) < recentDays * 86_400_000);
  if (domains.length >= 20 && recent.length / domains.length > 0.5) observations.push({ id: 'recent-growth', title: `${recent.length} of ${domains.length} referring domains were first seen in the last ${recentDays} days`, detail: 'A sudden rise can come from press coverage or a campaign, or from links nobody on the team placed. Look at where they come from.', examples: recent.slice(0, 5).map((d) => d.domain) });
  if (live.length >= 20 && followLinks / live.length < 0.1) observations.push({ id: 'mostly-nofollow', title: 'Almost all links are nofollow, ugc or sponsored', detail: 'These links still bring visitors and can be used by Google as hints, but pass little ranking signal.', examples: [] });
  const broken = targets.filter((t) => t.problem === 'error');
  if (broken.length) observations.push({ id: 'links-to-errors', title: `${broken.length} linked pages of the site fail in the crawl`, detail: 'Links to pages that answer with an error are lost value. Restore the page or redirect it (301) to the closest equivalent.', examples: broken.slice(0, 5).map((t) => `${t.url} (${t.domains} domains)`) });

  return {
    totals: { links: links.length, live: live.length, lost: links.length - live.length, referringDomains: byDomain.size, followLinks, followShare: live.length ? followLinks / live.length : 0, imageLinks: live.filter((l) => l.linkType === 'image').length, targets: byTarget.size },
    domains, anchors, anchorMix, targets, changes, observations,
  };
}
