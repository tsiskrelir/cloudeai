// lib/audit/analyzers/images.ts
import type { ImageData } from '../types';

const declaredWidth = (img: Element): number | null => {
  const w = parseInt(img.getAttribute('width') || '', 10);
  return Number.isFinite(w) && w > 0 ? w : null;
};

const isVectorOrInline = (src: string) => /^data:/i.test(src) || /\.svg(?:[?#]|$)/i.test(src);

/**
 * Whether an image is big enough for srcset to matter. SVGs scale by
 * themselves, and icons, flags and small logos (declared width up to 200px)
 * gain nothing from several sizes.
 */
export function benefitsFromSrcset(img: Element): boolean {
  const src = img.getAttribute('src') || '';
  if (!src || isVectorOrInline(src)) return false;
  const width = declaredWidth(img);
  return width === null || width > 200;
}

/** Visible text before an element, in characters (stops counting at `limit`). */
function textBefore(doc: Document, el: Element, limit: number): number {
  const body = doc.body;
  if (!body) return 0;
  const walker = doc.createTreeWalker(body, 4 /* NodeFilter.SHOW_TEXT */);
  let count = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (el.compareDocumentPosition(node) & 4 /* FOLLOWING */) break;
    const parent = node.parentElement;
    if (parent && /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(parent.tagName)) continue;
    count += (node.textContent || '').replace(/\s+/g, ' ').trim().length;
    if (count >= limit) break;
  }
  return count;
}

/**
 * Lazy-loaded images that are probably in the first screen. Without rendering
 * the page this is an estimate: a content-sized image (not an icon, not in the
 * footer) with little text before it in the HTML. Small images such as logos
 * and flags are left out: they are not the Largest Contentful Paint.
 */
export function lazyImagesNearTop(doc: Document): Element[] {
  const candidates = Array.from(doc.querySelectorAll('img[loading="lazy" i]')).filter((img) => {
    if (img.closest('footer, [role="contentinfo"], noscript, template')) return false;
    const width = declaredWidth(img);
    return width === null || width >= 300;
  });
  return candidates.slice(0, 5).filter((img) => textBefore(doc, img, 400) < 400);
}

export function analyzeImages(doc: Document): ImageData {
  const images = Array.from(doc.querySelectorAll('img'));
  const lazyLoaded = images.filter((img) => img.getAttribute('loading') === 'lazy').length;
  const lazyAboveFold = lazyImagesNearTop(doc).length;
  const clickableWithoutAlt = images.filter((img) => { const p = img.parentElement; return (p?.tagName === 'A' || p?.tagName === 'BUTTON') && !img.getAttribute('alt'); }).length;
  const srcsetCount = images.filter((img) => img.hasAttribute('srcset')).length;
  const modernFormats = images.filter((img) => { const src = img.getAttribute('src') || ''; return src.includes('.webp') || src.includes('.avif'); }).length;

  // Check for broken/invalid image sources
  const brokenImages: { src: string; alt: string }[] = [];
  // Collect image URLs for size checking
  const imageUrls: { src: string; alt: string }[] = [];
  // Collect images without alt
  const withoutAltList: { src: string; context: string; elementId?: string | null; snippet?: string }[] = [];
  // Collect images without dimensions
  const withoutDimensionsList: { src: string; alt: string; elementId?: string | null; snippet?: string }[] = [];
  // Collect images with empty alt
  const emptyAltList: { src: string; context: string; elementId?: string | null; snippet?: string }[] = [];
  const imageList: {
    src: string;
    url: string | null;
    alt: string;
    width: string | null;
    height: string | null;
    id: string | null;
    className: string | null;
    format: string | null;
    hasAlt: boolean;
    hasDimensions: boolean;
  }[] = [];
  const pngList: {
    src: string;
    alt: string;
    width: string | null;
    height: string | null;
    id: string | null;
    className: string | null;
    format: string | null;
    hasAlt: boolean;
    hasDimensions: boolean;
  }[] = [];

  const getFormatFromSrc = (src: string): string | null => {
    if (!src) return null;
    const cleanSrc = src.split('?')[0]?.split('#')[0] || '';
    const match = cleanSrc.match(/\.([a-z0-9]+)$/i);
    return match ? match[1].toLowerCase() : null;
  };

  const buildImageSnippet = (img: Element): string => {
    const src = img.getAttribute('src');
    const alt = img.getAttribute('alt');
    const width = img.getAttribute('width');
    const height = img.getAttribute('height');
    const id = img.getAttribute('id');
    const className = img.getAttribute('class');
    const attrs = [
      src ? ` src="${src.substring(0, 60)}"` : '',
      alt !== null ? ` alt="${alt.substring(0, 40)}"` : '',
      width ? ` width="${width}"` : '',
      height ? ` height="${height}"` : '',
      id ? ` id="${id}"` : '',
      className ? ` class="${className.substring(0, 40)}"` : '',
    ].join('');
    return `<img${attrs}>`;
  };

  images.forEach((img) => {
    // Lazy loaders put a data: placeholder in src and the real file in a data attribute.
    const rawSrc = img.getAttribute('src') || '';
    const lazySrc = ['data-src', 'data-lazy-src', 'data-orig-src', 'data-original', 'data-lazy']
      .map((a) => (img.getAttribute(a) || '').trim()).find((v) => v && !v.startsWith('data:'))
      || (img.getAttribute('data-srcset') || img.getAttribute('data-lazy-srcset') || '').trim().split(/\s+/)[0] || '';
    const src = rawSrc && !rawSrc.startsWith('data:') ? rawSrc : lazySrc || rawSrc;
    const alt = img.getAttribute('alt');
    const hasAlt = img.hasAttribute('alt');
    const hasWidth = img.hasAttribute('width');
    const hasHeight = img.hasAttribute('height');
    const id = img.getAttribute('id');
    const className = img.getAttribute('class');
    const width = img.getAttribute('width');
    const height = img.getAttribute('height');
    const format = getFormatFromSrc(src);
    const hasDimensions = hasWidth && hasHeight;

    let url: string | null = null;
    try { const u = new URL(src, doc.baseURI); u.hash = ''; if (/^https?:$/.test(u.protocol)) url = u.href; } catch { /* not a URL */ }
    imageList.push({
      src,
      url,
      alt: alt || '',
      width,
      height,
      id,
      className,
      format,
      hasAlt,
      hasDimensions,
    });

    if (format === 'png') {
      pngList.push({
        src,
        alt: alt || '',
        width,
        height,
        id,
        className,
        format,
        hasAlt,
        hasDimensions,
      });
    }

    // Get context (parent tag or nearby text)
    const parent = img.parentElement;
    const context = parent?.tagName === 'A' ? `in link: ${(parent.getAttribute('href') || '').substring(0, 30)}` :
                    parent?.tagName === 'FIGURE' ? 'in figure element' :
                    parent?.className ? `class: ${parent.className.substring(0, 20)}` : '';

    // Check for empty, invalid, or placeholder sources
    if (!src || src === '#' || src === 'undefined' || src === 'null' ||
        src.startsWith('data:,') || src === 'about:blank' ||
        (src.startsWith('data:') && src.length < 50)) {
      brokenImages.push({ src: src || '(empty)', alt: (alt || '(no alt)').substring(0, 30) });
    } else {
      // Collect external image URLs for size checking
      try { const resolved = new URL(src, doc.baseURI); resolved.hash = ''; if (/^https?:$/.test(resolved.protocol) && !imageUrls.some(u => u.src === resolved.href)) imageUrls.push({ src: resolved.href, alt: (alt || '(no alt)').substring(0, 30) }); } catch {}
    }

    // Track images without alt attribute
    if (!hasAlt && withoutAltList.length < 10) {
      const shortSrc = src.length > 60 ? '...' + src.substring(src.length - 50) : src;
      withoutAltList.push({ src: shortSrc, context, elementId: id, snippet: buildImageSnippet(img) });
    }

    // Track images with empty alt (that aren't decorative)
    if (hasAlt && alt === '' && emptyAltList.length < 10) {
      const shortSrc = src.length > 60 ? '...' + src.substring(src.length - 50) : src;
      emptyAltList.push({ src: shortSrc, context, elementId: id, snippet: buildImageSnippet(img) });
    }

    // Track images without dimensions
    if ((!hasWidth || !hasHeight) && withoutDimensionsList.length < 10) {
      const shortSrc = src.length > 60 ? '...' + src.substring(src.length - 50) : src;
      withoutDimensionsList.push({ src: shortSrc, alt: (alt || '(no alt)').substring(0, 30), elementId: id, snippet: buildImageSnippet(img) });
    }
  });

  const withoutAlt = images.filter((img) => !img.hasAttribute('alt')).length;
  const withEmptyAlt = images.filter((img) => img.getAttribute('alt') === '').length;
  const withoutDimensions = images.filter((img) => !img.hasAttribute('width') || !img.hasAttribute('height')).length;

  return {
    total: images.length, withoutAlt, withEmptyAlt, withoutDimensions, lazyLoaded, lazyAboveFold,
    clickableWithoutAlt, decorativeCount: withEmptyAlt, largeImages: images.filter((img) => benefitsFromSrcset(img) && !img.hasAttribute('srcset')).length,
    modernFormats, srcsetCount,
    brokenCount: brokenImages.length,
    brokenList: brokenImages.slice(0, 10),
    imageTargetCount: imageUrls.length,
    imageUrls: imageUrls.slice(0, 40), // For size checking
    imageList,
    pngList,
    withoutAltList,
    withoutDimensionsList,
    emptyAltList
  };
}

