// lib/audit/analyzers/trust.ts
import type { SchemaData, TrustSignalsData } from '../types';
import { PATTERNS } from '../../checks/patterns';

export function analyzeTrustSignals(doc: Document, schema: SchemaData): TrustSignalsData {
  const allLinks = Array.from(doc.querySelectorAll('a[href]'));
  // Decoded, so "/%D0%BE-%D0%BD%D0%B0%D1%81" matches "о-нас".
  const hrefs = allLinks.map((a) => {
    const raw = (a.getAttribute('href') || '').toLowerCase();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  });
  const texts = allLinks.map((a) => (a.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase());
  const bodyText = doc.body?.textContent?.toLowerCase() || '';
  const htmlLower = doc.documentElement?.outerHTML?.toLowerCase() || '';
  const T = PATTERNS.TRUST_PATTERNS;
  const linksTo = (patterns: string[]) =>
    hrefs.some((h) => patterns.some((p) => h.includes(p))) || texts.some((t) => patterns.some((p) => t.includes(p)));

  const hasAboutPage = linksTo(T.about);
  const hasContactPage = linksTo(T.contact);
  const hasPrivacyPage = linksTo(T.privacy);
  const hasTermsPage = linksTo(T.terms);
  const hasCookiePolicy = hrefs.some((h) => T.cookie.some((p) => h.includes(p)));
  // Author detection - check multiple selectors and patterns
  const authorSelectors = ['[rel="author"]', '.author', '[itemprop="author"]', 'meta[name="author"]', '.post-author', '.entry-author', '.article-author', '[class*="author"]', '.verfasser', '.autor', '.by-author', '.byline'];
  const hasAuthor = authorSelectors.some((sel) => !!doc.querySelector(sel)) || T.authorPhrases.some((p) => bodyText.includes(p)) || /"author"\s*:/.test(htmlLower);
  const hasPublishDate = !!(doc.querySelector('time[datetime]') || doc.querySelector('[itemprop="datePublished"]') || doc.querySelector('meta[property="article:published_time"]'));
  const hasModifiedDate = !!(doc.querySelector('[itemprop="dateModified"]') || doc.querySelector('meta[property="article:modified_time"]'));
  const hasCopyright = bodyText.includes('©') || bodyText.includes('copyright');
  const hasAddress = !!(doc.querySelector('address') || doc.querySelector('[itemprop="address"]'));
  // A phone number counts when it is marked up as one; digit patterns in text also match prices, IDs and dates.
  const hasPhone = hrefs.some((h) => h.startsWith('tel:')) || !!doc.querySelector('[itemprop="telephone"]') || /"telephone"\s*:/.test(htmlLower);
  const hasEmail = hrefs.some((h) => h.startsWith('mailto:')) || /[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/i.test(bodyText);

  const socialPlatforms: string[] = [];
  PATTERNS.SOCIAL_PLATFORMS.forEach((sp) => { if (hrefs.some((h) => h.includes(sp.pattern))) socialPlatforms.push(sp.name); });

  return { hasAboutPage, hasContactPage, hasPrivacyPage, hasTermsPage, hasCookiePolicy, hasAuthor, hasPublishDate, hasModifiedDate, hasCopyright, hasAddress, hasPhone, hasEmail, socialLinksCount: socialPlatforms.length, socialPlatforms: [...new Set(socialPlatforms)], hasSSLBadge: PATTERNS.TRUST_PATTERNS.ssl.some((p) => htmlLower.includes(p)), hasPaymentBadges: PATTERNS.TRUST_PATTERNS.payment.some((p) => htmlLower.includes(p)), hasReviews: PATTERNS.TRUST_PATTERNS.review.some((p) => htmlLower.includes(p)), hasCertifications: PATTERNS.TRUST_PATTERNS.certification.some((p) => htmlLower.includes(p)) };
}

