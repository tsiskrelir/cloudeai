// lib/audit/analyzers/accessibility.ts
import type { AriaData, AccessibilityData } from '../types';
import { parseInlineStyle } from '../shared';

function analyzeAria(doc: Document): AriaData {
  const landmarks = {
    main: doc.querySelectorAll('main, [role="main"]').length,
    nav: doc.querySelectorAll('nav, [role="navigation"]').length,
    header: doc.querySelectorAll('header, [role="banner"]').length,
    footer: doc.querySelectorAll('footer, [role="contentinfo"]').length,
    aside: doc.querySelectorAll('aside, [role="complementary"]').length,
    search: doc.querySelectorAll('[role="search"]').length,
    form: doc.querySelectorAll('form, [role="form"]').length,
    region: doc.querySelectorAll('[role="region"]').length,
  };

  const roles = [...new Set(Array.from(doc.querySelectorAll('[role]')).map((el) => el.getAttribute('role') || '').filter(Boolean))];
  const missingLandmarks: string[] = [];
  if (landmarks.main === 0) missingLandmarks.push('main');
  if (landmarks.nav === 0) missingLandmarks.push('navigation');
  if (landmarks.header === 0) missingLandmarks.push('banner/header');

  return {
    landmarks,
    ariaLabels: doc.querySelectorAll('[aria-label]').length,
    ariaDescribedby: doc.querySelectorAll('[aria-describedby]').length,
    ariaLabelledby: doc.querySelectorAll('[aria-labelledby]').length,
    ariaHidden: doc.querySelectorAll('[aria-hidden="true"]').length,
    ariaLive: doc.querySelectorAll('[aria-live]').length,
    ariaExpanded: doc.querySelectorAll('[aria-expanded]').length,
    roles, missingLandmarks,
  };
}

// Helper function to parse color values
function parseColor(color: string): { r: number; g: number; b: number } | null {
  if (!color || color === 'transparent' || color === 'inherit' || color === 'initial') return null;

  color = color.trim();
  // Handle rgb/rgba (semi-transparent colours depend on what is behind them: skip)
  const rgbMatch = color.match(/rgba?\s*\(\s*(\d+)\s*,?\s*(\d+)\s*,?\s*(\d+)\s*(?:[,/]\s*([\d.]+%?))?/i);
  if (rgbMatch) {
    const alpha = rgbMatch[4];
    if (alpha !== undefined && (alpha.endsWith('%') ? parseFloat(alpha) < 100 : parseFloat(alpha) < 1)) return null;
    return { r: parseInt(rgbMatch[1]), g: parseInt(rgbMatch[2]), b: parseInt(rgbMatch[3]) };
  }

  // Handle hex colors
  const hexMatch = color.match(/^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i);
  if (hexMatch) {
    return { r: parseInt(hexMatch[1], 16), g: parseInt(hexMatch[2], 16), b: parseInt(hexMatch[3], 16) };
  }

  // Handle short hex
  const shortHexMatch = color.match(/^#?([a-f\d])([a-f\d])([a-f\d])$/i);
  if (shortHexMatch) {
    return {
      r: parseInt(shortHexMatch[1] + shortHexMatch[1], 16),
      g: parseInt(shortHexMatch[2] + shortHexMatch[2], 16),
      b: parseInt(shortHexMatch[3] + shortHexMatch[3], 16)
    };
  }

  // Common color names
  const colorNames: Record<string, { r: number; g: number; b: number }> = {
    white: { r: 255, g: 255, b: 255 }, black: { r: 0, g: 0, b: 0 },
    red: { r: 255, g: 0, b: 0 }, green: { r: 0, g: 128, b: 0 }, blue: { r: 0, g: 0, b: 255 },
    gray: { r: 128, g: 128, b: 128 }, grey: { r: 128, g: 128, b: 128 },
    yellow: { r: 255, g: 255, b: 0 }, orange: { r: 255, g: 165, b: 0 },
    purple: { r: 128, g: 0, b: 128 }, pink: { r: 255, g: 192, b: 203 },
  };
  return colorNames[color.toLowerCase()] || null;
}

// Calculate relative luminance (WCAG formula)
function getLuminance(r: number, g: number, b: number): number {
  const [rs, gs, bs] = [r, g, b].map(c => {
    c = c / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

// Calculate contrast ratio between two colors
function getContrastRatio(color1: { r: number; g: number; b: number }, color2: { r: number; g: number; b: number }): number {
  const l1 = getLuminance(color1.r, color1.g, color1.b);
  const l2 = getLuminance(color2.r, color2.g, color2.b);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/** background-color, or a plain colour given in the background shorthand (no images or gradients). */
function backgroundColorOf(decl: Record<string, string>): string | null {
  if (decl['background-color']) return decl['background-color'];
  const bg = decl.background;
  if (!bg || /url\(|gradient\(/i.test(bg)) return null;
  const token = bg.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|\b[a-z]+\b/i)?.[0];
  return token && parseColor(token) ? token : null;
}

export function analyzeAccessibility(doc: Document, htmlLower: string): AccessibilityData {
  const aria = analyzeAria(doc);
  // An element has an accessible name if any of these supply one (simplified accname rules).
  const hasAria = (el: Element) => !!(el.getAttribute('aria-label')?.trim() || el.getAttribute('aria-labelledby')?.trim() || el.getAttribute('title')?.trim());
  const hasNamedImage = (el: Element) => !!el.querySelector('img[alt]:not([alt=""]), svg[aria-label], svg title, [role="img"][aria-label]');
  // Elements hidden from assistive technology need no accessible name.
  const hiddenFromAT = (el: Element) => !!el.closest('[aria-hidden="true"], [hidden], [inert]') || (el.getAttribute('style') || '').replace(/\s/g, '').includes('display:none');
  const labelFor = new Set(Array.from(doc.querySelectorAll('label[for]')).map((l) => l.getAttribute('for')));

  const buttonsWithoutLabel = Array.from(doc.querySelectorAll('button')).filter((btn) => !hiddenFromAT(btn) && !btn.textContent?.trim() && !hasAria(btn) && !hasNamedImage(btn)).length;
  const inputsWithoutLabel = Array.from(doc.querySelectorAll('input, select, textarea')).filter((input) => {
    const type = (input.getAttribute('type') || '').toLowerCase();
    if (['hidden', 'submit', 'button', 'reset', 'image'].includes(type) || hiddenFromAT(input)) return false;
    if (input.closest('label')) return false;
    const id = input.getAttribute('id');
    if (id && labelFor.has(id)) return false;
    // A placeholder is a weak label, but browsers and screen readers do use it.
    return !hasAria(input) && !input.getAttribute('placeholder')?.trim();
  }).length;
  const linksWithoutText = Array.from(doc.querySelectorAll('a[href]')).filter((a) => !hiddenFromAT(a) && !a.textContent?.trim() && !hasAria(a) && !hasNamedImage(a)).length;
  const iframesWithoutTitle = Array.from(doc.querySelectorAll('iframe')).filter((iframe) => !iframe.getAttribute('title')).length;

  const headingLevels = [1, 2, 3, 4, 5, 6].filter((level) => doc.querySelector(`h${level}`));
  const skippedHeadings: string[] = [];
  for (let i = 1; i < headingLevels.length; i++) { if (headingLevels[i] - headingLevels[i - 1] > 1) skippedHeadings.push(`H${headingLevels[i - 1]} → H${headingLevels[i]}`); }

  const hasSkipLink = !!(doc.querySelector('a[href="#main"]') || doc.querySelector('a[href="#content"]') || doc.querySelector('.skip-link') || doc.querySelector('[class*="skip"]'));
  const positiveTabindex = Array.from(doc.querySelectorAll('[tabindex]')).filter((el) => parseInt(el.getAttribute('tabindex') || '0', 10) > 0).length;
  const tablesWithoutHeaders = Array.from(doc.querySelectorAll('table')).filter((table) => !table.querySelector('th')).length;
  const autoplayMedia = doc.querySelectorAll('video[autoplay], audio[autoplay]').length;

  // Contrast checking - analyze inline styles and style attributes
  const lowContrastElements: { element: string; text: string; foreground: string; background: string; ratio: number; wcagAA: boolean; wcagAAA: boolean; section: string; css?: string }[] = [];
  let colorContrastIssues = 0;
  const sectionIssues: Record<string, number> = {};

  // Helper to get section name for an element
  const getSectionName = (el: Element): string => {
    // Check if inside specific semantic sections
    if (el.closest('header') || el.closest('[role="banner"]')) return 'Header';
    if (el.closest('footer') || el.closest('[role="contentinfo"]')) return 'Footer';
    if (el.closest('nav') || el.closest('[role="navigation"]')) return 'Navigation';
    if (el.closest('aside') || el.closest('[role="complementary"]')) return 'Sidebar';
    if (el.closest('main') || el.closest('[role="main"]')) return 'Main Content';
    if (el.closest('form')) return 'Form';
    if (el.closest('article')) return 'Article';
    if (el.closest('.hero') || el.closest('[class*="hero"]')) return 'Hero Section';
    if (el.closest('.banner') || el.closest('[class*="banner"]')) return 'Banner';
    if (el.closest('.card') || el.closest('[class*="card"]')) return 'Card';
    if (el.closest('.btn') || el.closest('button') || el.closest('[class*="button"]')) return 'Button';
    return 'Other';
  };

  // Contrast is only checked where both colours are known from inline styles:
  // on the element itself, or text colour on the element and background on its parent.
  // Stylesheet colours would need a rendering engine, so they are not guessed.
  const elementsWithColor = doc.querySelectorAll('[style]');
  elementsWithColor.forEach((el) => {
    const decl = parseInlineStyle(el.getAttribute('style') || '');
    const fgRaw = decl.color;
    if (!fgRaw) return;
    const ownText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent?.trim());
    if (!ownText) return;
    const bgRaw = backgroundColorOf(decl) || backgroundColorOf(parseInlineStyle(el.parentElement?.getAttribute('style') || ''));
    if (!bgRaw) return;
    const fgColor = parseColor(fgRaw);
    const bgColor = parseColor(bgRaw);
    if (!fgColor || !bgColor) return;

    const ratio = getContrastRatio(fgColor, bgColor);
    // WCAG 1.4.3: 4.5:1, or 3:1 for large text (24px, or 18.66px bold).
    const fontSize = parseFloat(decl['font-size'] || '');
    const bold = /^(bold|bolder|[6-9]00)$/.test(decl['font-weight'] || '') || /^(H[1-3]|STRONG|B)$/.test(el.tagName);
    const large = /^H[12]$/.test(el.tagName) || (decl['font-size']?.endsWith('px') && (fontSize >= 24 || (bold && fontSize >= 18.66)));
    const required = large ? 3 : 4.5;
    if (ratio >= required) return;

    colorContrastIssues++;
    const section = getSectionName(el);
    sectionIssues[section] = (sectionIssues[section] || 0) + 1;
    if (lowContrastElements.length < 8) {
      lowContrastElements.push({
        element: (el as HTMLElement).outerHTML?.substring(0, 150) || `<${el.tagName.toLowerCase()}>`,
        text: el.textContent?.trim().substring(0, 30) || '',
        foreground: fgRaw,
        background: bgRaw,
        ratio: Math.round(ratio * 100) / 100,
        wcagAA: false,
        wcagAAA: false,
        section,
      });
    }
  });

  // Contrast score calculation
  const passedWCAG_AA = colorContrastIssues === 0;
  const passedWCAG_AAA = colorContrastIssues === 0 && lowContrastElements.length === 0;
  const contrastScore = Math.max(0, 100 - (colorContrastIssues * 15));

  // Sort section issues by count and create contrastIssuesList
  const sortedSectionIssues = Object.entries(sectionIssues)
    .sort((a, b) => b[1] - a[1])
    .map(([section, count]) => ({ section, count }));

  // Group lowContrastElements by section for the contrastIssuesList
  const contrastIssuesList: { type: string; count: number; details: { element: string; foreground: string; background: string; ratio: number; wcagAA: boolean; wcagAAA: boolean; css?: string }[] }[] = [];

  const groupedBySection = new Map<string, typeof lowContrastElements>();
  lowContrastElements.forEach(item => {
    const existing = groupedBySection.get(item.section) || [];
    existing.push(item);
    groupedBySection.set(item.section, existing);
  });

  groupedBySection.forEach((details, type) => {
    contrastIssuesList.push({
      type,
      count: sectionIssues[type] || details.length,
      details: details.map(d => ({
        element: d.element,
        foreground: d.foreground,
        background: d.background,
        ratio: d.ratio,
        wcagAA: d.wcagAA,
        wcagAAA: d.wcagAAA,
        css: d.css
      }))
    });
  });

  // Sort by count descending
  contrastIssuesList.sort((a, b) => b.count - a.count);

  const contrastDetails = {
    lowContrastElements,
    passedWCAG_AA,
    passedWCAG_AAA,
    score: contrastScore,
    sectionIssues: sortedSectionIssues,
    contrastIssuesList
  };

  return {
    buttonsWithoutLabel, inputsWithoutLabel, linksWithoutText, iframesWithoutTitle, skippedHeadings,
    hasSkipLink, hasLangAttribute: !!doc.documentElement?.getAttribute('lang'), clickableImagesWithoutAlt: 0,
    positiveTabindex, hasMainLandmark: aria.landmarks.main > 0, hasNavLandmark: aria.landmarks.nav > 0,
    hasFocusVisible: htmlLower.includes(':focus-visible') || htmlLower.includes('focus-visible'),
    colorContrastIssues, contrastDetails, contrastIssuesList, aria, tablesWithoutHeaders, autoplayMedia
  };
}
