// lib/checks/language.ts
//
// Content language detection. Uses franc-min (trigram statistics) for
// Latin, Cyrillic and Arabic script languages, and the writing system itself
// for scripts that belong to one language (Georgian, Greek, Hebrew, ...).
// Detection is only reported as "confident" when there is enough text and a
// clear winner, so mismatch checks don't fire on short or mixed pages.

import { francAll } from 'franc-min';

const ISO3_TO_1: Record<string, string> = {
  arb: 'ar', azj: 'az', bel: 'be', bos: 'bs', bul: 'bg', ces: 'cs', ckb: 'ku', deu: 'de', eng: 'en',
  fra: 'fr', hau: 'ha', hin: 'hi', hrv: 'hr', hun: 'hu', ibo: 'ig', ind: 'id', ita: 'it', jav: 'jv',
  kaz: 'kk', kin: 'rw', mar: 'mr', nld: 'nl', npi: 'ne', nya: 'ny', pbu: 'ps', pes: 'fa', plt: 'mg',
  pol: 'pl', por: 'pt', ron: 'ro', rus: 'ru', som: 'so', spa: 'es', srp: 'sr', sun: 'su', swe: 'sv',
  swh: 'sw', tgl: 'tl', tur: 'tr', ukr: 'uk', urd: 'ur', uzn: 'uz', vie: 'vi', yor: 'yo', zlm: 'ms',
  zul: 'zu',
};

/** Languages franc-min can tell apart. A declared language outside this set is never "contradicted". */
const DETECTABLE = new Set(Object.values(ISO3_TO_1));

/** Codes that name the same or mutually intelligible written language. */
const EQUIVALENT: string[][] = [
  ['bs', 'hr', 'sr', 'sh', 'cnr'],
  ['ms', 'id', 'zsm'],
  ['no', 'nb', 'nn'],
  ['fa', 'prs'],
  ['tl', 'fil'],
  ['iw', 'he'],
  ['in', 'id'],
];

export const LANG_NAMES: Record<string, string> = {
  ar: 'Arabic', az: 'Azerbaijani', be: 'Belarusian', bg: 'Bulgarian', bs: 'Bosnian', cs: 'Czech', de: 'German',
  el: 'Greek', en: 'English', es: 'Spanish', fa: 'Persian', fr: 'French', he: 'Hebrew', hi: 'Hindi', hr: 'Croatian',
  hu: 'Hungarian', hy: 'Armenian', id: 'Indonesian', it: 'Italian', ja: 'Japanese', ka: 'Georgian', kk: 'Kazakh',
  ko: 'Korean', ms: 'Malay', nl: 'Dutch', pl: 'Polish', pt: 'Portuguese', ro: 'Romanian', ru: 'Russian',
  sr: 'Serbian', sv: 'Swedish', th: 'Thai', tl: 'Tagalog', tr: 'Turkish', uk: 'Ukrainian', ur: 'Urdu',
  uz: 'Uzbek', vi: 'Vietnamese', zh: 'Chinese',
};

export const langName = (code: string | null | undefined): string => (code ? LANG_NAMES[code] || code : 'unknown');

/** "de-AT" → "de", "zh_Hant" → "zh". */
export function baseLang(code: string | null | undefined): string | null {
  if (!code) return null;
  const base = code.trim().toLowerCase().split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(base) ? base : null;
}

export function sameLanguage(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = baseLang(a);
  const y = baseLang(b);
  if (!x || !y) return true;
  if (x === y) return true;
  return EQUIVALENT.some((group) => group.includes(x) && group.includes(y));
}

type Script = 'latin' | 'cyrillic' | 'georgian' | 'armenian' | 'greek' | 'hebrew' | 'arabic' | 'thai' | 'hangul' | 'kana' | 'han' | 'devanagari' | 'other';

const SCRIPT_RANGES: [Script, RegExp][] = [
  ['latin', /[A-Za-z\u00C0-\u024F]/g],
  ['cyrillic', /[\u0400-\u04FF]/g],
  ['georgian', /[\u10A0-\u10FF\u1C90-\u1CBF]/g],
  ['armenian', /[\u0530-\u058F]/g],
  ['greek', /[\u0370-\u03FF]/g],
  ['hebrew', /[\u0590-\u05FF]/g],
  ['arabic', /[\u0600-\u06FF\u0750-\u077F]/g],
  ['thai', /[\u0E00-\u0E7F]/g],
  ['hangul', /[\uAC00-\uD7AF\u1100-\u11FF]/g],
  ['kana', /[\u3040-\u30FF]/g],
  ['han', /[\u4E00-\u9FFF]/g],
  ['devanagari', /[\u0900-\u097F]/g],
];

/** Scripts used by one language only. */
const SCRIPT_LANG: Partial<Record<Script, string>> = {
  georgian: 'ka', armenian: 'hy', greek: 'el', hebrew: 'he', thai: 'th', hangul: 'ko',
};

/** Which languages are normally written in which script. */
const LANG_SCRIPT: Record<string, Script> = {
  ka: 'georgian', hy: 'armenian', el: 'greek', he: 'hebrew', yi: 'hebrew', th: 'thai', ko: 'hangul', ja: 'kana',
  zh: 'han', ru: 'cyrillic', uk: 'cyrillic', be: 'cyrillic', bg: 'cyrillic', mk: 'cyrillic', kk: 'cyrillic',
  ar: 'arabic', fa: 'arabic', ur: 'arabic', ps: 'arabic', hi: 'devanagari', mr: 'devanagari', ne: 'devanagari',
};

export function scriptCounts(text: string): Record<Script, number> {
  const counts = {} as Record<Script, number>;
  for (const [script, re] of SCRIPT_RANGES) counts[script] = (text.match(re) || []).length;
  return counts;
}

/** The script most letters are written in, or null if there are too few letters. */
export function dominantScript(text: string, minLetters = 5): Script | null {
  const counts = scriptCounts(text);
  // Japanese mixes kana and kanji: any real amount of kana means Japanese.
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (total < minLetters) return null;
  if (counts.kana > total * 0.1) return 'kana';
  let best: Script = 'other';
  let bestCount = 0;
  for (const [script, n] of Object.entries(counts) as [Script, number][]) {
    if (n > bestCount) {
      best = script;
      bestCount = n;
    }
  }
  return bestCount >= total * 0.5 ? best : null;
}

export function expectedScript(lang: string | null | undefined): Script | null {
  const base = baseLang(lang);
  if (!base) return null;
  return LANG_SCRIPT[base] || (DETECTABLE.has(base) || /^[a-z]{2}$/.test(base) ? 'latin' : null);
}

export interface LanguageGuess {
  /** ISO 639-1 code where one exists, else ISO 639-3. Null when unknown. */
  lang: string | null;
  /** True only when there was enough text and a clear winner. */
  confident: boolean;
  script: Script | null;
  /**
   * Languages of the text by share of letters (chunks detected one by one),
   * largest first. Languages under MIN_LANGUAGE_SHARE are left out: a few
   * English terms in German or Georgian text do not make the page English.
   */
  shares?: { lang: string; share: number }[];
}

/** A language below this share of the text is not counted as a language of the page. */
export const MIN_LANGUAGE_SHARE = 0.1;

/** Splits text into ~200-character chunks at word boundaries. */
function chunksOf(sample: string, size = 200): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const word of sample.split(' ')) {
    current += (current ? ' ' : '') + word;
    if (current.length >= size) { chunks.push(current); current = ''; }
  }
  if (current.trim()) chunks.push(current);
  return chunks;
}

function chunkLanguage(chunk: string): string | null {
  const script = dominantScript(chunk);
  if (!script) return null;
  const byScript = SCRIPT_LANG[script] ?? (script === 'kana' ? 'ja' : script === 'han' ? 'zh' : null);
  if (byScript) return byScript;
  const [top, second] = francAll(chunk, { minLength: 20 });
  const g = top?.[0];
  if (!g || g === 'und') return null;
  // Menus and run-together labels ("AgentPluginOpen Source") score almost the same
  // for several languages: such a chunk says nothing about the page language.
  if (second && second[1] >= 0.95 && !sameLanguage(ISO3_TO_1[second[0]] || second[0], ISO3_TO_1[g] || g)) return null;
  return ISO3_TO_1[g] || g;
}

/** Share of each language in the text, by letters; languages under MIN_LANGUAGE_SHARE dropped. */
export function languageShares(text: string): { lang: string; share: number }[] {
  const sample = text.replace(/\s+/g, ' ').trim().slice(0, 8000);
  const letters = new Map<string, number>();
  let total = 0;
  for (const chunk of chunksOf(sample)) {
    const n = Object.values(scriptCounts(chunk)).reduce((a, b) => a + b, 0);
    const lang = chunkLanguage(chunk);
    if (!lang || !n) continue;
    letters.set(lang, (letters.get(lang) ?? 0) + n);
    total += n;
  }
  if (!total) return [];
  return [...letters.entries()]
    .map(([lang, n]) => ({ lang, share: Math.round((n / total) * 100) / 100 }))
    .filter((x) => x.share >= MIN_LANGUAGE_SHARE)
    .sort((a, b) => b.share - a.share);
}

export function detectLanguage(text: string): LanguageGuess {
  const sample = text.replace(/\s+/g, ' ').trim().slice(0, 4000);
  const shares = languageShares(text);
  const script = dominantScript(sample);
  if (!script) return shares[0] && shares[0].share >= 0.5 ? { lang: shares[0].lang, confident: false, script: null, shares } : { lang: null, confident: false, script: null, shares };

  const letters = Object.values(scriptCounts(sample)).reduce((a, b) => a + b, 0);

  const scriptLang = SCRIPT_LANG[script];
  if (scriptLang) return { lang: scriptLang, confident: letters >= 40, script, shares };
  if (script === 'kana') return { lang: 'ja', confident: letters >= 40, script, shares };
  if (script === 'han') return { lang: 'zh', confident: letters >= 40, script, shares };

  const top = francAll(sample, { minLength: 20 })[0];
  if (!top || top[0] === 'und') return { lang: null, confident: false, script, shares };
  let lang = ISO3_TO_1[top[0]] || top[0];
  // English terminology in another language's text (under 10 %) does not make it English.
  if (lang === 'en' && !shares.some((s) => s.lang === 'en') && shares[0]) lang = shares[0].lang;

  // franc's scores get closer together the longer the text, so they are no
  // confidence measure. Instead, detect ~200-character chunks separately and
  // call it confident when at least 3 chunks exist and 70% agree.
  const chunks: string[] = [];
  let current = '';
  for (const word of sample.split(' ')) {
    current += (current ? ' ' : '') + word;
    if (current.length >= 200) {
      chunks.push(current);
      current = '';
    }
  }
  let agree = 0;
  for (const chunk of chunks) {
    const guess = francAll(chunk, { minLength: 20 })[0]?.[0];
    if (guess && sameLanguage(ISO3_TO_1[guess] || guess, lang)) agree++;
  }
  const confident = chunks.length >= 3 && agree / chunks.length >= 0.7;
  return { lang, confident, script, shares };
}

/**
 * Does the content clearly contradict the declared language?
 * Only answers yes when detection is confident and the declared language is
 * one we can actually recognise (or the writing system itself differs).
 */
export function contradictsDeclared(declared: string | null | undefined, guess: LanguageGuess): boolean {
  const base = baseLang(declared);
  if (!base || !guess.lang || !guess.confident) return false;
  if (sameLanguage(base, guess.lang)) return false;
  const declaredScript = expectedScript(base);
  if (declaredScript && guess.script && declaredScript !== guess.script) return true;
  return DETECTABLE.has(base) || base in SCRIPT_LANG || base === 'ja' || base === 'zh';
}
