// lib/crawl/signals.ts
//
// Observable content and trust signals of one page: headings and question
// headings, publication and modification dates, author, reviewer, credential
// and first-hand-experience wording, the organisation in JSON-LD, element ids
// and #fragment links. Patterns cover English, German, Spanish, French,
// Russian, Ukrainian and Georgian; everything here is a hint for a person to
// read, not a verdict.
import type { PageSignals } from './types';
import { OWNER_ENTITY_TYPES } from '../checks/schemaRules';
import { normaliseText } from './hash';

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const words = (s: string) => { const t = normaliseText(s); return t ? t.split(' ').length : 0; };

const QUESTION_START = /^(?:what|how|why|when|where|who|which|can|could|should|is|are|do|does|did|will|was|were|wie|was|warum|wann|wo|wer|welche[rsmn]?|kann|ist|sind|gibt es|qu[eé]|c[oó]mo|por qu[eé]|cu[aá]ndo|d[oó]nde|qui|quoi|comment|pourquoi|quand|o[uù]|что|как|почему|когда|где|кто|какой|какая|какие|сколько|можно|що|як|чому|коли|де|хто|скільки)\b/i;
/** A question heading ends in "?" (any script, Georgian included) or starts with a question word. */
export const isQuestion = (t: string) => /[?？]\s*$/.test(t) || QUESTION_START.test(t);

const CREDENTIALS = /\b(?:dr\.|prof\.|ph\.?d\.?|m\.?d\.?|d\.?o\.?|r\.?n\.?|cpa|mba|ll\.?m\.?|j\.?d\.?|esq\.|attorney(?:-at-law)?|lawyer|solicitor|barrister|rechtsanw[aä]lt(?:in)?|fachanw[aä]lt(?:in)?|notar(?:in)?|steuerberater(?:in)?|wirtschaftspr[uü]fer(?:in)?|facharzt|fach[aä]rztin|apotheker(?:in)?|certified|licensed|board[- ]certified|registered dietitian|zertifiziert(?:e|er)?|staatlich gepr[uü]ft(?:e|er)?|approbiert(?:e|er)?|abogad[oa]|m[eé]dic[oa]|avocat(?:e)?|адвокат|юрист|врач|кандидат наук|доктор наук)(?=\s|$|[,.;:)])/giu;
const EXPERIENCE = /\b(?:we (?:tested|tried|visited|stayed|reviewed|used|spent)|i (?:tested|tried|visited|stayed|used|spent|went)|in (?:my|our) experience|hands-on|our (?:guides?|team) (?:visited|tested)|wir haben (?:getestet|besucht|ausprobiert)|ich habe (?:getestet|besucht|ausprobiert)|aus (?:eigener|unserer) erfahrung|hemos (?:probado|visitado)|nous avons (?:test[eé]|visit[eé])|мы (?:протестировали|посетили|проверили)|я (?:протестировал|посетил|проверил)|из (?:личного|нашего) опыта)\b/giu;
const REVIEWED_BY = /(?:medically |fact[- ]?|legally )?(?:reviewed|checked|fact-checked) by[:\s]+([^\n|•·,]{3,60})|(?:gepr[uü]ft|[uü]berpr[uü]ft|fachlich gepr[uü]ft) von[:\s]+([^\n|•·,]{3,60})|revisado por[:\s]+([^\n|•·,]{3,60})|проверено[:\s]+([^\n|•·,]{3,60})/iu;
const BYLINE = /^(?:by|von|autor(?:in)?|author|por|par|автор)[:\s]+(.{3,60})$/iu;

const isoDate = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v.trim());
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};

const isNode = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const typesOf = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter((t): t is string => typeof t === 'string').map((t) => t.replace(/^https?:\/\/schema\.org\//i, ''));
const nameOf = (v: unknown): string | null => {
  const first = Array.isArray(v) ? v[0] : v;
  if (typeof first === 'string') return clean(first).slice(0, 80) || null;
  if (isNode(first) && typeof first.name === 'string') return clean(first.name).slice(0, 80) || null;
  return null;
};
const urlOf = (v: unknown): string | null => { const first = Array.isArray(v) ? v[0] : v; return isNode(first) && typeof first.url === 'string' ? first.url : null; };

const CREATIVE = /^(?:Article|NewsArticle|BlogPosting|Report|ScholarlyArticle|TechArticle|MedicalWebPage|WebPage|AboutPage|FAQPage|HowTo|Recipe|Review|Product|Course|Guide|LiveBlogPosting|AnalysisNewsArticle|OpinionNewsArticle|ReviewNewsArticle)$/;

/** Every typed JSON-LD node on the page. */
function jsonLd(doc: Document): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  doc.querySelectorAll('script[type="application/ld+json" i]').forEach((s) => {
    try {
      const walk = (v: unknown, depth: number) => {
        if (depth > 8 || out.length > 200) return;
        if (Array.isArray(v)) v.forEach((x) => walk(x, depth + 1));
        else if (isNode(v)) { if (v['@type'] !== undefined) out.push(v); Object.values(v).forEach((x) => walk(x, depth + 1)); }
      };
      walk(JSON.parse(s.textContent || ''), 0);
    } catch { /* invalid JSON-LD is reported by the schema checks */ }
  });
  return out;
}

function addressOf(v: unknown): string | null {
  const a = Array.isArray(v) ? v[0] : v;
  if (typeof a === 'string') return clean(a).slice(0, 160) || null;
  if (!isNode(a)) return null;
  const parts = ['streetAddress', 'postalCode', 'addressLocality', 'addressCountry'].map((k) => (typeof a[k] === 'string' ? clean(a[k] as string) : isNode(a[k]) && typeof (a[k] as Record<string, unknown>).name === 'string' ? clean((a[k] as Record<string, unknown>).name as string) : '')).filter(Boolean);
  return parts.length ? parts.join(', ').slice(0, 160) : null;
}

const MAX_IDS = 200, MAX_FRAGMENTS = 100, MAX_HEADINGS = 40;

/** Fragments that are no element target: empty, top-of-page, or client-side routes. */
const ignoredFragment = (f: string) => !f || f === 'top' || f.startsWith('!') || f.startsWith('/') || f.includes('=') || f.length > 120;

/** Text of an element with a space between text nodes (textContent glues "</p><p>" words together). */
function spacedText(el: Element | null | undefined): string {
  if (!el) return '';
  const out: string[] = [];
  const walker = el.ownerDocument.createTreeWalker(el, 4 /* SHOW_TEXT */);
  let total = 0;
  for (let n = walker.nextNode(); n && total < 400_000; n = walker.nextNode()) {
    const p = n.parentElement?.tagName;
    if (p === 'SCRIPT' || p === 'STYLE' || p === 'NOSCRIPT' || p === 'TEMPLATE') continue;
    const t = n.nodeValue ?? '';
    out.push(t); total += t.length;
  }
  return out.join(' ');
}

export function pageSignals(doc: Document, main: Element | null, base: string): PageSignals {
  // Whole-body word count, without scripts and styles.
  const body = doc.body?.cloneNode(true) as Element | undefined;
  body?.querySelectorAll('script, style, noscript, template, svg').forEach((e) => e.remove());
  const textWords = body ? words(spacedText(body)) : 0;

  const scope = main ?? doc.body;
  const headings: PageSignals['headings'] = [];
  const questions: PageSignals['questions'] = [];
  scope?.querySelectorAll('h2, h3, h4').forEach((h) => {
    const t = clean(h.textContent).slice(0, 120);
    if (!t) return;
    if (headings.length < MAX_HEADINGS) headings.push({ l: Number(h.tagName[1]) as 2 | 3 | 4, t });
    if (questions.length < 30 && isQuestion(t)) {
      // The answer: text of the following siblings up to the next heading (first passage only).
      let answer = '';
      for (let el = h.nextElementSibling; el && !/^H[1-6]$/.test(el.tagName) && !answer; el = el.nextElementSibling) answer = clean(el.textContent);
      questions.push({ q: t, answerWords: words(answer) });
    }
  });

  const nodes = jsonLd(doc);
  let published: string | null = null, modified: string | null = null, dateSource: string | null = null;
  let author: string | null = null, authorUrl: string | null = null, authorSource: string | null = null, reviewer: string | null = null;
  let organisation: PageSignals['organisation'] = null;
  for (const n of nodes) {
    const types = typesOf(n['@type']);
    if (types.some((t) => CREATIVE.test(t))) {
      if (!published && isoDate(n.datePublished)) { published = isoDate(n.datePublished); dateSource = 'JSON-LD'; }
      if (!modified && isoDate(n.dateModified)) { modified = isoDate(n.dateModified); dateSource = dateSource ?? 'JSON-LD'; }
      if (!author && nameOf(n.author)) { author = nameOf(n.author); authorUrl = urlOf(n.author); authorSource = 'JSON-LD'; }
      if (!reviewer && nameOf(n.reviewedBy)) reviewer = nameOf(n.reviewedBy);
    }
    if (!organisation && types.some((t) => OWNER_ENTITY_TYPES.has(t))) {
      organisation = {
        type: types.find((t) => OWNER_ENTITY_TYPES.has(t))!, name: nameOf(n.name ?? null) ?? (typeof n.name === 'string' ? n.name : null),
        telephone: typeof n.telephone === 'string' ? clean(n.telephone).slice(0, 40) : null, address: addressOf(n.address),
        sameAs: Array.isArray(n.sameAs) ? n.sameAs.length : typeof n.sameAs === 'string' ? 1 : 0,
      };
    }
  }
  const meta = (sel: string) => clean(doc.querySelector(sel)?.getAttribute('content'));
  if (!published && isoDate(meta('meta[property="article:published_time" i]'))) { published = isoDate(meta('meta[property="article:published_time" i]')); dateSource = 'meta'; }
  if (!modified && isoDate(meta('meta[property="article:modified_time" i], meta[property="og:updated_time" i]'))) { modified = isoDate(meta('meta[property="article:modified_time" i], meta[property="og:updated_time" i]')); dateSource = dateSource ?? 'meta'; }
  if (!published) {
    const t = scope?.querySelector('time[datetime]') ?? doc.querySelector('[itemprop="datePublished"]');
    const v = isoDate(t?.getAttribute('datetime') ?? t?.getAttribute('content'));
    if (v) { published = v; dateSource = dateSource ?? 'time element'; }
  }
  if (!author && meta('meta[name="author" i]')) { author = meta('meta[name="author" i]').slice(0, 80); authorSource = 'meta'; }
  const relAuthor = doc.querySelector('a[rel~="author" i][href]');
  if (relAuthor) {
    try { authorUrl = authorUrl ?? new URL(relAuthor.getAttribute('href')!, base).href; } catch { /* ignore */ }
    if (!author && clean(relAuthor.textContent)) { author = clean(relAuthor.textContent).slice(0, 80); authorSource = 'rel=author'; }
  }
  if (!author) {
    const byline = doc.querySelector('[itemprop="author"], .byline, .author-name, .post-author, .entry-author, .article-author, [class~="author"]');
    const t = clean(byline?.textContent).slice(0, 100);
    const m = BYLINE.exec(t);
    if (m || (t && t.split(' ').length <= 6)) { author = (m ? m[1] : t).slice(0, 80); authorSource = 'byline'; }
  }

  const mainText = clean(spacedText(scope)).slice(0, 200_000);
  if (!reviewer) { const m = REVIEWED_BY.exec(mainText); if (m) reviewer = clean(m.slice(1).find(Boolean)).slice(0, 60); }
  const credentials = [...new Set([...mainText.matchAll(CREDENTIALS)].map((m) => m[0].toLowerCase().replace(/\s+/g, ' ')))].slice(0, 6);
  const experience = [...new Set([...mainText.matchAll(EXPERIENCE)].map((m) => m[0].toLowerCase()))].slice(0, 4);

  const ids: string[] = [];
  doc.querySelectorAll('[id], a[name]').forEach((el) => {
    if (ids.length >= MAX_IDS) return;
    const v = el.getAttribute('id') || el.getAttribute('name') || '';
    if (v && v.length <= 120) ids.push(v);
  });
  const fragments: PageSignals['fragments'] = [];
  const seen = new Set<string>();
  doc.querySelectorAll('a[href*="#"]').forEach((a) => {
    if (fragments.length >= MAX_FRAGMENTS) return;
    try {
      const u = new URL(a.getAttribute('href')!, base);
      if (!/^https?:$/.test(u.protocol)) return;
      let frag = u.hash.slice(1);
      try { frag = decodeURIComponent(frag); } catch { /* keep raw */ }
      if (ignoredFragment(frag)) return;
      u.hash = '';
      const k = `${u.href}#${frag}`;
      if (seen.has(k)) return;
      seen.add(k);
      fragments.push({ url: u.href, frag });
    } catch { /* invalid URL */ }
  });

  return { textWords, headings, questions, published, modified, dateSource, author, authorUrl, authorSource, reviewer, credentials, experience, organisation, ids, fragments };
}
