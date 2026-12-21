// lib/audit/analyzers/images.ts
import type { ImageData } from '../types';


export function analyzeImages(doc: Document): ImageData {
  const images = Array.from(doc.querySelectorAll('img'));
  const lazyLoaded = images.filter((img) => img.getAttribute('loading') === 'lazy').length;
  const lazyAboveFold = images.slice(0, 3).filter((img) => img.getAttribute('loading') === 'lazy').length;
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
    const src = img.getAttribute('src') || '';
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

    imageList.push({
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
    } else if (src.startsWith('http') && imageUrls.length < 15) {
      // Collect external image URLs for size checking
      imageUrls.push({ src, alt: (alt || '(no alt)').substring(0, 30) });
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
    clickableWithoutAlt, decorativeCount: withEmptyAlt, largeImages: images.length - srcsetCount,
    modernFormats, srcsetCount,
    brokenCount: brokenImages.length,
    brokenList: brokenImages.slice(0, 10),
    imageUrls: imageUrls.slice(0, 15), // For size checking
    imageList,
    pngList,
    withoutAltList,
    withoutDimensionsList,
    emptyAltList
  };
}
