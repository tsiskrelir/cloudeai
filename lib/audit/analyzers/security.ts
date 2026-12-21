// lib/audit/analyzers/security.ts
import type { SecurityData } from '../types';


export function analyzeSecurity(doc: Document, sourceUrl: string, htmlLower: string): SecurityData {
  const isHttps = sourceUrl?.startsWith('https://') ?? false;
  const mixedContentUrls: string[] = [];
  if (isHttps) {
    const loaded = 'img[src], script[src], iframe[src], video[src], audio[src], source[src], embed[src], object[data], link[href][rel~="stylesheet" i], link[href][rel~="icon" i], link[href][rel~="preload" i], link[href][rel~="modulepreload" i], link[href][rel~="manifest" i]';
    doc.querySelectorAll(loaded).forEach((el) => {
      const url = (el.getAttribute('src') || el.getAttribute('href') || el.getAttribute('data') || '').trim();
      if (/^http:\/\//i.test(url)) mixedContentUrls.push(url);
    });
  }

  return {
    isHttps, mixedContentCount: mixedContentUrls.length, mixedContentUrls: mixedContentUrls.slice(0, 5), protocolRelativeCount: doc.querySelectorAll('[src^="//"], [href^="//"]').length, unsafeExternalLinks: 0,
    hasCSP: !!doc.querySelector('meta[http-equiv="content-security-policy" i]'), hasXFrameOptions: false, hasXContentTypeOptions: false, hasReferrerPolicy: !!doc.querySelector('meta[name="referrer"]'), hasCORS: false,
    formWithoutAction: doc.querySelectorAll('form:not([action])').length, passwordFieldWithoutAutocomplete: doc.querySelectorAll('input[type="password"]:not([autocomplete])').length,
  };
}
