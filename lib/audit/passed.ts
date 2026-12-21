// lib/audit/passed.ts
import type { PageAnalysis } from './shared';


export function collectPassed(data: PageAnalysis): string[] {
  const passed: string[] = [];
  const { technical, international, content, links, images, schema, social, accessibility, dom, performance, security, trustSignals, mobile } = data;

  if (technical.title.isOptimal) passed.push('Title is optimal ✓');
  if (technical.metaDesc.isOptimal) passed.push('Meta description is optimal ✓');
  if (content.headings.h1.length === 1) passed.push('Single H1 ✓');
  if (content.wordCount >= 300) passed.push(`Content (${content.wordCount} words) ✓`);
  if (content.readability.fleschScore >= 60) passed.push(`Flesch: ${content.readability.fleschScore} ✓`);
  if (images.withoutAlt === 0 && images.total > 0) passed.push('All images have alt ✓');
  if (images.withoutDimensions === 0 && images.total > 0) passed.push('Images have dimensions ✓');
  if (links.broken === 0) passed.push('No broken links ✓');
  if (schema.count > 0 && schema.invalid === 0) passed.push(`Schema.org (${schema.types.join(', ')}) ✓`);
  if (social.isComplete) passed.push('Open Graph complete ✓');
  if (social.twitter.card) passed.push('Twitter Card ✓');
  if (accessibility.hasLangAttribute) passed.push(`lang: ${technical.language} ✓`);
  if (technical.canonical.href && technical.canonical.count === 1) passed.push('Canonical ✓');
  if (technical.viewport.isMobileOptimized) passed.push('Viewport ✓');
  if (technical.favicon) passed.push('Favicon ✓');
  if (technical.appleTouchIcon) passed.push('Apple Touch Icon ✓');
  if (technical.charset) passed.push('Charset ✓');
  if (technical.llmsTxt.found) passed.push('llms.txt ✓');
  if (international.hreflangs.length > 0 && international.hasXDefault && international.hasSelfReference) passed.push(`Hreflang (${international.hreflangs.length}) ✓`);
  if (security.isHttps) passed.push('HTTPS ✓');
  if (security.mixedContentCount === 0 && security.isHttps) passed.push('No mixed content ✓');
  if (performance.preconnects > 0) passed.push(`Preconnect (${performance.preconnects}) ✓`);
  if (performance.preloads > 0) passed.push(`Preload (${performance.preloads}) ✓`);
  if (accessibility.hasSkipLink) passed.push('Skip link ✓');
  if (accessibility.hasMainLandmark) passed.push('Main landmark ✓');
  if (accessibility.aria.ariaLabels > 0) passed.push(`ARIA labels (${accessibility.aria.ariaLabels}) ✓`);
  if (dom.duplicateIds.length === 0) passed.push('Unique IDs ✓');
  if (dom.deprecatedElements.length === 0) passed.push('No deprecated elements ✓');
  if (trustSignals.hasAboutPage) passed.push('About page ✓');
  if (trustSignals.hasContactPage) passed.push('Contact page ✓');
  if (trustSignals.hasPrivacyPage) passed.push('Privacy page ✓');
  if (trustSignals.hasAuthor) passed.push('Author ✓');
  if (trustSignals.socialLinksCount > 0) passed.push(`Social (${trustSignals.socialPlatforms.join(', ')}) ✓`);

  // Mobile
  if (mobile && mobile.score >= 80) passed.push(`Mobile friendliness (${mobile.score}/100) ✓`);
  if (mobile && mobile.hasViewport && mobile.hasWidthDeviceWidth) passed.push('Viewport configuration ✓');
  if (mobile && mobile.hasMediaQueries) passed.push(`Media queries (${mobile.mediaQueryCount}) ✓`);
  if (mobile && (mobile.hasFlexbox || mobile.hasGrid)) passed.push('Responsive layout (flexbox/grid) ✓');
  if (mobile && mobile.hasManifest) passed.push('Web App Manifest ✓');
  if (mobile && mobile.responsiveImagesCount > 0) passed.push(`Responsive images (${mobile.responsiveImagesCount}) ✓`);
  if (mobile && !mobile.hasUserScalable) passed.push('Zooming enabled ✓');

  return passed;
}
