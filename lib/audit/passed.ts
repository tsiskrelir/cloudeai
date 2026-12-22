// lib/audit/passed.ts
import type { PageAnalysis } from './shared';


export function collectPassed(data: PageAnalysis): string[] {
  const passed: string[] = [];
  const { technical, international, content, links, images, schema, social, accessibility, dom, performance, security, trustSignals, mobile } = data;

  if (technical.title.isOptimal) passed.push('Title within suggested length range ✓');
  if (technical.metaDesc.isOptimal) passed.push('Description within suggested length range ✓');
  if (content.headings.h1.length === 1) passed.push('Single H1 ✓');
  if (images.withoutAlt === 0 && images.total > 0) passed.push('All images have alt ✓');
  if (images.withoutDimensions === 0 && images.total > 0) passed.push('Images have dimensions ✓');
  if (links.total > 0 && links.broken === 0) passed.push('No empty/invalid anchor hrefs detected ✓');
  if (schema.count > 0 && schema.invalid === 0) passed.push(`Schema.org without errors (${schema.types.join(', ')}) ✓`);
  if (social.isComplete) passed.push('Open Graph complete ✓');
  if (social.twitter.card) passed.push('Twitter Card ✓');
  if (accessibility.hasLangAttribute) passed.push(`lang: ${technical.language} ✓`);
  if (technical.canonical.valid && (technical.canonical.distinctCount ?? 1) === 1 && technical.canonical.count <= 1 && !technical.canonical.bodyCount) passed.push(`Single valid canonical declaration${technical.canonical.source === 'header' ? ' (HTTP Link header)' : ''} ✓`);
  if (technical.viewport.isMobileOptimized) passed.push('Viewport ✓');
  if (technical.favicon) passed.push('Favicon ✓');
  if (technical.appleTouchIcon) passed.push('Apple Touch Icon ✓');
  if (technical.charset) passed.push('Charset ✓');
  if (international.hreflangs.length > 0 && international.hasSelfReference && international.canonicalInHreflang && international.langMatchesHreflang && international.contentMatchesHreflang && international.issues.length === 0 && international.duplicateHreflangs.length === 0) passed.push(`Hreflang declarations (${international.hreflangs.length}) ✓`);
  if (security.isHttps) passed.push('Source URL uses HTTPS ✓');
  if (security.mixedContentCount === 0 && security.isHttps) passed.push('No explicit mixed-content URLs detected in HTML ✓');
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
  if (mobile && mobile.hasMediaQueries) passed.push(`Media queries (${mobile.mediaQueryCount}) ✓`);
  if (mobile && (mobile.hasFlexbox || mobile.hasGrid)) passed.push('Flexbox/grid declarations present ✓');
  if (mobile && mobile.hasManifest) passed.push('Web App Manifest ✓');
  if (mobile && mobile.responsiveImagesCount > 0) passed.push(`Responsive images (${mobile.responsiveImagesCount}) ✓`);
  if (mobile?.hasViewport && !mobile.hasUserScalable) passed.push('Zooming enabled ✓');

  return passed;
}

