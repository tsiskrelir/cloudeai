// lib/audit/analyzers/international.ts
import { contradictsDeclared, baseLang, sameLanguage } from '../../checks/language';
import type { LanguageGuess } from '../../checks/language';
import type { HreflangTag, InternationalData } from '../types';
import { normalizeUrlForComparison } from '../shared';
import { hreflangsFromLinkHeader } from '../../checks/hreflang';
import { hreflangCodeProblem } from '../../checks/isoCodes';

export function analyzeInternational(doc: Document, sourceUrl: string, canonicalHref: string | null, htmlLang: string | null, languageGuess: LanguageGuess, linkHeader?: string | null): InternationalData {
  // Google reads hreflang from <head> and from the HTTP Link header; both count.
  const hreflangs: HreflangTag[] = [
    ...Array.from(doc.querySelectorAll('head link[rel~="alternate" i][hreflang]')).map((link) => ({ hreflang: (link.getAttribute('hreflang') || '').trim(), href: (link.getAttribute('href') || '').trim() })),
    ...hreflangsFromLinkHeader(linkHeader).map((h) => ({ ...h, source: 'header' as const })),
  ];
  const hasXDefault = hreflangs.some((h) => h.hreflang.toLowerCase() === 'x-default');
  const sourceUrlNormalized = normalizeUrlForComparison(sourceUrl);
  let canonicalNormalized = '';
  try { if (canonicalHref) canonicalNormalized = normalizeUrlForComparison(new URL(canonicalHref, doc.baseURI).href); } catch {}
  const canonicalInHreflang = !canonicalHref || (!!canonicalNormalized && hreflangs.some((h) => normalizeUrlForComparison(h.href) === canonicalNormalized));

  // URLs that are "this page" for hreflang. Google indexes the canonical and
  // reads hreflang there, so a fetched variant (?utm_source=..., missing
  // trailing slash) is judged by its canonical's entry. Only for a real source
  // URL: in pasted HTML the canonical does not prove where the HTML came from.
  const selfUrls = new Set([sourceUrlNormalized, sourceUrlNormalized ? canonicalNormalized : ''].filter(Boolean));
  const isSelf = (href: string) => selfUrls.has(normalizeUrlForComparison(href));
  const hasSelfReference = hreflangs.some((h) => isSelf(h.href));

  let langMatchesHreflang = true;
  if (sourceUrlNormalized && htmlLang && hreflangs.length > 0) {
    const langCode = htmlLang.toLowerCase().split('-')[0];
    langMatchesHreflang = hreflangs.some((h) => h.hreflang?.toLowerCase().split('-')[0] === langCode && isSelf(h.href));
  }

  // Does the content clearly contradict the language this page's own hreflang declares?
  let contentMatchesHreflang = true;
  let selfHreflangLang: string | null = null;
  const selfHreflang = hreflangs.find((h) => h.hreflang.toLowerCase() !== 'x-default' && isSelf(h.href));
  if (selfHreflang) {
    selfHreflangLang = baseLang(selfHreflang.hreflang);
    contentMatchesHreflang = !contradictsDeclared(selfHreflangLang, languageGuess);
  }

  const issues: string[] = [];

  // A conflict is the same hreflang code pointing to two different URLs.
  // "de" plus "de-AT" is a normal setup (generic German + Austria), not a duplicate.
  const duplicateHreflangs: string[] = [];
  const urlsByCode = new Map<string, Set<string>>();
  hreflangs.forEach((h) => {
    const code = h.hreflang.toLowerCase();
    if (!code) return;
    const set = urlsByCode.get(code) || new Set<string>();
    set.add(normalizeUrlForComparison(h.href));
    urlsByCode.set(code, set);
  });
  urlsByCode.forEach((urls, code) => {
    if (urls.size > 1) duplicateHreflangs.push(`${code} → ${urls.size} different URLs`);
  });

  // Hreflang targets with query strings or fragments are often not the canonical URL.
  const nonCanonicalHreflangs: string[] = [];
  const relative: string[] = [];
  const invalidCodes: string[] = [];
  const nonIsoCodes: string[] = [];
  hreflangs.forEach((h) => {
    if (!/^https?:\/\//i.test(h.href)) relative.push(h.href || '(empty)');
    else {
      try {
        const url = new URL(h.href);
        if (url.search.length > 1) nonCanonicalHreflangs.push(`${h.hreflang}: has query params (${url.search})`);
        if (url.hash.length > 1) nonCanonicalHreflangs.push(`${h.hreflang}: has fragment (${url.hash})`);
      } catch {
        relative.push(h.href);
      }
    }
    // Language (ISO 639-1), optional script, optional region (ISO 3166-1 alpha-2 or UN M.49). Case does not matter.
    if (h.hreflang.toLowerCase() !== 'x-default' && !/^[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?$/i.test(h.hreflang)) invalidCodes.push(h.hreflang || '(empty)');
    else {
      // Well-formed, but not a code Google supports (en-UK, jp, es-419, ...).
      const problem = hreflangCodeProblem(h.hreflang);
      if (problem && !nonIsoCodes.includes(problem)) nonIsoCodes.push(problem);
    }
  });
  if (relative.length > 0) issues.push(`Hreflang must use absolute URLs: ${relative.slice(0, 3).join(', ')}`);
  if (invalidCodes.length > 0) issues.push(`Invalid hreflang code(s): ${invalidCodes.slice(0, 5).join(', ')}`);

  // Share of the text written in the language the page's own hreflang (else <html lang>) declares.
  const contentLanguages = languageGuess.shares ?? [];
  const declaredForContent = selfHreflangLang ?? (hreflangs.length ? baseLang(htmlLang) : null);
  const declaredShare = declaredForContent ? (contentLanguages.find((x) => sameLanguage(x.lang, declaredForContent))?.share ?? 0) : null;
  return { hreflangs, hasXDefault, hasSelfReference, canonicalInHreflang, langMatchesHreflang, contentMatchesHreflang, selfHreflangLang, issues, duplicateHreflangs, nonCanonicalHreflangs, nonIsoCodes, contentLanguages, declaredForContent, declaredShare };
}

