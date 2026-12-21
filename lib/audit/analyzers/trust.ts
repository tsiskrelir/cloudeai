// lib/audit/analyzers/trust.ts
import type { SchemaData, TrustSignalsData } from '../types';
import { PATTERNS } from '../../checks/patterns';

export function analyzeTrustSignals(doc: Document, schema: SchemaData): TrustSignalsData {
  const allLinks = Array.from(doc.querySelectorAll('a[href]'));
  const hrefs = allLinks.map((a) => (a.getAttribute('href') || '').toLowerCase());
  const texts = allLinks.map((a) => (a.textContent || '').toLowerCase());
  const bodyText = doc.body?.textContent?.toLowerCase() || '';
  const htmlLower = doc.documentElement?.outerHTML?.toLowerCase() || '';

  // About page detection - check multiple languages
  const aboutPatterns = ['about', 'über-uns', 'ueber-uns', 'uber-uns', '%c3%bcber-uns', 'unternehmen', 'impressum', 'a-propos', 'qui-sommes-nous', 'შესახებ', 'о-нас', 'chi-siamo', 'qui-sommes-nous', 'quienes-somos'];
  const hasAboutPage = hrefs.some((h) => aboutPatterns.some((p) => h.includes(p))) || texts.some((t) => aboutPatterns.some((p) => t.includes(p)));
  // Contact page detection
  const contactPatterns = ['contact', 'kontakt', 'კონტაქტ', 'contatto', 'contacto', 'связаться'];
  const hasContactPage = hrefs.some((h) => contactPatterns.some((p) => h.includes(p))) || texts.some((t) => contactPatterns.some((p) => t.includes(p)));
  // Privacy page detection
  const privacyPatterns = ['privacy', 'datenschutz', 'კონფიდენციალ', 'privacidad', 'confidentialite', 'riservatezza'];
  const hasPrivacyPage = hrefs.some((h) => privacyPatterns.some((p) => h.includes(p))) || texts.some((t) => privacyPatterns.some((p) => t.includes(p)));
  const hasTermsPage = hrefs.some((h) => PATTERNS.TRUST_PATTERNS.terms.some((p) => h.includes(p)));
  const hasCookiePolicy = hrefs.some((h) => PATTERNS.TRUST_PATTERNS.cookie.some((p) => h.includes(p)));
  // Author detection - check multiple selectors and patterns
  const authorSelectors = ['[rel="author"]', '.author', '[itemprop="author"]', 'meta[name="author"]', '.post-author', '.entry-author', '.article-author', '[class*="author"]', '.verfasser', '.autor', '.by-author', '.byline'];
  const hasAuthor = authorSelectors.some((sel) => !!doc.querySelector(sel)) || bodyText.includes('geschrieben von') || bodyText.includes('author:') || bodyText.includes('written by');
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

