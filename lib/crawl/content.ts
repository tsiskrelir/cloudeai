// lib/crawl/content.ts
//
// Site-wide content and internal-linking diagnostics from one crawl:
// page kinds and thin content per kind, main content versus template text,
// freshness, search-intent hypotheses, topic clusters (term based, per
// language), hub coverage, internal link opportunities, links by page kind,
// navigation-only pages, excessive links, important pages buried deep,
// anchor distribution per target and broken #fragment links.
//
// Topics come from TF-IDF weighted terms of the title, H1, headings and main
// text: a lexical method, not embeddings. Pages in different languages and
// pages that are hreflang alternates of each other are never compared, so
// translations are not reported as competing pages. Intent and topic overlap
// are hypotheses to confirm with search data.
import type { CrawlRecord } from './engine';
import type { UrlRow } from './analyze';
import { segmentOf } from './diagnostics';

export type PageKind = 'home' | 'article' | 'product' | 'category' | 'service' | 'about' | 'contact' | 'utility';
export type Intent = 'informational' | 'commercial' | 'transactional' | 'local' | 'navigational';

/** Words of main content below which a page of this kind is listed as thin (heuristics, shown in the report). */
export const THIN_WORDS: Record<PageKind, number | null> = { home: 150, article: 300, product: 100, category: 60, service: 200, about: 100, contact: null, utility: null };

export interface ContentPage {
  url: string; kind: PageKind; lang: string; words: number; mainShare: number | null;
  published: string | null; modified: string | null; intent: Intent | null; intentWhy: string | null; topic: number | null; terms: string[];
}
export interface TopicCluster {
  id: number; lang: string; label: string[]; pages: string[]; hub: string | null;
  /** Members the hub does not link to, and members that do not link back to the hub. */
  notLinkedFromHub: string[]; notLinkingToHub: string[]; words: number;
}
export interface LinkOpportunity { from: string; to: string; similarity: number; shared: string[]; anchor: string; reason: string }

export interface ContentReport {
  pages: ContentPage[];
  kinds: { kind: PageKind; pages: number; thin: number; threshold: number | null; medianWords: number }[];
  thin: { url: string; kind: PageKind; words: number; threshold: number }[];
  boilerplate: { url: string; words: number; textWords: number; share: number }[];
  medianMainShare: number | null;
  template: { text: string; pages: number; share: number; examples: string[] }[];
  freshness: { dated: number; undated: number; buckets: { label: string; pages: number }[]; stale: { url: string; title: string | null; why: string }[] };
  intents: { intent: Intent; pages: number }[];
  clusters: TopicCluster[];
  method: string;
}

export interface LinkingReport {
  byKind: { kind: PageKind; pages: number; avgInlinks: number; avgContentInlinks: number; avgOutlinks: number; avgLinkScore: number; navOnly: number }[];
  navOnly: { url: string; inlinks: number; linkScore: number }[];
  excessive: { url: string; outlinks: number }[];
  buried: { url: string; depth: number; why: string }[];
  anchors: { url: string; links: number; distinct: number; top: string; topShare: number; genericShare: number }[];
  opportunities: LinkOpportunity[];
  fragments: { from: string; to: string; frag: string }[];
  fragmentsChecked: number;
  fragmentsUnverifiable: number;
}

/* ------------------------------------------------------------ page kinds */

const path = (u: string) => { try { return decodeURIComponent(new URL(u).pathname).toLowerCase(); } catch { return u.toLowerCase(); } };
const UTILITY = /\/(?:privacy|datenschutz|impressum|imprint|legal|terms|agb|nutzungsbedingungen|cookie|cookies|disclaimer|login|log-in|signin|sign-in|register|account|my-account|cart|basket|warenkorb|checkout|kasse|search|suche|sitemap|wp-login|feed|politica-de-privacidad|aviso-legal|mentions-legales|конфиденциальн|политика)/;
const CONTACT = /\/(?:contact|contacts|kontakt|contacto|contatti|nous-contacter|контакт|kontakty)(?:[-/]|$)/;
const ABOUT = /\/(?:about|about-us|ueber-uns|uber-uns|über-uns|team|unternehmen|quienes-somos|sobre-nosotros|qui-sommes-nous|o-nas|о-нас|о-компании|chi-siamo)(?:[-/]|$)/;
const ARTICLE = /\/(?:blog|news|magazin|magazine|ratgeber|article|articles|artikel|guide|guides|insights|stories|journal|aktuelles|noticias|novosti|статьи|новости)\//;
const PRODUCT = /\/(?:product|products|produkt|produkte|p|item|shop\/[^/]+\/[^/]+)\//;
const CATEGORY = /\/(?:category|categories|kategorie|kategorien|tag|tags|collections?|catalog|katalog|topics?|archive)(?:\/|$)/;

export function pageKind(r: CrawlRecord): PageKind {
  const p = path(r.key);
  const types = r.structured?.types ?? [];
  if (/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/?)?$/.test(p)) return 'home';
  if (UTILITY.test(p)) return 'utility';
  if (CONTACT.test(p) || types.includes('ContactPage')) return 'contact';
  if (ABOUT.test(p) || types.includes('AboutPage')) return 'about';
  if (types.some((t) => /^(?:Product|ProductGroup|Car|Book|SoftwareApplication)$/.test(t)) || PRODUCT.test(p)) return 'product';
  if (types.some((t) => /^(?:Article|NewsArticle|BlogPosting|TechArticle|ScholarlyArticle|Report|LiveBlogPosting)$/.test(t)) || ARTICLE.test(p)) return 'article';
  const teasers = (r.passages ?? []).filter((x) => x.k === 'teaser').length;
  if (types.some((t) => /^(?:CollectionPage|ItemList|SearchResultsPage)$/.test(t)) || CATEGORY.test(p) || (teasers >= 6 && teasers / Math.max(1, r.passages?.length ?? 0) > 0.5)) return 'category';
  return 'service';
}

/* ------------------------------------------------------------ intent */

const TRANSACTIONAL = /\b(?:buy|order|book|booking|shop|price|prices|pricing|cost|cheap|deal|discount|coupon|subscribe|download|free trial|quote|reserve|kaufen|bestellen|buchen|preis|preise|kosten|angebot|günstig|comprar|precio|reservar|acheter|prix|réserver|купить|цена|заказать|забронировать|стоимость)\b/iu;
const COMMERCIAL = /\b(?:best|top \d+|top|vs\.?|versus|review|reviews|comparison|compare|alternatives?|test|tests|vergleich|bewertung|erfahrungen|beste|mejor|mejores|comparativa|meilleur|comparatif|лучшие|обзор|сравнение|отзывы)\b/iu;
const INFORMATIONAL = /\b(?:how|what|why|when|guide|tips|ideas|tutorial|learn|meaning|definition|history|wie|was|warum|anleitung|tipps|ratgeber|cómo|qué|guía|comment|pourquoi|guide|как|что|почему|руководство|советы)\b/iu;
const LOCAL = /\b(?:near me|in der nähe|cerca de|près de|рядом)\b/iu;

/** A hypothesis from the title, H1, URL, schema and question headings. */
export function pageIntent(r: CrawlRecord, kind: PageKind): { intent: Intent | null; why: string | null } {
  const text = `${r.title ?? ''} ${r.h1.join(' ')}`;
  const types = r.structured?.types ?? [];
  if (kind === 'home' || kind === 'about' || kind === 'contact' || kind === 'utility') return { intent: 'navigational', why: `${kind} page` };
  if (types.some((t) => /LocalBusiness|Restaurant|Hotel|Store|MedicalClinic|Dentist|LegalService|Attorney/.test(t)) && kind !== 'article') return { intent: 'local', why: 'local business markup' };
  if (LOCAL.test(text)) return { intent: 'local', why: 'local wording in title or H1' };
  if (kind === 'product' || types.includes('Offer') || TRANSACTIONAL.test(text)) return { intent: 'transactional', why: kind === 'product' ? 'product page' : 'transactional wording in title or H1' };
  if (COMMERCIAL.test(text)) return { intent: 'commercial', why: 'comparison or review wording' };
  if (kind === 'article' || INFORMATIONAL.test(text) || (r.signals?.questions.length ?? 0) >= 2) return { intent: 'informational', why: kind === 'article' ? 'article' : 'question or guide wording' };
  if (kind === 'category') return { intent: 'commercial', why: 'listing page' };
  return { intent: null, why: null };
}

/* ------------------------------------------------------------ terms */

const STOP = new Set(`a an and are as at be but by for from has have i in into is it its of on or our that the their this to was we were will with you your not can all more about also any how what when where which who why than then them they there these those out up over only very just get one two new use using
der die das den dem des ein eine einer eines einem einen und oder ist sind war wird werden mit von zu zur zum im in auf für bei aus nach über unter auch als wie wir sie ihr ihre unser unsere nicht noch nur sehr mehr dass sich kann können hier alle oder bis durch gegen ohne um am vom
el la los las un una unos unas y o de del al en con por para es son fue ser como más pero sus su nuestro nuestra que se lo le les muy también
le la les un une des et ou de du au aux en avec par pour est sont été être comme plus mais ses sa son notre nos que qui se ce cette ces très aussi dans sur
il lo gli i una uno e o di da in con su per è sono come più ma che non anche nel nella
и в во не на с со по к ко у о об от до из за для как что это так но а или же ли бы был была были быть есть мы вы они он она оно его ее их наш ваш все всё при над под также только очень уже
і в на з до за від для як що це та або чи ми ви вони він вона воно його її їх наш ваш всі при над під також тільки дуже вже
და არის რომ ეს ის თუ ან როგორც მაგრამ ასევე ჩვენ თქვენ მათ ყველა უფრო`.split(/\s+/));

export function tokens(text: string): string[] {
  return text.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 3 && !STOP.has(t) && !/^\d+$/.test(t));
}

/** Term counts of a page, weighted: title and H1 x3, headings x2, main text x1. */
function termCounts(r: CrawlRecord): Map<string, number> {
  const m = new Map<string, number>();
  const add = (s: string | null | undefined, w: number) => { for (const t of tokens(s ?? '')) m.set(t, (m.get(t) ?? 0) + w); };
  add(r.title, 3); r.h1.forEach((h) => add(h, 3));
  r.signals?.headings.forEach((h) => add(h.t, 2));
  r.passages?.forEach((p) => { if (p.k !== 'template' && p.k !== 'legal' && p.k !== 'teaser') add(p.t, 1); });
  return m;
}

type Vec = Map<string, number>;
const langOf = (r: CrawlRecord) => (r.lang ?? '').toLowerCase().split(/[-_]/)[0] || 'und';
const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

/* ------------------------------------------------------------ main */

export interface ContentInput { records: CrawlRecord[]; rows: UrlRow[]; key: (u: string) => string | null; now?: Date }

export function analyseContent({ records, rows, key, now = new Date() }: ContentInput): { content: ContentReport; linking: LinkingReport } {
  const rowOf = new Map(rows.map((r) => [r.url, r]));
  const html = records.filter((r) => r.isHtml && r.status >= 200 && r.status < 300 && !r.error && !r.redirects.length);
  const indexable = html.filter((r) => rowOf.get(r.key)?.indexable);
  const kindOf = new Map(html.map((r) => [r.key, pageKind(r)]));
  const recOf = new Map(html.map((r) => [r.key, r]));

  // Outgoing internal link targets per page (record keys).
  const outs = new Map<string, Set<string>>();
  for (const r of html) {
    const s = new Set<string>();
    for (const l of r.links) { const k = key(l.url); if (k && k !== r.key && rowOf.has(k)) s.add(k); }
    outs.set(r.key, s);
  }

  // ---- TF-IDF vectors per language (indexable pages only).
  const counts = new Map(indexable.map((r) => [r.key, termCounts(r)]));
  const byLang = new Map<string, CrawlRecord[]>();
  for (const r of indexable) (byLang.get(langOf(r)) ?? byLang.set(langOf(r), []).get(langOf(r))!).push(r);
  const vec = new Map<string, Vec>();
  const topTerms = new Map<string, string[]>();
  for (const [, group] of byLang) {
    const df = new Map<string, number>();
    for (const r of group) for (const t of counts.get(r.key)!.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    const n = group.length;
    for (const r of group) {
      const v: Vec = new Map();
      for (const [t, c] of counts.get(r.key)!) {
        const d = df.get(t)!;
        // Terms on most pages of the language (navigation, brand) carry no topic.
        if (n >= 10 && d / n > 0.5) continue;
        v.set(t, (1 + Math.log(c)) * Math.log(1 + n / d));
      }
      const top = [...v].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 40);
      const norm = Math.sqrt(top.reduce((s, [, w]) => s + w * w, 0)) || 1;
      vec.set(r.key, new Map(top.map(([t, w]) => [t, w / norm])));
      topTerms.set(r.key, top.slice(0, 8).map(([t]) => t));
    }
  }

  // hreflang alternates are translations, never competitors.
  const alternates = new Map<string, Set<string>>();
  for (const r of html) for (const a of r.hreflangs ?? []) { const k = key(a.href); if (k && k !== r.key) { (alternates.get(r.key) ?? alternates.set(r.key, new Set()).get(r.key)!).add(k); (alternates.get(k) ?? alternates.set(k, new Set()).get(k)!).add(r.key); } }

  // ---- similar pairs through an inverted index (only shared distinctive terms are compared).
  const pairs: { a: string; b: string; sim: number }[] = [];
  for (const [, group] of byLang) {
    const index = new Map<string, string[]>();
    for (const r of group) for (const t of vec.get(r.key)!.keys()) (index.get(t) ?? index.set(t, []).get(t)!).push(r.key);
    // Terms on very many pages make many pairs and say little about a shared topic.
    const maxPosting = Math.min(200, Math.max(50, Math.ceil(group.length * 0.1)));
    const dots = new Map<string, number>();
    for (const [t, list] of index) {
      if (list.length < 2 || list.length > maxPosting) continue;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const [a, b] = list[i] < list[j] ? [list[i], list[j]] : [list[j], list[i]];
        const k = `${a}\n${b}`;
        dots.set(k, (dots.get(k) ?? 0) + vec.get(a)!.get(t)! * vec.get(b)!.get(t)!);
      }
    }
    for (const [k, d] of dots) if (d >= 0.2) { const [a, b] = k.split('\n'); if (!alternates.get(a)?.has(b)) pairs.push({ a, b, sim: d }); }
  }
  pairs.sort((x, y) => y.sim - x.sim || x.a.localeCompare(y.a));

  // ---- topic clusters: leader clustering in order of link score, per language.
  const CLUSTER_SIM = 0.3;
  const score = (k: string) => rowOf.get(k)?.linkScore ?? 0;
  const topicOf = new Map<string, number>();
  const clusters: TopicCluster[] = [];
  // Neighbours from the similar pairs, so each page is compared only with pages sharing distinctive terms.
  const near = new Map<string, Map<string, number>>();
  for (const p of pairs) if (p.sim >= CLUSTER_SIM) { (near.get(p.a) ?? near.set(p.a, new Map()).get(p.a)!).set(p.b, p.sim); (near.get(p.b) ?? near.set(p.b, new Map()).get(p.b)!).set(p.a, p.sim); }
  for (const [lang, group] of [...byLang].sort((a, b) => a[0].localeCompare(b[0]))) {
    const ordered = [...group].sort((a, b) => score(b.key) - score(a.key) || a.key.localeCompare(b.key)).filter((r) => vec.get(r.key)!.size >= 3);
    const leaderOf = new Map<string, number>(); // leader page -> cluster id
    const members = new Map<number, string[]>();
    let next = clusters.length + 1_000_000;
    for (const r of ordered) {
      let best: { id: number; s: number } | null = null;
      for (const [other, s] of near.get(r.key) ?? []) { const id = leaderOf.get(other); if (id != null && (!best || s > best.s)) best = { id, s }; }
      const id = best ? best.id : next++;
      if (!best) leaderOf.set(r.key, id);
      (members.get(id) ?? members.set(id, []).get(id)!).push(r.key);
    }
    for (const [id, urls] of [...members].sort((a, b) => a[0] - b[0])) {
      if (urls.length < 3) continue;
      // The hub: the member with the most links from other members, then link score.
      const fromMembers = (u: string) => urls.filter((m) => m !== u && outs.get(m)?.has(u)).length;
      const hub = [...urls].sort((a, b) => fromMembers(b) - fromMembers(a) || score(b) - score(a) || a.localeCompare(b))[0];
      const labelCounts = new Map<string, number>();
      for (const u of urls) for (const t of (topTerms.get(u) ?? []).slice(0, 5)) labelCounts.set(t, (labelCounts.get(t) ?? 0) + 1);
      const cid = clusters.length;
      clusters.push({
        id: cid, lang, label: [...labelCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 4).map(([t]) => t), pages: urls, hub,
        notLinkedFromHub: urls.filter((u) => u !== hub && !outs.get(hub)?.has(u)), notLinkingToHub: urls.filter((u) => u !== hub && !outs.get(u)?.has(hub)),
        words: urls.reduce((s, u) => s + (recOf.get(u)?.wordCount ?? 0), 0),
      });
      for (const u of urls) topicOf.set(u, cid);
    }
  }

  // ---- per page
  const pages: ContentPage[] = html.map((r) => {
    const kind = kindOf.get(r.key)!;
    const it = pageIntent(r, kind);
    const tw = r.signals?.textWords ?? 0;
    return { url: r.key, kind, lang: langOf(r), words: r.wordCount, mainShare: tw >= 50 ? round(Math.min(1, r.wordCount / tw)) : null, published: r.signals?.published ?? null, modified: r.signals?.modified ?? null, intent: it.intent, intentWhy: it.why, topic: topicOf.get(r.key) ?? null, terms: topTerms.get(r.key) ?? [] };
  });
  const idxSet = new Set(indexable.map((r) => r.key));
  const kinds = (Object.keys(THIN_WORDS) as PageKind[]).map((kind) => {
    const ps = pages.filter((p) => p.kind === kind && idxSet.has(p.url));
    const th = THIN_WORDS[kind];
    return { kind, pages: ps.length, thin: th == null ? 0 : ps.filter((p) => p.words < th).length, threshold: th, medianWords: median(ps.map((p) => p.words)) };
  }).filter((k) => k.pages);
  const thin = pages.filter((p) => idxSet.has(p.url) && THIN_WORDS[p.kind] != null && p.words < THIN_WORDS[p.kind]!).map((p) => ({ url: p.url, kind: p.kind, words: p.words, threshold: THIN_WORDS[p.kind]! })).sort((a, b) => a.words - b.words);
  const boilerplate = html.filter((r) => idxSet.has(r.key) && (r.signals?.textWords ?? 0) >= 200 && r.wordCount / r.signals!.textWords < 0.2 && kindOf.get(r.key) !== 'category')
    .map((r) => ({ url: r.key, words: r.wordCount, textWords: r.signals!.textWords, share: round(r.wordCount / r.signals!.textWords) })).sort((a, b) => a.share - b.share);
  const shares = pages.filter((p) => p.mainShare != null).map((p) => p.mainShare!);

  // Paragraphs of main content repeated on a large share of pages: template text the extractor could not set aside.
  const blockPages = new Map<string, { text: string; urls: string[] }>();
  for (const r of html) for (const b of r.blocks) { const e = blockPages.get(b.h) ?? { text: b.text, urls: [] }; e.urls.push(r.key); blockPages.set(b.h, e); }
  const minPages = Math.max(3, Math.ceil(html.length * 0.2));
  const template = [...blockPages.values()].filter((b) => b.urls.length >= minPages).map((b) => ({ text: b.text, pages: b.urls.length, share: round(b.urls.length / Math.max(1, html.length)), examples: b.urls.slice(0, 5) })).sort((a, b) => b.pages - a.pages).slice(0, 50);

  // Freshness: dated pages by age of the latest date; titles that name an outdated year.
  const nowMs = now.getTime(), year = now.getUTCFullYear();
  const buckets = [{ label: 'Under 6 months', max: 183 }, { label: '6 to 12 months', max: 365 }, { label: '1 to 2 years', max: 730 }, { label: 'Over 2 years', max: Infinity }].map((b) => ({ ...b, pages: 0 }));
  let dated = 0, undated = 0;
  const stale: ContentReport['freshness']['stale'] = [];
  for (const r of indexable) {
    const kind = kindOf.get(r.key)!;
    if (kind === 'utility' || kind === 'contact') continue;
    const d = r.signals?.modified ?? r.signals?.published ?? null;
    if (d) { dated++; const age = (nowMs - Date.parse(d)) / 86_400_000; buckets.find((b) => age < b.max)!.pages++; if (kind === 'article' && age > 730) stale.push({ url: r.key, title: r.title, why: `last date ${d} (over two years)` }); }
    else undated++;
    const ym = (r.title ?? '').match(/\b(20[0-3]\d)\b/);
    if (ym && Number(ym[1]) < year - 1 && !stale.some((s) => s.url === r.key)) stale.push({ url: r.key, title: r.title, why: `title names ${ym[1]}` });
  }
  const intents = (['informational', 'commercial', 'transactional', 'local', 'navigational'] as Intent[]).map((intent) => ({ intent, pages: pages.filter((p) => p.intent === intent && idxSet.has(p.url)).length })).filter((x) => x.pages);

  const content: ContentReport = {
    pages, kinds, thin, boilerplate, medianMainShare: shares.length ? round(median(shares)) : null, template,
    freshness: { dated, undated, buckets: buckets.map(({ label, pages: n }) => ({ label, pages: n })), stale: stale.slice(0, 500) },
    intents, clusters: clusters.sort((a, b) => b.pages.length - a.pages.length || a.id - b.id),
    method: 'Topics: TF-IDF weighted terms of title, H1, headings and main text, compared per language (translations and hreflang alternates are never compared). Intent: wording, URL and markup. Both are hypotheses.',
  };

  // ---- linking
  const idxRows = rows.filter((r) => r.indexable && kindOf.has(r.url));
  const avg = (xs: number[]) => (xs.length ? round(xs.reduce((a, b) => a + b, 0) / xs.length, 1) : 0);
  const byKind = (Object.keys(THIN_WORDS) as PageKind[]).map((kind) => {
    const rs = idxRows.filter((r) => kindOf.get(r.url) === kind);
    return { kind, pages: rs.length, avgInlinks: avg(rs.map((r) => r.uniqueInlinks)), avgContentInlinks: avg(rs.map((r) => r.contentInlinks)), avgOutlinks: avg(rs.map((r) => r.outlinks)), avgLinkScore: avg(rs.map((r) => r.linkScore)), navOnly: rs.filter((r) => r.uniqueInlinks > 0 && r.contentInlinks === 0).length };
  }).filter((k) => k.pages);
  const navOnly = idxRows.filter((r) => r.uniqueInlinks > 0 && r.contentInlinks === 0 && !['home', 'utility', 'contact', 'about'].includes(kindOf.get(r.url)!))
    .map((r) => ({ url: r.url, inlinks: r.uniqueInlinks, linkScore: r.linkScore })).sort((a, b) => b.linkScore - a.linkScore);
  const excessive = html.map((r) => ({ url: r.key, outlinks: outs.get(r.key)!.size })).filter((x) => x.outlinks >= 250).sort((a, b) => b.outlinks - a.outlinks);

  // Important: hubs of topic clusters, the top tenth by link score, and product, category and service pages in the sitemap.
  const sortedScores = idxRows.map((r) => r.linkScore).sort((a, b) => b - a);
  const topScore = sortedScores[Math.floor(sortedScores.length * 0.1)] ?? Infinity;
  const hubs = new Set(clusters.map((c) => c.hub).filter(Boolean) as string[]);
  const buried = idxRows.filter((r) => r.depth != null && r.depth >= 4).flatMap((r) => {
    const why = hubs.has(r.url) ? 'hub of a topic cluster' : r.linkScore >= topScore && sortedScores.length >= 10 ? 'top tenth by internal link score' : r.inSitemap && ['product', 'category', 'service'].includes(kindOf.get(r.url)!) ? `${kindOf.get(r.url)} page listed in the sitemap` : null;
    return why ? [{ url: r.url, depth: r.depth!, why }] : [];
  }).sort((a, b) => b.depth - a.depth);

  const GENERIC = /^(?:click here|here|read more|more|learn more|weiterlesen|mehr|mehr erfahren|hier|leer más|más|en savoir plus|ici|подробнее|далее|читать далее|ვრცლად|details|view|\[image\]\s*)$/i;
  const anchors = idxRows.filter((r) => r.inlinks >= 5 && r.anchors.length).map((r) => {
    const total = r.anchors.reduce((s, a) => s + a.count, 0) || 1;
    const top = [...r.anchors].sort((a, b) => b.count - a.count)[0];
    return { url: r.url, links: total, distinct: r.anchors.length, top: top.text, topShare: round(top.count / total), genericShare: round(r.anchors.filter((a) => !a.text || GENERIC.test(a.text.trim())).reduce((s, a) => s + a.count, 0) / total) };
  }).sort((a, b) => b.links - a.links);

  // Link opportunities: similar pages (same language) where the source does not link to the target yet.
  const opportunities: LinkOpportunity[] = [];
  const perTarget = new Map<string, number>();
  const anchorFor = (k: string) => { const r = recOf.get(k); const t = (r?.h1[0] || r?.title || '').split(/\s[|–—-]\s/)[0].trim(); return t.slice(0, 70); };
  for (const p of pairs) {
    if (opportunities.length >= 500 || p.sim < 0.3) continue;
    for (const [from, to] of [[p.a, p.b], [p.b, p.a]]) {
      if (outs.get(from)?.has(to) || (perTarget.get(to) ?? 0) >= 3) continue;
      const kf = kindOf.get(from)!, kt = kindOf.get(to)!;
      if (['utility', 'contact'].includes(kf) || ['utility', 'contact'].includes(kt)) continue;
      const rt = rowOf.get(to)!, rf = rowOf.get(from)!;
      // Pass authority from the stronger page, and help targets with few contextual links.
      if (rf.linkScore < rt.linkScore && rt.contentInlinks >= 3) continue;
      const shared = [...(vec.get(from)?.keys() ?? [])].filter((t) => vec.get(to)?.has(t)).slice(0, 5);
      opportunities.push({ from, to, similarity: round(p.sim), shared, anchor: anchorFor(to), reason: rt.contentInlinks === 0 ? 'target has no links from page content' : rt.contentInlinks < 3 ? `target has ${rt.contentInlinks} contextual link${rt.contentInlinks === 1 ? '' : 's'}` : 'related topic, not linked yet' });
      perTarget.set(to, (perTarget.get(to) ?? 0) + 1);
    }
  }
  opportunities.sort((a, b) => (rowOf.get(a.to)!.contentInlinks - rowOf.get(b.to)!.contentInlinks) || b.similarity - a.similarity);

  // #fragment links whose target page was crawled and has no element with that id (as far as the HTML shows).
  const fragments: LinkingReport['fragments'] = [];
  let fragmentsChecked = 0, fragmentsUnverifiable = 0;
  for (const r of html) for (const f of r.signals?.fragments ?? []) {
    const k = key(f.url);
    const t = k ? recOf.get(k) : undefined;
    if (!t) continue;
    if (!t.signals || t.signals.ids.length >= 200 || t.renderIncomplete) { fragmentsUnverifiable++; continue; }
    fragmentsChecked++;
    if (!t.signals.ids.includes(f.frag) && fragments.length < 1000) fragments.push({ from: r.key, to: t.key, frag: f.frag });
  }

  return { content, linking: { byKind, navOnly: navOnly.slice(0, 1000), excessive, buried, anchors: anchors.slice(0, 1000), opportunities, fragments, fragmentsChecked, fragmentsUnverifiable } };
}

/** Section of a URL, re-exported for the report. */
export { segmentOf };
