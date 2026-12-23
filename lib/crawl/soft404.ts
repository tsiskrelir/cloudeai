// lib/crawl/soft404.ts
//
// Soft 404 detection from several signals. A page is never flagged on one
// weak hint (a short page, "404" somewhere in an article title): it needs an
// error-page title on a page without real content, or the same content as the
// site's own answer to a URL that cannot exist.
//
// Missing-page probes are classified strictly: only 404/410 (and other 4xx a
// search engine treats the same way) count as correct; 401, 403, 429, 5xx,
// timeouts and loops are inconclusive, never a pass.
import { similarity } from './hash';
import type { CrawledPage, RedirectHop } from './types';

/** A request for a URL that cannot exist, and the answer. */
export interface MissingProbe {
  url: string;
  /** The folder the probe was made in ("/", "/de/", "/blog/"). */
  base: string;
  status: number;
  finalUrl: string;
  redirects: number;
  chain?: RedirectHop[];
  title: string | null;
  h1?: string | null;
  wordCount: number;
  contentHash: string | null;
  minhash: number[] | null;
  error?: string;
}

export function toProbe(p: CrawledPage, base: string): MissingProbe {
  return {
    url: p.url, base, status: p.status, finalUrl: p.finalUrl, redirects: p.redirects.length, chain: p.redirects,
    title: p.title, h1: p.h1[0] ?? null, wordCount: p.wordCount, contentHash: p.contentHash, minhash: p.minhash,
    ...(p.error ? { error: p.error } : {}),
  };
}

export type ProbeClass = 'correct' | 'soft-404' | 'redirect-home' | 'redirect' | 'inconclusive';
export interface ProbeVerdict { cls: ProbeClass; detail: string }

export const PROBE_LABEL: Record<ProbeClass, string> = {
  correct: 'Correct missing-page response',
  'soft-404': 'Probable soft 404 (answers 200)',
  'redirect-home': 'Unrelated redirect (to the home page)',
  redirect: 'Unrelated redirect',
  inconclusive: 'Inconclusive',
};

/** How a probe answered. `homeKey` is the normalised start URL; `key` normalises URLs the same way. */
export function classifyProbe(p: MissingProbe, homeKey: string, key: (u: string) => string | null): ProbeVerdict {
  if (p.error && !p.status) return { cls: 'inconclusive', detail: `The request failed: ${p.error}` };
  const s = p.status;
  if (s === 404 || s === 410) return { cls: 'correct', detail: `Answers ${s}${p.redirects ? ` after ${p.redirects} redirect${p.redirects === 1 ? '' : 's'}` : ''}` };
  if (s === 401 || s === 403 || s === 407) return { cls: 'inconclusive', detail: `Answers ${s}: access is restricted (often a firewall or bot protection), so missing-page handling could not be tested` };
  if (s === 429) return { cls: 'inconclusive', detail: 'Answers 429: the server limited the requests; test again later or crawl more slowly' };
  if (s >= 500) return { cls: 'inconclusive', detail: `Answers ${s}: a server error is not a valid answer for a missing page, and it hides how the site handles one` };
  if (s >= 400) return { cls: 'correct', detail: `Answers ${s}. Search engines treat it like 404; 404 or 410 says it more clearly` };
  if (s >= 300) return { cls: 'inconclusive', detail: `Stops at ${s} (redirect loop or too many redirects)` };
  if (s >= 200 && s < 300) {
    if (p.redirects > 0) {
      const end = key(p.finalUrl);
      return end === homeKey
        ? { cls: 'redirect-home', detail: 'Redirects to the home page, which answers 200' }
        : { cls: 'redirect', detail: `Redirects to ${p.finalUrl}, which answers 200` };
    }
    return { cls: 'soft-404', detail: `Answers ${s}${p.title ? ` with the title "${p.title}"` : ''}` };
  }
  return { cls: 'inconclusive', detail: p.error ? `The request failed: ${p.error}` : 'No answer' };
}

/** Site-level verdict: the most serious class any probe got; inconclusive only when nothing was conclusive. */
export function siteProbeClass(verdicts: ProbeVerdict[]): ProbeClass | 'untested' {
  if (!verdicts.length) return 'untested';
  for (const c of ['soft-404', 'redirect-home', 'redirect', 'correct'] as ProbeClass[]) if (verdicts.some((v) => v.cls === c)) return c;
  return 'inconclusive';
}

// Titles and headings of error pages. Stricter than "mentions 404": the
// phrase has to be what the title says, not a topic it discusses.
const ERROR_TITLE: RegExp[] = [
  /^\W*(?:error\s*)?(?:404|410)\b/i,
  /^\W*(?:oops|whoops|sorry|uh[- ]oh)\b.{0,40}\b(?:not found|404|doesn['’]t exist|does not exist|can['’]t be found|cannot be found|could not be found|missing)/i,
  /\b(?:page|file|document|url|content|post|product|article)\s+(?:not found|(?:does not|doesn['’]t) exist|(?:can(?:not|['’]t)|could not|couldn['’]t) be found|is (?:no longer available|missing|gone))\b/i,
  /^\W*not found\W*$/i,
  /\bseite\s+(?:wurde\s+)?nicht\s+gefunden\b|\bseite\s+existiert\s+nicht\b|^\W*fehler\s*404\b/i,
  /\bp[áa]gina\s+no\s+(?:encontrada|existe)\b|\bno\s+se\s+(?:encontr[óo]|pudo\s+encontrar)\s+la\s+p[áa]gina\b/i,
  /\bp[áa]gina\s+n[ãa]o\s+(?:encontrada|existe)\b/i,
  /страниц\S*\s+не\s+(?:найден\S*|существует)|ошибка\s+404/i,
  /сторінк\S*\s+не\s+(?:знайден\S*|існує)/i,
  /გვერდი\s+(?:ვერ|არ)\s+მოიძებნა|გვერდი\s+არ\s+არსებობს/,
];
// Empty listings and searches: a weaker signal, common on real category pages too.
// (\b only works next to Latin letters in JavaScript, so the other scripts have none.)
const NO_RESULTS = /\b(?:no (?:results|products|items|posts|entries)(?: (?:were )?found)?|nothing (?:was )?found|keine (?:ergebnisse|produkte|beiträge)|ning[úu]n resultado|sin resultados|nenhum resultado)|ничего не найдено|нет результатов|нічого не знайдено|შედეგი ვერ მოიძებნა/i;
// The same wording in body text.
const BODY_ERROR = /(?:the page you (?:are|were|'re) looking for|this page (?:does not|doesn['’]t) exist|page (?:could not|couldn['’]t|cannot|can['’]t) be found|404 error|error 404|page not found|die (?:gesuchte|angeforderte) seite|seite nicht gefunden|la p[áa]gina que (?:buscas|busca)|p[áa]gina n[ãa]o encontrada|страница не найдена|сторінку не знайдено|გვერდი ვერ მოიძებნა)/i;

export function errorTitle(text: string | null | undefined): string | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  for (const re of ERROR_TITLE) { const m = t.match(re); if (m) return m[0].trim(); }
  return null;
}

export interface Soft404Input {
  url: string;
  title: string | null;
  h1: string | null;
  wordCount: number;
  contentHash: string | null;
  minhash: number[] | null;
  /** The first passages of the main content, for wording checks. */
  text?: string;
}
export interface Soft404Signal { kind: 'error-title' | 'template' | 'body-wording' | 'no-results' | 'thin'; detail: string; weight: number }
export interface Soft404Result {
  level: 'probable' | 'suspected';
  confidence: number;
  score: number;
  signals: Soft404Signal[];
  /** Similarity to the site's missing-page answer, 0..1, when one was compared. */
  templateSimilarity: number | null;
  fix: string;
}

/** Words of real content below which an error title counts in full. */
const SHORT = 150;

/**
 * Soft 404 assessment of one page that answered 200 with HTML. `templates` are
 * probe answers that were 200 without a redirect: only those show the site's
 * error page. A probe that redirected shows its destination page (often the
 * home page) and is never used as a template.
 */
export function assessSoft404(p: Soft404Input, templates: MissingProbe[], ctx: { medianWords: number }): Soft404Result | null {
  const signals: Soft404Signal[] = [];
  const short = p.wordCount < SHORT;
  const t = errorTitle(p.title) ?? errorTitle(p.h1);
  if (t) signals.push({ kind: 'error-title', detail: `Error-page wording in the ${errorTitle(p.title) ? 'title' : 'main heading'}: "${t}"`, weight: short ? 3 : 1 });
  else if (short && (NO_RESULTS.test(p.title ?? '') || NO_RESULTS.test(p.h1 ?? ''))) signals.push({ kind: 'no-results', detail: `Empty-results wording in the title or heading with ${p.wordCount} words of content`, weight: 2 });

  let best: number | null = null;
  for (const tpl of templates) {
    let sim = 0;
    if (tpl.contentHash && p.contentHash && tpl.contentHash === p.contentHash) sim = 1;
    else if (tpl.minhash && p.minhash && tpl.minhash.length === p.minhash.length) sim = similarity(tpl.minhash, p.minhash);
    if (best === null || sim > best) best = sim;
  }
  if (best !== null && best >= 0.8) signals.push({ kind: 'template', detail: best === 1 ? "The same main content as the site's answer to a URL that cannot exist" : `${Math.round(best * 100)}% similar to the site's answer to a URL that cannot exist`, weight: best === 1 ? 4 : best >= 0.9 ? 3 : 2 });

  if (short && p.text && BODY_ERROR.test(p.text)) signals.push({ kind: 'body-wording', detail: `Error wording in the page text: "${p.text.match(BODY_ERROR)![0]}"`, weight: 1 });
  if (p.wordCount < 30 && ctx.medianWords >= 150) signals.push({ kind: 'thin', detail: `Almost no main content (${p.wordCount} words; the site's median is ${ctx.medianWords})`, weight: 1 });

  // Supporting signals (wording in the text, little content) never flag a page alone.
  if (!signals.some((s) => s.kind === 'error-title' || s.kind === 'template' || s.kind === 'no-results')) return null;
  const score = signals.reduce((n, s) => n + s.weight, 0);
  if (score < 3) return null;
  const level = score >= 4 ? 'probable' : 'suspected';
  const confidence = Math.min(0.95, 0.35 + score * 0.12);
  const fix = signals.some((s) => s.kind === 'no-results')
    ? 'If the listing is empty for good, answer 404 or 410 or add noindex; if it is temporarily empty, show related items instead'
    : 'If the page no longer exists, answer 404 or 410 (or redirect it to a close replacement); if it is a real page, give it real content and a fitting title';
  return { level, confidence, score, signals, templateSimilarity: best, fix };
}

/**
 * Folders to probe: the root, language folders and the largest sections,
 * at most `budget`, leaving out folders robots.txt disallows.
 */
export function probeBases(urls: string[], origin: string, opts: { budget?: number; allowed?: (path: string) => boolean } = {}): string[] {
  const budget = opts.budget ?? 5;
  const allowed = opts.allowed ?? (() => true);
  const lang = /^(?:[a-z]{2}|[a-z]{2}-[a-z]{2,4})$/i;
  const counts = new Map<string, number>();
  const langs = new Map<string, number>();
  for (const u of urls) {
    let url: URL;
    try { url = new URL(u); } catch { continue; }
    if (url.origin !== origin) continue;
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 2 && !(parts.length === 1 && url.pathname.endsWith('/'))) continue;
    const first = parts[0].toLowerCase();
    if (lang.test(first)) {
      langs.set(`/${first}/`, (langs.get(`/${first}/`) ?? 0) + 1);
      if (parts.length > 2) counts.set(`/${first}/${parts[1].toLowerCase()}/`, (counts.get(`/${first}/${parts[1].toLowerCase()}/`) ?? 0) + 1);
    } else if (parts.length >= 2) counts.set(`/${first}/`, (counts.get(`/${first}/`) ?? 0) + 1);
  }
  const out = ['/'];
  const add = (b: string) => { if (out.length < budget && !out.includes(b) && allowed(b + 'x')) out.push(b); };
  [...langs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).forEach(([b]) => add(b));
  [...counts.entries()].sort((a, b) => b[1] - a[1]).forEach(([b]) => add(b));
  return out.filter((b) => b === '/' || allowed(b + 'x'));
}

/** A path inside `base` that cannot exist. */
export function probePath(base: string, token: string): string {
  return `${base.endsWith('/') ? base : base + '/'}${token}-seo-audit-missing-page-check/`;
}
