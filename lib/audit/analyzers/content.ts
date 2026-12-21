// lib/audit/analyzers/content.ts
import type { AnalyzedContent } from '../shared';
import { PATTERNS } from '../../checks/patterns';
import { detectLanguage, contradictsDeclared, baseLang, dominantScript, expectedScript, scriptCounts } from '../../checks/language';
import { calculateReadability, readabilitySupported } from '../../checks/readability';

function getReadableText(doc: Document): string {
  // Clone body to avoid modifying original
  const clone = doc.body?.cloneNode(true) as HTMLElement;
  if (!clone) return '';

  // Remove non-content elements
  const removeSelectors = ['script', 'style', 'noscript', 'template', 'svg', 'code', 'pre', 'iframe', '[hidden]', '[aria-hidden="true"]'];
  removeSelectors.forEach(sel => {
    clone.querySelectorAll(sel).forEach(el => el.remove());
  });

  // Get text and clean it
  let text = clone.textContent || '';
  // Remove excessive whitespace
  text = text.replace(/\s+/g, ' ').trim();
  // Remove common non-content patterns
  text = text.replace(/\{[^}]*\}/g, ''); // Remove JSON-like content
  text = text.replace(/function\s*\([^)]*\)/g, ''); // Remove function signatures

  return text;
}

export function analyzeContent(doc: Document, htmlLower: string, title: string, htmlLang: string | null): AnalyzedContent {
  const languageGuess = detectLanguage(getReadableText(doc));
  const headings = {
    h1: Array.from(doc.querySelectorAll('h1')).map((h) => h.textContent?.trim() || ''),
    h2: Array.from(doc.querySelectorAll('h2')).map((h) => h.textContent?.trim() || ''),
    h3: Array.from(doc.querySelectorAll('h3')).map((h) => h.textContent?.trim() || ''),
    h4: Array.from(doc.querySelectorAll('h4')).map((h) => h.textContent?.trim() || ''),
    h5: Array.from(doc.querySelectorAll('h5')).map((h) => h.textContent?.trim() || ''),
    h6: Array.from(doc.querySelectorAll('h6')).map((h) => h.textContent?.trim() || ''),
  };

  // Get clean readable text (excluding scripts, styles, etc.)
  const bodyText = getReadableText(doc);
  const words = bodyText.split(/\s+/).filter((w) => w.length > 0);
  const wordCount = words.length;
  const characterCount = bodyText.length;
  const sentences = bodyText.split(/[.!?]+/).filter((s) => s.trim().length > 0);
  const paragraphs = doc.querySelectorAll('p');
  const readingTime = Math.ceil(wordCount / 200);
  const titleH1Duplicate = title.toLowerCase().trim() === (headings.h1[0]?.toLowerCase().trim() || '') && title.length > 0;

  const paragraphTexts = Array.from(paragraphs).map((p) => p.textContent?.trim() || '').filter((t) => t.length > 50);
  const duplicateParagraphs = paragraphTexts.filter((t, i, arr) => arr.indexOf(t) !== i).length;

  // Language: the declared lang is what readers and search engines are told;
  // detection only overrides it for readability when nothing usable is declared.
  const declaredLanguage = baseLang(htmlLang);
  const detectedLanguage = languageGuess.lang;
  const declaredIsWrong = contradictsDeclared(declaredLanguage, languageGuess);
  const readabilityLanguage = readabilitySupported(declaredLanguage) && !declaredIsWrong
    ? declaredLanguage
    : readabilitySupported(detectedLanguage) ? detectedLanguage : null;
  // Readability is measured on running text only: menus, buttons and footers have no
  // sentence punctuation and would read as one endless "sentence".
  const prose = Array.from(doc.querySelectorAll('p, li, blockquote, dd'))
    .filter((el) => !el.closest('nav, header, footer, aside, [role="navigation"], form') && !el.querySelector('p, li'))
    .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
    .filter((t) => t.split(' ').length >= 8)
    .map((t) => (/[.!?…:;]$/.test(t) ? t : `${t}.`))
    .join(' ');
  const readability = calculateReadability(prose, readabilityLanguage);

  // "AI phrase" density: informational only, and only for languages with a list.
  let aiScore = 0;
  const aiPhrases: string[] = [];
  const contentLang = (declaredLanguage || (languageGuess.confident ? detectedLanguage : null))?.toLowerCase().split('-')[0];
  const phraseList = contentLang === 'en' ? PATTERNS.AI_PHRASES : contentLang === 'de' ? PATTERNS.AI_PHRASES_DE : null;
  if (phraseList && wordCount > 0) {
    let hits = 0;
    phraseList.forEach((phrase) => {
      const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]");
      const matches = bodyText.match(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu'));
      if (matches) {
        hits += matches.length;
        aiPhrases.push(`"${phrase}" (${matches.length}x)`);
      }
    });
    // Phrases per 1,000 words; 10 or more per 1,000 words reads as 100.
    aiScore = Math.min(100, Math.round((hits / wordCount) * 1000 * 10));
  }

  // Title language: only flag a different writing system (Latin title on a
  // Cyrillic page, etc.). Brand names and loanwords make word-level checks unreliable.
  const visibleTitleText = headings.h1[0] || title;
  const contentScript = languageGuess.confident ? languageGuess.script : expectedScript(declaredLanguage);
  const titleScript = dominantScript(visibleTitleText, 8);
  const titleHasContentScript = contentScript ? scriptCounts(visibleTitleText)[contentScript] > 0 : true;
  const titleContentLangMismatch = !!(contentScript && titleScript && titleScript !== contentScript && !titleHasContentScript);
  const titleLanguage = titleContentLangMismatch ? detectLanguage(visibleTitleText).lang : null;

  // Keyword extraction - include Georgian, Cyrillic, German umlauts, Spanish
  // Focus on longer words (4+ chars) which are more likely to be nouns/verbs
  // Filter out page builder syntax (Elementor, WPBakery, Divi, Gutenberg, etc.)
  const pageBuilderPatterns = /^(elementor|wpb|vc_|divi|et_|fl_|fusion|avada|themify|beaver|brizy|oxygen|generateblocks|kadence|stackable|cwp|ugb|uagb|spectra|qubely|jetelements|premium|starter|starter|widget|shortcode|block|module|column|row|section|container|wrapper|inner|layout|grid|flex|content|image|text|button|icon|heading|title|spacer|divider|video|slider|carousel|gallery|accordion|tabs|toggle|counter|progress|testimonial|team|pricing|cta|hero|footer|header|sidebar|menu|nav|post|page|template|dynamic|custom|global|default|style|class|data|attr|config|setting|option|param|args|props|item|list|group|set|get|init|load|render|update|create|destroy|handle|trigger|bind|unbind|ajax|json|html|css|js|php|api|url|src|href|alt|rel|type|name|value|id|index|key|ref|state|effect|hook|context|provider|consumer|redux|store|action|reducer|dispatch|selector|slice|thunk|saga|observable|stream|pipe|map|filter|reduce|foreach|async|await|promise|callback|then|catch|finally|try|error|exception|throw|return|export|import|require|module|define|extend|inherit|super|this|self|proto|constructor|instance|static|public|private|protected|abstract|interface|implements|extends|mixin|trait|decorator|annotation|metadata|reflect|proxy|handler|target|receiver|apply|call|bind|prototype|property|descriptor|enumerable|configurable|writable|freeze|seal|assign|keys|values|entries|from|isarray|typeof|instanceof|null|undefined|true|false|nan|infinity|math|date|regexp|string|number|boolean|object|array|function|symbol|bigint|void|never|any|unknown)$/i;

  const wordFreq: Record<string, number> = {};
  const cleanedWords: string[] = [];

  words.forEach((w) => {
    // Keep Georgian (U+10A0-U+10FF), Cyrillic (U+0400-U+04FF), Latin + German umlauts + Spanish
    const word = w.toLowerCase().replace(/[^\u10A0-\u10FF\u0400-\u04FFa-z0-9äöüßáéíóúñ]/g, '');
    cleanedWords.push(word);
    // Require 4+ characters for better noun/verb detection (excludes most prepositions/articles)
    // Also filter out page builder syntax and technical terms
    if (word.length >= 4 && !PATTERNS.STOP_WORDS.has(word) && !pageBuilderPatterns.test(word)) {
      wordFreq[word] = (wordFreq[word] || 0) + 1;
    }
  });
  const keywordDensity = Object.entries(wordFreq).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([word, count]) => ({ word, count, percentage: Math.round((count / wordCount) * 10000) / 100 }));

  // Long-tail keyword extraction (2-3 word phrases)
  const phraseFreq: Record<string, number> = {};
  for (let i = 0; i < cleanedWords.length - 1; i++) {
    const w1 = cleanedWords[i];
    const w2 = cleanedWords[i + 1];
    const w3 = cleanedWords[i + 2];

    // Skip if words are stop words or too short
    const isValidWord = (w: string) => w && w.length >= 3 && !PATTERNS.STOP_WORDS.has(w);

    // 2-word phrases: both words must be valid
    if (isValidWord(w1) && isValidWord(w2)) {
      const phrase2 = `${w1} ${w2}`;
      phraseFreq[phrase2] = (phraseFreq[phrase2] || 0) + 1;
    }

    // 3-word phrases: first and last must be valid, middle can be a stop word (for patterns like "best X for Y")
    if (isValidWord(w1) && w2 && w2.length >= 2 && isValidWord(w3)) {
      const phrase3 = `${w1} ${w2} ${w3}`;
      phraseFreq[phrase3] = (phraseFreq[phrase3] || 0) + 1;
    }
  }

  // Filter to phrases appearing 2+ times and sort by frequency
  const longTailKeywords = Object.entries(phraseFreq)
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([phrase, count]) => ({ phrase, count }));

  return { headings, wordCount, characterCount, sentenceCount: sentences.length, paragraphCount: paragraphs.length, readingTime, titleH1Duplicate, duplicateParagraphs, aiScore, aiPhrases, readability, keywordDensity, longTailKeywords, detectedLanguage, languageConfident: languageGuess.confident, readabilityLanguage, titleLanguage, titleContentLangMismatch, languageGuess };
}

