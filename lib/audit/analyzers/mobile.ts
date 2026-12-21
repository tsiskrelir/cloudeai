// lib/audit/analyzers/mobile.ts
import { benefitsFromSrcset } from './images';
import type { MobileData } from '../types';
import { parseInlineStyle } from '../shared';

export function analyzeMobile(doc: Document, html: string, sourceUrl: string): MobileData {
  const issues: string[] = [];
  let score = 100;

  // Viewport analysis
  const viewportMeta = doc.querySelector('meta[name="viewport"]');
  const viewportContent = viewportMeta?.getAttribute('content') || null;
  const hasViewport = !!viewportContent;
  const hasWidthDeviceWidth = viewportContent?.includes('width=device-width') ?? false;
  const hasInitialScale = viewportContent?.includes('initial-scale') ?? false;
  const hasUserScalable = viewportContent?.includes('user-scalable=no') || viewportContent?.includes('user-scalable=0') || false;

  if (!hasViewport) {
    issues.push('Missing viewport meta tag - page will display incorrectly on mobile');
    score -= 30; // More severe penalty
  } else if (!hasWidthDeviceWidth) {
    issues.push('Viewport missing width=device-width');
    score -= 15;
  }
  if (hasUserScalable) {
    issues.push('user-scalable=no blocks zooming - accessibility issue');
    score -= 10;
  }

  // Mobile-specific meta tags
  const hasThemeColor = !!doc.querySelector('meta[name="theme-color"]');
  const hasAppleMobileWebAppCapable = !!doc.querySelector('meta[name="apple-mobile-web-app-capable"]');
  const hasAppleTouchIcon = !!doc.querySelector('link[rel="apple-touch-icon"]');
  const hasManifest = !!doc.querySelector('link[rel="manifest"]');

  // Tap targets: only sizes we can actually see (inline width/height in px).
  // WCAG 2.2 (2.5.8) minimum target size is 24×24 CSS px.
  const clickables = doc.querySelectorAll('a[href], button, input[type="button"], input[type="submit"], [onclick], [role="button"]');
  const tapTargetsList: { element: string; size: string }[] = [];
  let smallTapTargets = 0;
  const MIN_TARGET = 24;

  clickables.forEach((el) => {
    const decl = parseInlineStyle(el.getAttribute('style') || '');
    const w = decl.width?.match(/^(\d+(?:\.\d+)?)px$/)?.[1];
    const h = decl.height?.match(/^(\d+(?:\.\d+)?)px$/)?.[1];
    const small = (w && parseFloat(w) < MIN_TARGET) || (h && parseFloat(h) < MIN_TARGET);
    if (!small) return;
    smallTapTargets++;
    if (tapTargetsList.length < 5) tapTargetsList.push({ element: el.tagName.toLowerCase(), size: `${w || 'auto'}×${h || 'auto'}px` });
  });

  if (smallTapTargets > 0) {
    issues.push(`${smallTapTargets} tap target(s) smaller than ${MIN_TARGET}×${MIN_TARGET}px`);
    score -= Math.min(15, smallTapTargets * 3);
  }

  // Text size analysis - look for small font sizes in styles
  const htmlLower = html.toLowerCase();
  const smallFontMatches = htmlLower.match(/font-size\s*:\s*(\d+)px/g) || [];
  let smallTextElements = 0;
  smallFontMatches.forEach((match) => {
    const size = parseInt(match.match(/(\d+)/)?.[1] || '16');
    if (size < 12) smallTextElements++;
  });

  // Check for relative font sizes (good practice)
  const usesRelativeFontSizes = htmlLower.includes('font-size:') &&
    (htmlLower.includes('rem') || htmlLower.includes('em') || htmlLower.includes('%'));

  if (smallTextElements > 3) {
    issues.push(`${smallTextElements} elements with <12px font - hard to read on mobile`);
    score -= 10;
  }

  // Media queries, flexbox, grid: visible only in inline CSS. With external
  // stylesheets we cannot see the CSS, so "no responsive design" is not claimed.
  const mediaQueryMatches = html.match(/@media[^{]+\{/g) || [];
  const hasMediaQueries = mediaQueryMatches.length > 0 || !!doc.querySelector('link[rel~="stylesheet" i][media*="width"], source[media*="width"]');
  const mediaQueryCount = mediaQueryMatches.length;
  const hasFlexbox = /display\s*:\s*(inline-)?flex/.test(htmlLower);
  const hasGrid = /display\s*:\s*(inline-)?grid/.test(htmlLower);
  const hasExternalCss = doc.querySelectorAll('link[rel~="stylesheet" i][href]').length > 0;
  const responsiveUnknown = hasExternalCss;

  // Normal HTML flow adapts to the screen by itself, so missing media queries/flexbox/grid
  // are not a problem on their own. They are only mentioned (not scored) for context.
  if (!hasMediaQueries && !hasFlexbox && !hasGrid && !responsiveUnknown) {
    issues.push('No media queries, flexbox or grid found in inline CSS');
  }

  // Fixed widths wider than a phone screen. Only the `width` property counts
  // (max-width/min-width are what make layouts responsive), and width attributes
  // on images/video/iframes are intrinsic sizes that CSS usually scales down.
  let fixedWidthElements = 0;
  let horizontalScrollRisk = false;
  const fixedWidthList: { width: string; context: string; elementId?: string | null; snippet?: string }[] = [];
  const warningWidthThreshold = 320;
  const mobileWidthThreshold = 360;

  const describe = (el: Element, widthText: string, source: 'style' | 'attr') => {
    const tagName = el.tagName.toLowerCase();
    const id = el.getAttribute('id');
    const className = el.getAttribute('class');
    const attrs = [
      id ? ` id="${id}"` : '',
      className ? ` class="${className.substring(0, 60)}"` : '',
      source === 'attr' ? ` width="${widthText}"` : ` style="width: ${widthText};"`,
    ].join('');
    return { context: `<${tagName}${id ? ` id="${id}"` : ''}${className ? ` class="${className.substring(0, 50)}"` : ''}>`, snippet: `<${tagName}${attrs}>`, elementId: id };
  };

  const recordWidth = (el: Element, width: number, widthText: string, source: 'style' | 'attr') => {
    if (width <= warningWidthThreshold) return;
    fixedWidthElements++;
    if (width > mobileWidthThreshold) horizontalScrollRisk = true;
    if (fixedWidthList.length < 10) fixedWidthList.push({ width: `${width}px`, ...describe(el, widthText, source) });
  };

  doc.querySelectorAll('body [style]').forEach((el) => {
    const decl = parseInlineStyle(el.getAttribute('style') || '');
    const px = decl.width?.match(/^(\d+(?:\.\d+)?)px$/);
    if (!px) return;
    // width:800px together with max-width:100% shrinks on phones.
    if (decl['max-width'] && /%|vw/.test(decl['max-width'])) return;
    recordWidth(el, parseFloat(px[1]), decl.width, 'style');
  });

  doc.querySelectorAll('table[width], td[width], th[width]').forEach((el) => {
    const raw = el.getAttribute('width') || '';
    if (raw.includes('%')) return;
    const width = parseInt(raw, 10);
    if (!Number.isNaN(width)) recordWidth(el, width, raw, 'attr');
  });

  // Without width=device-width the page is laid out at desktop width anyway; that is reported
  // as a viewport problem, and per-element overflow would only repeat it.
  if (!hasWidthDeviceWidth) horizontalScrollRisk = false;

  if (horizontalScrollRisk) {
    issues.push(`Fixed-width elements >${mobileWidthThreshold}px cause horizontal scrolling on mobile`);
    score -= 15;
  } else if (fixedWidthElements > 0) {
    issues.push(`${fixedWidthElements} element(s) with fixed width >${warningWidthThreshold}px may cause issues on small screens`);
  }

  // Responsive images: only images large enough for srcset to matter.
  const images = Array.from(doc.querySelectorAll('img'));
  const totalImages = images.length;
  const srcsetCandidates = images.filter(benefitsFromSrcset);
  const responsiveImagesCount = srcsetCandidates.filter((img) => img.hasAttribute('srcset') || img.closest('picture')).length;

  if (srcsetCandidates.length >= 3 && responsiveImagesCount < srcsetCandidates.length * 0.3) {
    issues.push(`Only ${responsiveImagesCount}/${srcsetCandidates.length} content images have srcset - phones download desktop-sized images`);
    score -= 10;
  }

  // Bonus points (reduced to not inflate scores)
  if (hasThemeColor) score += 1;
  if (usesRelativeFontSizes) score += 2;

  return {
    hasViewport,
    viewportContent,
    hasWidthDeviceWidth,
    hasInitialScale,
    hasUserScalable,
    smallTapTargets,
    tapTargetsList,
    smallTextElements,
    usesRelativeFontSizes,
    hasMediaQueries,
    mediaQueryCount,
    responsiveUnknown,
    hasFlexbox,
    hasGrid,
    horizontalScrollRisk,
    fixedWidthElements,
    fixedWidthList,
    hasThemeColor,
    hasAppleMobileWebAppCapable,
    hasAppleTouchIcon,
    hasManifest,
    responsiveImagesCount,
    srcsetCandidates: srcsetCandidates.length,
    totalImages,
    score: Math.max(0, Math.min(100, score)),
    issues
  };
}
