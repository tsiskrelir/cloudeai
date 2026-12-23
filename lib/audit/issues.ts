// lib/audit/issues.ts
import type { PageAnalysis } from './shared';
import { contradictsDeclared, baseLang, langName } from '../checks/language';
import type { LanguageGuess } from '../checks/language';
import type { Severity, AuditIssue, SchemaItem } from './types';
import { canonicalIssues } from '../checks/canonical';

// Severity phrases in English
const SEVERITY_PHRASES = {
  critical: 'CRITICAL! Requires immediate attention.',
  high: 'High priority! Significantly impacts SEO.',
  medium: 'Medium priority. Recommended to fix.',
  low: 'Low priority. Nice to have improvement.'
};

/** Stable, readable ID part: 'Hreflang must use absolute URLs' → 'hreflang-must-use-absolute-urls'. */
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

const sameBase = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && baseLang(a) === baseLang(b);

export function collectIssues(data: PageAnalysis, sourceUrl = ''): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const { technical, international, content, links, images, schema, social, accessibility, dom, performance, security, platform, mobile, geo, urlStructure } = data;

  // Title - CRITICAL for SEO
  if (!technical.title.value) issues.push({ id: 'no-title', severity: 'critical', category: 'Technical', issue: 'Missing title tag', location: '<head>', fix: 'Add <title>Your Page Title</title> in <head>', details: `${SEVERITY_PHRASES.critical} Title tag is the most important SEO element. Google uses it in search results. It can still be indexed, but the missing title makes its purpose harder to communicate.` });
  else if (technical.title.length < 30) issues.push({ id: 'title-short', severity: 'low', status: 'warning', category: 'Technical', issue: `Title too short (${technical.title.length} chars)`, location: `<title>${technical.title.value}</title>`, fix: 'Expand to 30-60 characters with keywords', details: `${SEVERITY_PHRASES.medium} Current: "${technical.title.value}". A concise descriptive title can work well; review whether it communicates the page topic.` });
  else if (technical.title.length > 60) issues.push({ id: 'title-long', severity: 'low', status: 'warning', category: 'Technical', issue: `Title may be truncated (${technical.title.length} chars)`, location: `<title>${technical.title.value}</title>`, fix: 'Keep important keywords in first 60 chars', details: `${SEVERITY_PHRASES.medium} Current: "${technical.title.value.substring(0, 70)}...". There is no fixed character limit; the displayed title depends on device width and Google may rewrite it.` });

  // Meta description - Important for CTR
  if (!technical.metaDesc.value) issues.push({ id: 'no-meta-desc', severity: 'low', status: 'warning', category: 'Technical', issue: 'Missing meta description', location: '<head>', fix: 'Add <meta name="description" content="...">', details: `${SEVERITY_PHRASES.high} Meta description affects CTR (Click-Through Rate). Without it, Google will select text from the page, which may not be optimal.` });
  else if (technical.metaDesc.length < 70) issues.push({ id: 'meta-desc-short', severity: 'low', status: 'warning', category: 'Technical', issue: `Meta description short (${technical.metaDesc.length} chars)`, location: `<meta name="description" content="${technical.metaDesc.value}">`, fix: 'Expand to 120-160 chars with call-to-action', details: `${SEVERITY_PHRASES.low} Current: "${technical.metaDesc.value}". Short descriptions fail to attract users. Add benefits and CTA.` });
  else if (technical.metaDesc.length > 160) issues.push({ id: 'meta-desc-long', severity: 'low', status: 'warning', category: 'Technical', issue: `Meta description may be truncated (${technical.metaDesc.length} chars)`, location: `<meta name="description" content="${technical.metaDesc.value.substring(0, 80)}...">`, fix: 'Keep under 160 chars', details: `${SEVERITY_PHRASES.low} Google may truncate or rewrite snippets depending on the search and device. Put key information at the beginning.` });

  // Canonical
  issues.push(...canonicalIssues(technical.canonical, { sourceUrl, noindex: technical.robots.hasNoindex }));

  // Viewport
  if (!technical.viewport.content) issues.push({ id: 'no-viewport', severity: 'high', category: 'Mobile', issue: 'Missing viewport meta tag', location: '<head>', fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">', details: `${SEVERITY_PHRASES.critical} Viewport is required for mobile devices. Without it, the page will display incorrectly on mobile and Google's Mobile-First indexing will be affected.` });
  else if (!technical.viewport.isMobileOptimized) issues.push({ id: 'viewport-not-mobile', severity: 'high', category: 'Mobile', issue: 'Viewport not mobile-optimized', location: `<meta name="viewport" content="${technical.viewport.content}">`, fix: 'Use width=device-width, initial-scale=1', details: `${SEVERITY_PHRASES.high} Current viewport: "${technical.viewport.content}". Must contain width=device-width.` });

  // Language & Charset
  if (!technical.language) issues.push({ id: 'no-lang', severity: 'medium', category: 'Accessibility', issue: 'Missing lang attribute on <html>', location: '<html>', fix: 'Add lang="en" or appropriate language code', details: `${SEVERITY_PHRASES.medium} lang attribute helps browsers and screen readers determine language. Also important for international SEO.` });
  if (!technical.charset) issues.push({ id: 'no-charset', severity: 'medium', category: 'Technical', issue: 'Missing charset declaration', location: '<head>', fix: 'Add <meta charset="UTF-8">', details: `${SEVERITY_PHRASES.medium} Charset defines character encoding. UTF-8 is required for international characters.` });

  // Content language vs declared lang: only when detection is confident and clearly different.
  const languageGuess: LanguageGuess = content.languageGuess;
  if (technical.language && contradictsDeclared(technical.language, languageGuess)) {
    const detected = languageGuess.lang as string;
    issues.push({
      id: 'lang-content-mismatch',
      severity: 'high',
      category: 'International',
      issue: `Content language mismatch: declared "${technical.language}" but content looks ${langName(detected)}`,
      location: `<html lang="${technical.language}">`,
      fix: `Change lang="${technical.language}" to lang="${detected}" (or translate the content)`,
      details: `${SEVERITY_PHRASES.high} The page text reads as ${langName(detected)}, but the HTML lang attribute says "${technical.language}". Screen readers then use the wrong pronunciation and search engines get a wrong language signal.`
    });
  }

  // Title written in a different script from the content (e.g. Latin title on a Cyrillic page).
  if (content.titleContentLangMismatch) {
    issues.push({
      id: 'title-content-lang-mismatch',
      severity: 'medium',
      category: 'Content',
      issue: 'Title is written in a different script than the page content',
      location: `<title>${technical.title.value}</title>`,
      fix: 'Write the title in the language of the page',
      details: `${SEVERITY_PHRASES.medium} The visible title "${(content.headings.h1[0] || technical.title.value).substring(0, 80)}" uses a different writing system than the body text. Searchers in the page's language may not recognise it as relevant.`
    });
  }

  // robots.txt
  if (technical.robotsTxt?.blocksPage) {
    issues.push({
      id: 'robots-blocks-page',
      severity: 'critical',
      category: 'Technical',
      issue: technical.robotsTxt.blocksAll ? 'robots.txt blocks Googlebot from the whole site' : 'robots.txt blocks Googlebot from this page',
      location: '/robots.txt',
      fix: 'Remove or narrow the Disallow rule that matches this URL',
      details: `${SEVERITY_PHRASES.critical} Google cannot crawl a disallowed URL, so it cannot read the content. The URL may still show up in results without a description.`
    });
  }

  // Robots
  if (technical.robots.hasNoindex) issues.push({ id: 'noindex', severity: 'critical', category: 'Technical', issue: 'Page blocked from indexing (noindex)', location: technical.robots.meta && /noindex|none/.test(technical.robots.meta) ? `<meta name="robots" content="${technical.robots.meta}">` : technical.robots.xRobotsTag ? `X-Robots-Tag: ${technical.robots.xRobotsTag}` : '<meta name="googlebot">', fix: 'Remove noindex if page should be indexed', details: `${SEVERITY_PHRASES.critical} noindex meta tag blocks page indexing in Google. Page will not appear in search results!` });

  // Bing reads robots plus bingbot/msnbot tags and its own robots.txt group.
  const bing = technical.robots.engines?.bing;
  if (bing?.noindex && !technical.robots.hasNoindex) issues.push({ id: 'bing-noindex', severity: 'high', category: 'Technical', issue: 'Page is noindex for Bing only', location: bing.sources.filter((s) => /noindex|none/i.test(s)).join('; '), fix: 'Remove the bingbot or msnbot noindex if the page should appear in Bing (and in search tools that use Bing results)', details: 'A bingbot, msnbot or "bingbot:" X-Robots-Tag directive keeps the page out of Bing while Google may index it.' });
  if (technical.robotsTxt?.blocksBingbot && !technical.robotsTxt.blocksPage) issues.push({ id: 'robots-blocks-bingbot', severity: 'high', category: 'Technical', issue: 'robots.txt blocks this page for bingbot only', location: '/robots.txt', fix: 'Allow bingbot to crawl the page if it should appear in Bing', details: 'The bingbot group in robots.txt disallows this URL while Googlebot may crawl it.' });

  // llms.txt - NOTE: This check is now done in the API route after actual fetch
  // The issue is added there to avoid false positives when llms.txt exists but wasn't fetched yet

  // Headings
  if (content.headings.h1.length === 0) issues.push({ id: 'no-h1', severity: 'medium', category: 'Content', issue: 'No H1 heading found', location: '<body>', fix: 'Add one H1 heading describing page content', details: `${SEVERITY_PHRASES.high} H1 is the main heading of the page. A clear main heading helps readers; multiple H1 elements are not automatically a ranking issue.` });
  else if (content.headings.h1.length > 1) issues.push({ id: 'multi-h1', severity: 'low', status: 'warning', category: 'Content', issue: `Multiple H1 headings (${content.headings.h1.length})`, location: content.headings.h1.slice(0, 2).map((h: string) => `<h1>${h.substring(0, 50)}</h1>`).join(' '), fix: 'Review heading hierarchy and use descriptive headings', details: `${SEVERITY_PHRASES.low} Found H1s: ${content.headings.h1.slice(0, 3).map((h: string) => `"${h.substring(0, 40)}"`).join(', ')}. One H1 is recommended.` });
  if (accessibility.skippedHeadings.length > 0) issues.push({ id: 'skipped-headings', severity: 'low', category: 'Accessibility', issue: `Heading levels skipped: ${accessibility.skippedHeadings.join(', ')}`, location: '<h1>-<h6>', fix: 'Use sequential heading levels (H1→H2→H3)', details: `${SEVERITY_PHRASES.low} Mainly an accessibility matter (screen reader navigation); the effect on rankings is negligible. Skipped levels: ${accessibility.skippedHeadings.join(', ')}. Headings should be sequential (H1→H2→H3) for screen readers.` });

  // Content & Readability
  if (content.wordCount < 300 && !platform.isCSR) issues.push({ id: 'thin-content', severity: 'low', status: 'warning', category: 'Content', issue: `Short content (${content.wordCount} words)`, location: '<body>', fix: 'Review whether the content satisfies the intended audience and search intent', details: `${SEVERITY_PHRASES.medium} Page has only ${content.wordCount} words. Word count alone does not establish content quality or ranking potential.` });
  if (content.readability.fleschScore > 0 && content.readability.fleschScore < 30) issues.push({ id: 'hard-to-read', severity: 'low', status: 'warning', category: 'Content', issue: `Hard to read (Flesch: ${content.readability.fleschScore})`, location: '<body>', fix: 'Use shorter sentences and simpler words', details: `${SEVERITY_PHRASES.low} Flesch score: ${content.readability.fleschScore}/100 (${content.readability.fleschGrade}). Average sentence length: ${content.readability.avgSentenceLength} words. Simplify the text.` });
  // AI-style signals are shown in their own section as information, not as an issue:
  // they are an estimate of style, not proof of authorship, and Google does not rank by it.

  // Hreflang
  if (international.hreflangs.length === 0) {
    issues.push({ id: 'no-hreflang', severity: 'low', status: 'warning', category: 'International', issue: 'No hreflang annotations', location: '<head>',
      fix: 'If the page has versions in other languages or for other countries, link them all with hreflang (including this page itself and, ideally, x-default)',
      details: `${SEVERITY_PHRASES.low} hreflang tells Google and Yandex which language or country version to show. A site with a single language version does not need it; then this warning can be ignored.` });
  }
  if (international.hreflangs.length > 0) {
    if (international.nonIsoCodes?.length) {
      issues.push({ id: 'hreflang-not-iso', severity: 'medium', status: 'warning', category: 'International', issue: `hreflang code${international.nonIsoCodes.length > 1 ? 's' : ''} not in ISO format (${international.nonIsoCodes.length})`, location: '<head>',
        fix: 'Use an ISO 639-1 language code, optionally followed by an ISO 3166-1 alpha-2 country code: en, en-GB, de-AT, pt-BR',
        details: `${SEVERITY_PHRASES.medium} Google ignores hreflang values it cannot read, so these versions may not be connected.\n${international.nonIsoCodes.map((x) => `• ${x}`).join('\n')}` });
    }
    // Hreflang language against the actual text: a warning when the declared language is a minor part of the page.
    const declared = international.declaredForContent;
    const shareOf = international.declaredShare;
    const langs = international.contentLanguages ?? [];
    const contradicted = issues.some((x) => x.id === 'lang-content-mismatch' || x.id === 'content-hreflang-mismatch') || !international.contentMatchesHreflang;
    if (declared && shareOf !== null && shareOf !== undefined && langs.length && !contradicted && shareOf < 0.5) {
      const found = langs.map((x) => `${langName(x.lang)} ${Math.round(x.share * 100)}%`).join(', ');
      issues.push({ id: 'hreflang-language-differs', severity: 'medium', status: 'warning', category: 'International',
        issue: shareOf === 0 ? `hreflang says ${langName(declared)}, but the text is not in ${langName(declared)}` : `hreflang says ${langName(declared)}, but only ${Math.round(shareOf * 100)}% of the text is ${langName(declared)}`,
        location: international.selfHreflangLang ? `<link rel="alternate" hreflang="${international.selfHreflangLang}">` : `<html lang="${technical.language}">`,
        fix: `Translate the main content to ${langName(declared)}, or correct the hreflang value`,
        details: `${SEVERITY_PHRASES.medium} Languages found in the text: ${found}. Languages under 10% of the text are ignored, so a few English terms do not count. Users who search in ${langName(declared)} may land on text in another language.` });
    }
    if (!international.hasXDefault) issues.push({ id: 'no-x-default', severity: 'low', status: 'warning', category: 'International', issue: 'Missing hreflang x-default', location: '<head>', fix: 'Consider x-default if there is a useful fallback version', details: `${SEVERITY_PHRASES.low} x-default indicates the default page for users whose language is not in the list.` });
    if (urlStructure.url !== 'pasted-html' && !international.hasSelfReference) issues.push({ id: 'no-self-hreflang', severity: 'high', category: 'International', issue: 'Missing self-referencing hreflang', location: '<head>', fix: 'Add hreflang pointing to current page', details: `${SEVERITY_PHRASES.high} All hreflang sets must include a self-referencing link to the current page.` });
    if (!international.canonicalInHreflang) issues.push({ id: 'canonical-not-in-hreflang', severity: 'high', category: 'International', issue: 'Canonical URL missing from hreflang set', location: '<head>', fix: 'Add canonical URL to hreflang set', details: `${SEVERITY_PHRASES.high} Canonical URL must be in the hreflang set.` });
    if (urlStructure.url !== 'pasted-html' && !international.langMatchesHreflang) issues.push({ id: 'lang-mismatch', severity: 'medium', category: 'International', issue: 'HTML lang not matching hreflang', location: `<html lang="${technical.language}">`, fix: 'Ensure lang attribute matches a hreflang', details: `${SEVERITY_PHRASES.medium} HTML lang="${technical.language}" doesn't match any hreflang value.` });

    // Content contradicts the page's own hreflang. Skipped when lang-content-mismatch already says the same.
    const alreadyReported = issues.some((x) => x.id === 'lang-content-mismatch') && sameBase(technical.language, international.selfHreflangLang);
    if (!international.contentMatchesHreflang && international.selfHreflangLang && !alreadyReported) {
      const detected = languageGuess.lang as string;
      issues.push({
        id: 'content-hreflang-mismatch',
        severity: 'high',
        category: 'International',
        issue: `hreflang="${international.selfHreflangLang}" but the content looks ${langName(detected)}`,
        location: `<link rel="alternate" hreflang="${international.selfHreflangLang}">`,
        fix: `Change hreflang to "${detected}" or translate the content to ${langName(international.selfHreflangLang)}`,
        details: `${SEVERITY_PHRASES.high} The hreflang set tells Google this URL is the ${langName(international.selfHreflangLang)} version, but its text reads as ${langName(detected)}. Users searching in ${langName(international.selfHreflangLang)} would land on the wrong language.`
      });
    }

    // Duplicate hreflang languages
    if (international.duplicateHreflangs && international.duplicateHreflangs.length > 0) {
      issues.push({ id: 'duplicate-hreflangs', severity: 'high', category: 'International', issue: `Conflicting hreflang: ${international.duplicateHreflangs.join(', ')}`, location: '<head>', fix: 'Give each hreflang code exactly one URL', details: `${SEVERITY_PHRASES.high} The same hreflang code points to different URLs, so Google cannot tell which one to show. (Using both "de" and "de-AT" is fine; that is not flagged.)` });
    }

    // Hreflangs pointing to non-canonical URLs
    if (international.nonCanonicalHreflangs && international.nonCanonicalHreflangs.length > 0) {
      issues.push({ id: 'hreflang-non-canonical', severity: 'low', status: 'warning', category: 'International', issue: `Hreflang URLs may not be canonical`, location: '<head>', fix: 'Hreflang URLs should be clean canonical URLs without query params or fragments', details: `${SEVERITY_PHRASES.low} Issues: ${international.nonCanonicalHreflangs.slice(0, 5).join('; ')}` });
    }

    international.issues.forEach((issue: string) => issues.push({ id: `hreflang-${slug(issue.split(':')[0])}`, severity: 'medium', category: 'International', issue, location: '<head>', fix: 'Fix hreflang configuration', details: `${SEVERITY_PHRASES.medium} ${issue}` }));
  }

  // Images - Show full HTML tags
  if (images.withoutAlt > 0) {
    const imgExamples = images.withoutAltList?.slice(0, 5)
      .map(img => img.snippet || `<img src="${img.src?.substring(0, 50)}${img.src?.length > 50 ? '...' : ''}">`)
      .join(' ') || '<img>';
    issues.push({ id: 'img-no-alt', severity: images.withoutAlt > 5 ? 'high' : 'medium', category: 'Accessibility', issue: `${images.withoutAlt} image(s) missing alt text`, location: imgExamples, fix: 'Add descriptive alt text to all images', details: `${images.withoutAlt > 5 ? SEVERITY_PHRASES.high : SEVERITY_PHRASES.medium} ${images.withoutAlt} images missing alt attribute. Alt text is required for accessibility and image SEO.` });
  }
  if (images.withoutDimensions > 0) {
    const imgExamples = images.withoutDimensionsList?.slice(0, 4)
      .map(img => img.snippet || `<img src="${img.src?.substring(0, 40)}..." alt="${img.alt?.substring(0, 20) || ''}">`)
      .join(' ') || '<img>';
    issues.push({ id: 'img-no-dim', severity: 'low', status: 'warning', category: 'Performance', issue: `${images.withoutDimensions} image(s) without dimensions`, location: imgExamples, fix: 'Add width and height attributes', details: `${SEVERITY_PHRASES.medium} Specifying image dimensions prevents CLS (Cumulative Layout Shift) and improves Core Web Vitals.` });
  }
  if (images.brokenCount) {
    const brokenExamples = images.brokenList?.slice(0, 3).map(img => `<img src="${img.src}" alt="${img.alt || ''}">`).join(' ') || '<img src="">';
    issues.push({ id: 'broken-images', severity: 'high', category: 'Images', issue: `${images.brokenCount} broken/invalid image(s) found`, location: brokenExamples, fix: 'Fix or remove broken image sources', details: `${SEVERITY_PHRASES.high} Broken images: ${images.brokenList?.slice(0, 5).map(img => `"${img.alt || 'no alt'}" (src: ${img.src})`).join('; ')}. Empty or invalid src damages UX.` });
  }
  if (images.lazyAboveFold > 0) issues.push({ id: 'lazy-above-fold', severity: 'low', status: 'warning', category: 'Performance', issue: `${images.lazyAboveFold} large image(s) near the top of the page are lazy-loaded`, location: '<img loading="lazy">', fix: 'Remove loading="lazy" from the main image in the first screen', details: `${SEVERITY_PHRASES.medium} A lazy-loaded image in the first screen starts loading late, which delays Largest Contentful Paint if it is the largest element. Estimated without rendering: content-sized images with little text before them in the HTML. Check the LCP element in PageSpeed Insights before changing it.` });

  // Links - Show full HTML tags with href, anchor text, and specific issues
  if (links.broken > 0) {
    const linkExamples = links.brokenList?.slice(0, 3).map(l => l.htmlTag || `<a href="${l.href}">${l.text}</a>`).join('\n') || '<a href="">';
    const brokenDetails = links.brokenList?.slice(0, 5).map(l => `• ${l.htmlTag || `<a href="${l.href}">${l.text}</a>`}\n  Issue: ${l.reason || 'Invalid href'}`).join('\n') || 'Empty href attributes found';
    issues.push({ id: 'broken-links', severity: 'high', category: 'Links', issue: `${links.broken} empty/invalid link(s) found`, location: linkExamples, fix: 'Add valid href URLs or remove links. For navigation elements, use <button> instead of <a> with empty href.', details: `${SEVERITY_PHRASES.high} Problematic links found:\n${brokenDetails}\n\nRecommendations:\n• Empty href="" - Add a valid URL or use <button> for actions\n• javascript:void(0) - Use <button> with event handlers instead\n• about:blank - Remove or replace with valid URL` });
  }
  if (links.genericAnchors > 0) {
    const genericExamples = links.genericAnchorsList?.slice(0, 3).map(l => `<a href="${l.href?.substring(0, 40)}">${l.text}</a>`).join(' ') || '<a>click here</a>';
    issues.push({ id: 'generic-anchors', severity: 'low', status: 'warning', category: 'Links', issue: `${links.genericAnchors} link(s) with generic anchor text`, location: genericExamples, fix: 'Use descriptive anchor text', details: `${SEVERITY_PHRASES.medium} Generic anchors like "click here", "more" don't give Google context about the linked page.` });
  }
  // target="_blank" without rel="noopener" is not flagged: browsers imply noopener since 2021.

  // Schema
  if (schema.count === 0) issues.push({ id: 'no-schema', severity: 'low', status: 'warning', category: 'SEO', issue: 'No structured data (Schema.org) found', location: '<script type="application/ld+json">', fix: 'Add Schema.org markup (Organization, WebPage, etc.)', details: `${SEVERITY_PHRASES.medium} Schema.org markup helps Google understand page content and can enable Rich Snippets in search.` });
  const parseErrorItems = schema.details.filter((s: SchemaItem) => s.type === 'Invalid JSON');
  if (parseErrorItems.length > 0) issues.push({ id: 'invalid-schema', severity: 'high', category: 'Schema', issue: `${parseErrorItems.length} JSON-LD block(s) are not valid JSON`, location: parseErrorItems.map((s) => `Schema #${s.index}`).join(', '), fix: 'Fix the JSON syntax (often a trailing comma or an unescaped quote from a plugin)', details: `${SEVERITY_PHRASES.high} Google ignores a JSON-LD block that does not parse, so none of its markup counts. ${parseErrorItems.flatMap((s) => s.errors).join(' ')}` });
  // IDs name the schema type, not its position, so ignoring one stays tied to that problem.
  const schemaIds = new Map<string, number>();
  schema.details.forEach((s: SchemaItem) => {
    if (s.type === 'Invalid JSON' || !s.errors?.length) return;
    const base = `schema-fields-${slug(s.type)}`;
    const n = (schemaIds.get(base) ?? 0) + 1;
    schemaIds.set(base, n);
    const lostFeature = s.richResult?.status === 'missing-required' ? ` It is not eligible for the ${s.richResult.feature} rich result until this is fixed.` : '';
    issues.push({ id: n === 1 ? base : `${base}-${n}`, severity: 'medium', category: 'Schema', issue: `${s.type}: ${s.errors.join('; ')}`, location: `Schema #${s.index}`, fix: 'Fix the errors listed', details: `${SEVERITY_PHRASES.medium}${lostFeature} ${s.errors.join('; ')}.` });
  });
  // Missing recommended properties stay in the schema panel; only warnings about
  // wrong or broken values (plain-text authors, relative URLs, dangling @id) become an issue.
  const warned = schema.details
    .map((s: SchemaItem) => ({ s, w: (s.warnings ?? []).filter((w) => !w.startsWith('Missing ')) }))
    .filter((x) => x.w.length > 0);
  if (warned.length > 0) issues.push({ id: 'schema-warnings', severity: 'low', status: 'warning', category: 'Schema', issue: `Structured data warnings in ${warned.length} item(s)`, location: warned.map((x) => `Schema #${x.s.index}`).join(', '), fix: 'Fix the values listed', details: `${SEVERITY_PHRASES.low} Warnings do not block rich results. ${warned.slice(0, 8).map((x) => `${x.s.type}: ${x.w.join('; ')}`).join(' | ')}` });
  schema.deprecatedTypes?.forEach((d) => issues.push({ id: `schema-deprecated-${slug(d.type)}`, severity: 'low', category: 'Schema', issue: `Deprecated schema type: ${d.type}`, location: '<script type="application/ld+json">', fix: `Use ${d.replacement.split(' (')[0]}`, details: `${SEVERITY_PHRASES.low} ${d.type} is deprecated: use ${d.replacement}.` }));
  schema.retiredFeatures?.forEach((feature) => {
    const note = schema.details.find((s) => s.richResult?.feature === feature && s.notes?.length)?.notes[0] ?? '';
    issues.push({ id: `schema-retired-${slug(feature)}`, severity: 'low', category: 'Schema', issue: `${feature} markup no longer produces a rich result`, location: '<script type="application/ld+json">', fix: 'Keep the markup only if it describes visible content; do not expect a rich result from it', details: `${SEVERITY_PHRASES.low} ${note}` });
  });
  if (schema.duplicateEntities?.length) issues.push({ id: 'schema-duplicate-entities', severity: 'medium', category: 'Schema', issue: 'The business is described by several unlinked entities', location: '<script type="application/ld+json">', fix: 'Merge them into one entity, or link them with @id', details: `${SEVERITY_PHRASES.medium} ${schema.duplicateEntities.join(' ')}` });

  // Generative engines and cross-checks
  if (geo) {
    if (geo.snippet.nosnippet || geo.snippet.maxSnippet === 0) issues.push({ id: 'nosnippet', severity: 'high', category: 'GEO', issue: 'Snippets are switched off (nosnippet or max-snippet:0)', location: '<meta name="robots"> / X-Robots-Tag', fix: 'Remove nosnippet, or use data-nosnippet on the parts that must not be quoted', details: `${SEVERITY_PHRASES.high} Google shows no text snippet for this page, and AI Overviews and AI Mode cannot quote it.` });
    else if (geo.snippet.maxSnippet !== null && geo.snippet.maxSnippet > 0 && geo.snippet.maxSnippet < 50) issues.push({ id: 'max-snippet-short', severity: 'low', status: 'warning', category: 'GEO', issue: `max-snippet:${geo.snippet.maxSnippet} limits quotes to ${geo.snippet.maxSnippet} characters`, location: '<meta name="robots"> / X-Robots-Tag', fix: 'Use max-snippet:-1 unless the limit is intended', details: `${SEVERITY_PHRASES.medium} Google and its AI features can quote at most ${geo.snippet.maxSnippet} characters of this page.` });
    const blockedSearch = geo.aiCrawlers.filter((c) => c.allowed === false && c.purpose !== 'training');
    if (blockedSearch.length > 0) issues.push({ id: 'ai-search-blocked', severity: 'low', status: 'warning', category: 'GEO', issue: `robots.txt blocks AI search crawlers: ${blockedSearch.map((c) => c.agent).join(', ')}`, location: 'robots.txt', fix: 'Allow the search and user agents (blocking only the training crawlers is a separate choice)', details: `${SEVERITY_PHRASES.medium} These agents fetch pages to answer questions in ChatGPT, Claude or Perplexity and link to their sources. Blocked, this page cannot be cited there. Training crawlers (GPTBot, ClaudeBot, Google-Extended, ...) are separate agents and can stay blocked.` });
    if (geo.blockedTrustPages.length > 0) issues.push({ id: 'trust-pages-blocked', severity: 'medium', category: 'E-E-A-T', issue: `robots.txt blocks ${geo.blockedTrustPages.length} author/about page(s) this page relies on`, location: 'robots.txt', fix: 'Allow crawling of author and about pages', details: `${SEVERITY_PHRASES.medium} Search engines cannot read who stands behind the content when these pages are blocked: ${geo.blockedTrustPages.slice(0, 5).map((b) => `${b.kind}: ${b.href}`).join('; ')}` });
    else if (geo.authorArchivesBlocked) issues.push({ id: 'author-archives-blocked', severity: 'low', status: 'warning', category: 'E-E-A-T', issue: 'robots.txt blocks /author/ pages', location: 'robots.txt', fix: 'Make sure each author has a profile page that can be crawled (an author archive or a team page), and link it from articles and the author markup', details: `${SEVERITY_PHRASES.low} On WordPress, /author/ archives are often the only author profile pages. This page links to none, so check where its author is described.` });
    if (geo.nameConflicts.length > 0) issues.push({ id: 'brand-name-conflict', severity: 'medium', category: 'GEO', issue: 'The business is named differently across sources', location: 'Schema, og:site_name, llms.txt', fix: 'Use one business name everywhere (schema, Open Graph, llms.txt, imprint)', details: `${SEVERITY_PHRASES.medium} Search engines and AI assistants match these sources to build one entity; different names can split it. ${geo.nameConflicts.join('. ')}.` });
    if (geo.llmsDuplicateDescriptions.length > 0) issues.push({ id: 'llms-duplicate-descriptions', severity: 'low', category: 'GEO', issue: `llms.txt gives ${geo.llmsDuplicateDescriptions.length} group(s) of pages the same description`, location: '/llms.txt', fix: 'Describe each page by its own topic', details: `${SEVERITY_PHRASES.low} Probably a copy-paste error: ${geo.llmsDuplicateDescriptions.slice(0, 3).join('; ')}.` });
    if (geo.schemaPageMismatches.length > 0) issues.push({ id: 'schema-other-page', severity: 'medium', category: 'Schema', issue: 'Structured data describes another page or language', location: '<script type="application/ld+json">', fix: 'Generate the markup for this URL (translations need their own url, @id and inLanguage)', details: `${SEVERITY_PHRASES.medium} ${geo.schemaPageMismatches.join('; ')}.` });
  }

  // Social
  if (!social.isComplete) { const missing = [!social.og.title && 'og:title', !social.og.description && 'og:description', !social.og.image && 'og:image', !social.og.url && 'og:url'].filter(Boolean); issues.push({ id: 'incomplete-og', severity: 'low', status: 'warning', category: 'Social', issue: `Missing Open Graph tags: ${missing.join(', ')}`, location: '<meta property="og:*">', fix: 'Add all required OG tags', details: `${SEVERITY_PHRASES.medium} Missing: ${missing.join(', ')}. Open Graph tags control how the page appears when shared on Facebook and other social networks.` }); }
  if (!social.twitter.card) issues.push({ id: 'no-twitter-card', severity: 'low', status: 'warning', category: 'Social', issue: 'Missing Twitter Card meta tags', location: '<meta name="twitter:card">', fix: 'Add Twitter Card tags', details: `${SEVERITY_PHRASES.low} Twitter Card tags control how the page appears when shared on Twitter/X.` });

  // Accessibility & ARIA
  if (accessibility.buttonsWithoutLabel > 0) issues.push({ id: 'btn-no-label', severity: 'medium', category: 'Accessibility', issue: `${accessibility.buttonsWithoutLabel} button(s) without accessible label`, location: '<button></button>', fix: 'Add text content or aria-label', details: `${SEVERITY_PHRASES.medium} Buttons need accessible text for screen readers.` });
  if (accessibility.inputsWithoutLabel > 0) issues.push({ id: 'input-no-label', severity: 'medium', category: 'Accessibility', issue: `${accessibility.inputsWithoutLabel} input(s) without label`, location: '<input>', fix: 'Add <label> element or aria-label', details: `${SEVERITY_PHRASES.medium} Form fields need <label> for accessibility.` });
  if (accessibility.linksWithoutText > 0) issues.push({ id: 'link-no-text', severity: 'medium', category: 'Accessibility', issue: `${accessibility.linksWithoutText} link(s) without text content`, location: '<a href="..."></a>', fix: 'Add link text or aria-label', details: `${SEVERITY_PHRASES.medium} Links need text content so screen readers can read them.` });
  if (accessibility.aria.missingLandmarks.length > 0) issues.push({ id: 'missing-landmarks', severity: 'low', status: 'warning', category: 'Accessibility', issue: `Missing ARIA landmarks: ${accessibility.aria.missingLandmarks.join(', ')}`, location: '<main>, <nav>', fix: 'Add semantic landmark elements', details: `${SEVERITY_PHRASES.low} Missing: ${accessibility.aria.missingLandmarks.join(', ')}. ARIA landmarks (<main>, <nav>, <header>) help screen readers with navigation.` });

  // DOM
  if (dom.maxDepth > 32) issues.push({ id: 'deep-dom', severity: 'low', status: 'warning', category: 'Performance', issue: `DOM nesting too deep (${dom.maxDepth} levels)`, location: 'DOM Structure', fix: 'Flatten nested HTML structure', details: `${SEVERITY_PHRASES.medium} Deep DOM structure slows rendering. Recommended max: 32 levels.` });
  if (dom.totalElements > 1500) { const sev = dom.totalElements > 3000 ? 'medium' : 'low'; issues.push({ id: 'large-dom', severity: 'low', status: 'warning', category: 'Performance', issue: `Large DOM size (${dom.totalElements} elements)`, location: 'DOM Structure', fix: 'Remove wrapper elements and hidden duplicates (menus rendered twice, off-screen sliders)', details: `${SEVERITY_PHRASES[sev]} A large DOM slows style calculation and interaction (INP), mostly on low-end phones. Lighthouse warns above about 1,400 elements; it matters more above 3,000.` }); }
  if (dom.duplicateIds.length > 0) issues.push({ id: 'duplicate-ids', severity: 'low', category: 'Accessibility', issue: `Duplicate element IDs found: ${dom.duplicateIds.slice(0, 3).join(', ')}`, location: dom.duplicateIds.slice(0, 2).map((dupId: string) => `id="${dupId}"`).join(', '), fix: 'Make all IDs unique', details: `${SEVERITY_PHRASES.low} Duplicate IDs: ${dom.duplicateIds.slice(0, 5).join(', ')}. IDs must be unique in HTML.` });
  if (dom.deprecatedElements.length > 0) issues.push({ id: 'deprecated', severity: 'low', category: 'Technical', issue: `Deprecated HTML elements found: ${dom.deprecatedElements.join(', ')}`, location: dom.deprecatedElements.slice(0, 3).map((el: string) => `<${el}>`).join(', '), fix: 'Replace with modern semantic tags', details: `${SEVERITY_PHRASES.low} Found deprecated elements: ${dom.deprecatedElements.join(', ')}. Use CSS and modern HTML instead.` });

  // Performance
  if (performance.renderBlockingScripts > 3) issues.push({ id: 'render-blocking', severity: 'low', status: 'warning', category: 'Performance', issue: `${performance.renderBlockingScripts} render-blocking scripts in <head>`, location: '<head><script src="..."></script>', fix: 'Add async or defer attribute to scripts', details: `${SEVERITY_PHRASES.medium} Render-blocking scripts slow page load. Use async/defer or move to before </body>.` });
  if (performance.preloadsWithoutAs > 0) issues.push({ id: 'preload-no-as', severity: 'medium', category: 'Performance', issue: `${performance.preloadsWithoutAs} preload link(s) missing "as" attribute`, location: '<link rel="preload" href="...">', fix: 'Add as="script|style|font|image"', details: `${SEVERITY_PHRASES.medium} preload needs "as" attribute for correct prioritization.` });

  // Security
  if (security.mixedContentCount > 0) issues.push({ id: 'mixed-content', severity: 'high', category: 'Security', issue: `${security.mixedContentCount} HTTP resource(s) on HTTPS page`, location: security.mixedContentUrls.slice(0, 2).map((url: string) => `src="${url}"`).join(', '), fix: 'Change all resources to HTTPS', details: `${SEVERITY_PHRASES.high} Browsers block or upgrade insecure resources on HTTPS pages, which can break scripts, styles or images. Problematic URLs: ${security.mixedContentUrls.slice(0, 3).join(', ')}` });

  // Platform
  if (platform.isCSR) issues.push({ id: 'csr', severity: 'high', category: 'Technical', issue: 'Page content is rendered by JavaScript (almost no text in the HTML)', location: '<body>', fix: 'Consider Server-Side Rendering (SSR) for SEO', details: `${SEVERITY_PHRASES.high} CSR pages are harder for Google to index. Use SSR or SSG with Next.js/Nuxt.js.` });

  // Favicon
  if (!technical.favicon) issues.push({ id: 'no-favicon', severity: 'low', status: 'warning', category: 'Technical', issue: 'No favicon found', location: '<head>', fix: 'Add <link rel="icon" href="/favicon.ico">', details: `${SEVERITY_PHRASES.low} Favicon appears in browser tab and bookmarks. Essential for professional image.` });

  // Mobile: each concrete problem is reported once below; no extra summary issue on top.
  if (mobile && mobile.smallTapTargets > 0) issues.push({ id: 'small-tap-targets', severity: 'low', status: 'warning', category: 'Mobile', issue: `${mobile.smallTapTargets} tap target(s) smaller than 24×24px`, location: mobile.tapTargetsList.map((t: { element: string; size: string }) => `<${t.element}> ${t.size}`).join(', ') || 'Links/Buttons', fix: 'Make links and buttons at least 24×24px (44×44px is better for touch)', details: `${SEVERITY_PHRASES.medium} Based on inline sizes only. WCAG 2.2 (2.5.8) asks for at least 24×24 CSS pixels.` });

  if (mobile && mobile.horizontalScrollRisk) {
    const fixedWidthExamples = mobile.fixedWidthList && mobile.fixedWidthList.length > 0
      ? `\nProblematic elements:\n${mobile.fixedWidthList.map((item: { width: string; context: string; elementId?: string | null; snippet?: string }) => `• ${item.snippet || item.context} (${item.width})${item.elementId ? ` [id="${item.elementId}"]` : ' [id missing]'}`).join('\n')}`
      : '';
    issues.push({ id: 'horizontal-scroll', severity: 'low', status: 'warning', category: 'Mobile', issue: 'Potential horizontal scrolling on mobile', location: 'Fixed-width elements', fix: 'Use max-width: 100% and responsive units', details: `${SEVERITY_PHRASES.high} Fixed-width elements cause horizontal scrolling. Use % or vw units.${fixedWidthExamples}` });
  }

  if (mobile && mobile.hasUserScalable) issues.push({ id: 'no-zoom', severity: 'medium', category: 'Accessibility', issue: 'Zooming is disabled (user-scalable=no)', location: '<meta name="viewport" content="...user-scalable=no...">', fix: 'Remove user-scalable=no from viewport', details: `${SEVERITY_PHRASES.medium} Disabling zoom hurts users with vision problems. WCAG requires zoom capability.` });

  // URL Structure Issues
  if (urlStructure && urlStructure.issues && urlStructure.issues.length > 0) {
    // Check for URL length issues
    if (urlStructure.length > 100) {
      issues.push({ id: 'url-too-long', severity: 'low', status: 'warning', category: 'SEO', issue: `URL too long (${urlStructure.length} characters)`, location: urlStructure.url?.substring(0, 80) + '...', fix: 'Shorten URL to under 75 characters for best SEO', details: `${SEVERITY_PHRASES.high} Long URLs are harder to share, look less trustworthy, and may be truncated in search results. Google recommends short, descriptive URLs.` });
    } else if (urlStructure.length > 75) {
      issues.push({ id: 'url-suboptimal-length', severity: 'low', status: 'warning', category: 'SEO', issue: `URL length suboptimal (${urlStructure.length} characters)`, location: urlStructure.url?.substring(0, 80), fix: 'Consider shortening URL to under 75 characters', details: `${SEVERITY_PHRASES.medium} Shorter URLs are easier to read and share. Aim for concise, descriptive URLs.` });
    }
    if (urlStructure.hasUppercase) {
      issues.push({ id: 'url-uppercase', severity: 'low', status: 'warning', category: 'SEO', issue: 'URL contains uppercase letters', location: urlStructure.url?.substring(0, 80), fix: 'Use lowercase letters only in URLs', details: `${SEVERITY_PHRASES.low} URLs are case-sensitive, so /Page and /page are different URLs. Lowercase avoids mistyped links and duplicates. Changing existing URLs needs redirects, so only worth it for new pages.` });
    }
    if (urlStructure.hasUnderscores) {
      issues.push({ id: 'url-underscores', severity: 'low', status: 'warning', category: 'SEO', issue: 'URL uses underscores instead of hyphens', location: urlStructure.url?.substring(0, 80), fix: 'Use hyphens (-) instead of underscores (_)', details: `${SEVERITY_PHRASES.low} Google treats hyphens as word separators but underscores as word joiners. Use hyphens for better SEO.` });
    }
    if (urlStructure.depth > 4) {
      issues.push({ id: 'url-deep', severity: 'low', status: 'warning', category: 'SEO', issue: `URL too deep (${urlStructure.depth} levels)`, location: urlStructure.url?.substring(0, 80), fix: 'Check click depth and navigation before changing any URLs', details: `${SEVERITY_PHRASES.medium} URL path depth does not determine click depth or link equity.` });
    }
    if (urlStructure.isDynamic) {
      issues.push({ id: 'url-dynamic', severity: 'medium', category: 'SEO', issue: 'URL contains a session ID', location: urlStructure.url?.substring(0, 80), fix: 'Keep session IDs in cookies, not in URLs', details: `${SEVERITY_PHRASES.medium} Session IDs give every visitor a different URL for the same page, which creates endless duplicates for crawlers.` });
    }
  }

  return issues;
}

