// lib/checks/readability.ts
//
// Flesch Reading Ease with the published per-language adaptations.
// Languages without a validated formula get no score instead of an
// English formula applied to the wrong language.

import type { ReadabilityData } from '../audit/types';

interface Formula {
  name: string;
  /** score = a − b·ASL − c·ASW (ASL = words per sentence, ASW = syllables per word) */
  a: number;
  b: number;
  c: number;
  vowels: RegExp;
}

const FORMULAS: Record<string, Formula> = {
  en: { name: 'Flesch Reading Ease', a: 206.835, b: 1.015, c: 84.6, vowels: /[aeiouy]+/g },
  de: { name: 'Flesch (Amstad)', a: 180, b: 1, c: 58.5, vowels: /(?:[aeiouyäöü]|ei|ie|eu|äu|au)+/g },
  es: { name: 'Szigriszt-Pazos', a: 206.835, b: 1, c: 62.3, vowels: /[aeiouáéíóúü]+/g },
  fr: { name: 'Kandel & Moles', a: 207, b: 1.015, c: 73.6, vowels: /[aeiouyàâéèêëîïôûùü]+/g },
  it: { name: 'Franchina-Vacca', a: 206, b: 1, c: 65, vowels: /[aeiouàèéìíòóùú]+/g },
  nl: { name: 'Flesch-Douma', a: 206.835, b: 0.93, c: 77, vowels: /(?:[aeiouyäëïöü]|ij)+/g },
  pt: { name: 'Flesch (Martins)', a: 248.835, b: 1.015, c: 84.6, vowels: /[aeiouáàâãéêíóôõú]+/g },
  ru: { name: 'Flesch (Oborneva)', a: 206.835, b: 1.3, c: 60.1, vowels: /[аеёиоуыэюя]+/g },
};

export const readabilitySupported = (lang: string | null | undefined): boolean => !!lang && lang in FORMULAS;

function syllables(word: string, lang: string, formula: Formula): number {
  const w = word.toLowerCase();
  if (lang === 'en') {
    if (w.length <= 3) return 1;
    const trimmed = w.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, '').replace(/^y/, '');
    return Math.max(1, (trimmed.match(formula.vowels) || []).length);
  }
  if (lang === 'ru') return Math.max(1, (w.match(/[аеёиоуыэюя]/g) || []).length);
  return Math.max(1, (w.match(formula.vowels) || []).length);
}

function grade(score: number): string {
  if (score >= 90) return 'Very easy';
  if (score >= 80) return 'Easy';
  if (score >= 70) return 'Fairly easy';
  if (score >= 60) return 'Standard';
  if (score >= 50) return 'Fairly difficult';
  if (score >= 30) return 'Difficult';
  return 'Very difficult';
}

const EMPTY = (reason: string, language: string | null): ReadabilityData => ({
  fleschScore: 0,
  fleschGrade: reason,
  avgSentenceLength: 0,
  avgSyllablesPerWord: 0,
  complexWordPercentage: 0,
  language: language || undefined,
});

export function calculateReadability(text: string, lang: string | null): ReadabilityData {
  const formula = lang ? FORMULAS[lang] : undefined;
  if (!lang || !formula) return EMPTY('Not available for this language', lang);

  const clean = text.replace(/\s+/g, ' ').trim();
  // Sentence ends: . ! ? … followed by whitespace or end of text (keeps "3.5" and "z.B." together).
  const sentences = clean.split(/(?<=[.!?…])\s+(?=[\p{Lu}\p{N}"„«(])/u).filter((s) => /\p{L}/u.test(s));
  const words = clean.split(/\s+/).map((w) => w.replace(/[^\p{L}]/gu, '')).filter((w) => w.length >= 1);

  if (words.length < 50 || sentences.length < 3) return EMPTY('Not enough text', lang);

  let totalSyllables = 0;
  let complex = 0;
  for (const word of words) {
    const s = syllables(word, lang, formula);
    totalSyllables += s;
    if (s >= 3) complex++;
  }

  const asl = words.length / sentences.length;
  const asw = totalSyllables / words.length;
  // Floor at 1 so a computed score is never confused with "no score" (0).
  const score = Math.max(1, Math.min(100, formula.a - formula.b * asl - formula.c * asw));

  return {
    fleschScore: Math.round(score * 10) / 10,
    fleschGrade: `${grade(score)} (${formula.name})`,
    avgSentenceLength: Math.round(asl * 10) / 10,
    avgSyllablesPerWord: Math.round(asw * 100) / 100,
    complexWordPercentage: Math.round((complex / words.length) * 1000) / 10,
    language: lang,
  };
}
