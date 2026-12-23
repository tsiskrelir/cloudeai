// lib/audit/pageType.ts
//
// What kind of page this is (home, article, product, ...), from structured
// data, the URL and the page itself, and what that kind of page should have.
// A product page without Product markup misses rich results; an article
// without an author or date gives readers and Google less to trust. The
// detection is a best guess and says how sure it is; unmet expectations are
// recommendations and never cost points.
import type { AuditIssue, CategoryId, PageType, PageTypeData, PageTypeExpectation, SchemaData, SocialData, TrustSignalsData } from './types';

type Json = Record<string, unknown>;

/** All JSON-LD objects on the page, flattened (@graph and nested values included). */
export function jsonLdObjects(doc: Document): Json[] {
  const out: Json[] = [];
  const visit = (v: unknown, depth: number) => {
    if (depth > 6 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach((x) => visit(x, depth + 1)); return; }
    const o = v as Json;
    if (o['@type']) out.push(o);
    for (const [k, x] of Object.entries(o)) if (k !== '@context') visit(x, depth + 1);
  };
  doc.querySelectorAll('script[type="application/ld+json" i]').forEach((s) => {
    try { visit(JSON.parse(s.textContent || ''), 0); } catch { /* reported by the schema check */ }
  });
  return out;
}

const typesOf = (o: Json): string[] => (Array.isArray(o['@type']) ? o['@type'] : [o['@type']]).map((t) => String(t).replace(/^https?:\/\/schema\.org\//, ''));
const has = (v: unknown) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length);

const ARTICLE = /^(Article|BlogPosting|NewsArticle|TechArticle|Report|ScholarlyArticle|LiveBlogPosting|OpinionNewsArticle|AnalysisNewsArticle)$/;
const PRODUCT = /^(Product|ProductGroup|IndividualProduct|Vehicle|Car|SoftwareApplication|MobileApplication|WebApplication|Book)$/;
const LOCAL = /(LocalBusiness|Store|Restaurant|Hotel|LodgingBusiness|Dentist|Physician|MedicalClinic|LegalService|Attorney|Notary|TravelAgency|AutoRepair|BeautySalon|HealthClub|RealEstateAgent|FoodEstablishment|CafeOrCoffeeShop|Bakery|BarOrPub|Accommodation|Campground|Hostel|Motel|Resort)$/;
const EVENT = /^(Event|TouristTrip|Trip|BusTrip|Flight|TouristAttraction|TouristDestination|Course|EducationEvent|MusicEvent|SportsEvent)$/;

const PATH_RULES: [RegExp, PageType][] = [
  [/\/(blog|news|nachrichten|noticias|novosti|новости|блог|magazin|magazine|ratgeber|article|artikel|articulo|artigo|post|posts|insights|stories)(\/|-|$)|\/\d{4}\/\d{2}\//i, 'article'],
  [/\/(product|products|produkt|produkte|producto|produto|item|dp|p)\/[^/]+/i, 'product'],
  [/\/(category|categories|kategorie|categoria|categoria|catalog|katalog|collections?|shop|c)(\/|$)/i, 'category'],
  [/\/(contact|contacts|kontakt|kontakte|contacto|contato|contatti|kontakty|контакты|контакт|კონტაქტი)(-us)?(\/|\.|$)/i, 'contact'],
  [/\/(about|about-us|ueber-uns|uber-uns|über-uns|wir|team|quienes-somos|sobre|sobre-nos|o-nas|o-kompanii|про-нас|о-нас|ჩვენს-შესახებ)(\/|\.|$)/i, 'about'],
  [/\/(impressum|imprint|privacy|privacy-policy|datenschutz|datenschutzerklaerung|terms|agb|terminos|termos|cookie|cookies|legal|disclaimer|politica-de-privacidad)(\/|\.|-|$)/i, 'legal'],
  [/\/(tours?|trips?|excursions?|touren|reisen|excursiones|passeios|туры|тур|event|events|veranstaltung(en)?|eventos)(\/|$)/i, 'event'],
  [/\/(services?|leistungen|dienstleistungen|servicios|servicos|услуги|პროდუქტები|solutions)(\/|$)/i, 'service'],
];

const LABELS: Record<PageType, string> = {
  home: 'Home page', article: 'Article or blog post', product: 'Product page', category: 'Category or listing', 'local-business': 'Local business page',
  service: 'Service page', event: 'Event, trip or bookable offer', contact: 'Contact page', about: 'About page', legal: 'Legal page', other: 'General page',
};

interface Profile {
  focus: string;
  weights: Partial<Record<CategoryId, number>>;
  /** Issue ids that do not apply to this kind of page. */
  relaxed?: string[];
}
export const PROFILES: Record<PageType, Profile> = {
  home: { focus: 'Brand and site identity (Organization and WebSite markup, a title with the brand), crawlability and speed.', weights: { indexing: 3, onpage: 3, structured: 2, performance: 3, content: 1 } },
  article: { focus: 'Content quality and trust: a visible author and date, Article markup, readable text.', weights: { content: 3, structured: 2, ai: 2, onpage: 2 } },
  product: { focus: 'Product markup with price and availability for rich results, images and speed.', weights: { structured: 3, performance: 3, content: 2, links: 2 } },
  category: { focus: 'Crawlable links to the items, pagination, and a short unique intro.', weights: { indexing: 3, links: 3, content: 1, structured: 1 }, relaxed: ['thin-content'] },
  'local-business': { focus: 'LocalBusiness markup with address, phone and hours, and mobile use.', weights: { structured: 3, mobile: 3, ai: 2, content: 1 } },
  service: { focus: 'A clear description of the service and an easy way to get in touch.', weights: { content: 3, onpage: 2, ai: 2 } },
  event: { focus: 'Trip or event details people compare: dates, price, what is included, and markup for them.', weights: { structured: 2, content: 3, performance: 2 } },
  contact: { focus: 'Ways to get in touch that work on mobile: phone, email, form, address.', weights: { content: 1, structured: 1, mobile: 3, performance: 1 }, relaxed: ['thin-content', 'hard-to-read'] },
  about: { focus: 'Who is behind the site: people, credentials, Organization markup.', weights: { ai: 3, content: 2, performance: 1 }, relaxed: ['thin-content'] },
  legal: { focus: 'Legal pages only need to be reachable; ranking does not matter here.', weights: { content: 1, structured: 0, performance: 1, ai: 1, onpage: 1 }, relaxed: ['thin-content', 'hard-to-read', 'no-schema', 'no-meta-desc', 'meta-desc-short'] },
  other: { focus: 'General checks; no page-type specific expectations.', weights: {} },
};

export interface PageFacts {
  objects: Json[];
  schema: SchemaData;
  social: SocialData;
  trust: TrustSignalsData;
  wordCount: number;
  title: string;
}

function pathOf(url: string): string | null {
  try { return new URL(url).pathname; } catch { return null; }
}

export function detectPageType(doc: Document, sourceUrl: string, facts: PageFacts): Pick<PageTypeData, 'type' | 'label' | 'confidence' | 'evidence'> {
  const points = new Map<PageType, number>();
  const evidence = new Map<PageType, string[]>();
  const add = (t: PageType, n: number, why: string) => {
    points.set(t, (points.get(t) ?? 0) + n);
    evidence.set(t, [...(evidence.get(t) ?? []), why]);
  };

  // Structured data: the page's own statement of what it is.
  const seen = new Set<string>();
  for (const o of facts.objects) {
    for (const t of typesOf(o)) {
      if (seen.has(t)) continue;
      seen.add(t);
      if (ARTICLE.test(t)) add('article', 4, `${t} markup`);
      else if (PRODUCT.test(t)) add('product', 4, `${t} markup`);
      else if (/^(CollectionPage|ItemList|OfferCatalog|SearchResultsPage)$/.test(t)) add('category', t === 'ItemList' ? 2 : 3, `${t} markup`);
      else if (EVENT.test(t)) add('event', 4, `${t} markup`);
      else if (t === 'Service') add('service', 3, 'Service markup');
      else if (t === 'ContactPage') add('contact', 4, 'ContactPage markup');
      else if (t === 'AboutPage') add('about', 4, 'AboutPage markup');
      // Site-wide business markup sits on every page; only a hint.
      else if (LOCAL.test(t)) add('local-business', 2, `${t} markup`);
    }
  }

  const path = pathOf(sourceUrl);
  if (path !== null) {
    if (/^\/([a-z]{2}([-_][a-z]{2})?\/?)?(index\.(html?|php))?$/i.test(path)) add('home', 6, 'site root URL');
    for (const [re, t] of PATH_RULES) if (re.test(path)) { add(t, 3, `URL path ${path}`); break; }
  }

  const ogType = facts.social.og.type?.toLowerCase();
  if (ogType === 'article') add('article', 2, 'og:type article');
  if (ogType === 'product' || ogType === 'og:product') add('product', 3, 'og:type product');

  const text = (doc.body?.textContent || '').toLowerCase();
  if (doc.querySelector('article time[datetime], article [itemprop="datePublished"], meta[property="article:published_time"]')) add('article', 2, 'dated <article>');
  if (/add to (cart|basket|bag)|in den warenkorb|añadir al carrito|adicionar ao carrinho|в корзину|кошик/.test(text)) add('product', 2, 'add-to-cart text');
  if (doc.querySelector('form textarea, form input[type="email"]') && doc.querySelector('a[href^="tel:"], a[href^="mailto:"]')) add('contact', 1, 'contact form and phone or email link');
  if (doc.querySelector('iframe[src*="google.com/maps"], iframe[src*="maps.google"], a[href*="maps.google"], a[href*="goo.gl/maps"], a[href*="maps.app.goo.gl"]')) add('local-business', 1, 'map');

  const ranked = [...points.entries()].sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  if (!best || best[1] < 3) return { type: 'other', label: LABELS.other, confidence: 'low', evidence: best ? evidence.get(best[0])! : [] };
  const margin = best[1] - (second?.[1] ?? 0);
  // One clear, unopposed signal (a URL like /impressum/) is enough for medium.
  const confidence = best[1] >= 6 && margin >= 3 ? 'high' : best[1] >= 3 && margin >= 2 ? 'medium' : 'low';
  return { type: best[0], label: LABELS[best[0]], confidence, evidence: evidence.get(best[0])! };
}

/** Checks what this kind of page should have. */
export function pageTypeExpectations(type: PageType, doc: Document, f: PageFacts): PageTypeExpectation[] {
  const all = (re: RegExp) => f.objects.filter((o) => typesOf(o).some((t) => re.test(t)));
  const articles = all(ARTICLE);
  const products = all(/^(Product|ProductGroup|IndividualProduct)$/);
  const locals = all(LOCAL);
  const orgs = all(/^(Organization|Corporation|NGO|EducationalOrganization|OnlineBusiness|OnlineStore)$|LocalBusiness$/).concat(locals);
  const offers = (o: Json) => {
    const list = Array.isArray(o.offers) ? o.offers : o.offers ? [o.offers] : [];
    return list.filter((x): x is Json => !!x && typeof x === 'object');
  };
  const telLink = !!doc.querySelector('a[href^="tel:"]');
  const mailLink = !!doc.querySelector('a[href^="mailto:"]');
  const form = !!doc.querySelector('form input[type="email"], form textarea');
  const image = !!f.social.og.image || f.objects.some((o) => has(o.image));
  const e = (id: string, label: string, met: boolean | null, detail?: string): PageTypeExpectation => ({ id, label, met, ...(detail ? { detail } : {}) });

  switch (type) {
    case 'article': return [
      e('article-markup', 'Article, BlogPosting or NewsArticle markup', articles.length > 0),
      e('author', 'A named author (visible byline or in markup)', f.trust.hasAuthor || articles.some((a) => has(a.author))),
      e('date', 'A publication or update date', f.trust.hasPublishDate || f.trust.hasModifiedDate || articles.some((a) => has(a.datePublished) || has(a.dateModified))),
      e('image', 'A lead image (og:image or in markup)', image),
      e('length', 'At least 300 words of text', f.wordCount >= 300, `${f.wordCount} words`),
    ];
    case 'product': {
      const allOffers = products.flatMap(offers);
      return [
        e('product-markup', 'Product markup', products.length > 0),
        e('price', 'Price and currency in the markup (offers)', products.length ? allOffers.some((o) => (has(o.price) || has(o.lowPrice)) && has(o.priceCurrency)) : false),
        e('availability', 'Availability in the markup', products.length ? allOffers.some((o) => has(o.availability)) : false),
        e('image', 'Product image', products.some((p) => has(p.image)) || !!f.social.og.image),
        e('reviews', 'Ratings or reviews (if you have them)', products.some((p) => has(p.aggregateRating) || has(p.review)) || null),
        e('breadcrumb', 'Breadcrumbs', f.schema.hasBreadcrumb || !!doc.querySelector('nav[aria-label*="breadcrumb" i], .breadcrumb, .breadcrumbs')),
      ];
    }
    case 'category': return [
      e('intro', 'A short unique intro (100+ words)', f.wordCount >= 100, `${f.wordCount} words`),
      e('breadcrumb', 'Breadcrumbs', f.schema.hasBreadcrumb || !!doc.querySelector('nav[aria-label*="breadcrumb" i], .breadcrumb, .breadcrumbs')),
      e('item-links', 'Plain links to the items (not only script-loaded)', doc.querySelectorAll('main a[href], article a[href]').length >= 8 || doc.querySelectorAll('a[href]').length >= 30),
    ];
    case 'local-business': return [
      e('business-markup', 'LocalBusiness markup with an address', locals.some((l) => has(l.address))),
      e('phone', 'A phone number (tel: link or in markup)', telLink || locals.some((l) => has(l.telephone))),
      e('hours', 'Opening hours in the markup', locals.some((l) => has(l.openingHoursSpecification) || has(l.openingHours)) || null),
      e('map', 'A map or directions link', !!doc.querySelector('iframe[src*="google.com/maps"], a[href*="maps.google"], a[href*="goo.gl/maps"], a[href*="maps.app.goo.gl"]') || null),
    ];
    case 'home': {
      const brand = (f.social.og.siteName || (orgs[0]?.name as string) || '').trim();
      return [
        e('organization-markup', 'Organization (or LocalBusiness) markup with name and logo', orgs.some((o) => has(o.name) && (has(o.logo) || has(o.image)))),
        e('website-markup', 'WebSite markup with the site name (used for the site name in Google)', f.objects.some((o) => typesOf(o).includes('WebSite') && has(o.name))),
        e('brand-in-title', 'The brand name in the title', brand ? f.title.toLowerCase().includes(brand.toLowerCase()) : null, brand ? `brand "${brand}"` : 'no brand name found in og:site_name or markup'),
      ];
    }
    case 'service': return [
      e('description', 'A full description (300+ words)', f.wordCount >= 300, `${f.wordCount} words`),
      e('contact-path', 'A way to get in touch (phone, email, form or contact link)', telLink || mailLink || form || !!doc.querySelector('a[href*="contact" i], a[href*="kontakt" i]')),
    ];
    case 'event': return [
      e('trip-markup', 'Event, TouristTrip or Product markup', all(EVENT).length > 0 || products.length > 0),
      e('price', 'A price (in markup or on the page)', f.objects.some((o) => offers(o).some((x) => has(x.price) || has(x.lowPrice))) || /(€|\$|£|₾|eur|usd|gel)\s?\d|\d\s?(€|\$|£|₾|eur|usd|gel)/i.test(doc.body?.textContent || '')),
      e('details', 'Enough detail to decide (300+ words)', f.wordCount >= 300, `${f.wordCount} words`),
    ];
    case 'contact': return [
      e('contact-methods', 'Phone, email or a form', telLink || mailLink || form),
      e('address', 'A postal address (visible or in markup)', f.trust.hasAddress || orgs.some((o) => has(o.address))),
    ];
    case 'about': return [
      e('organization-markup', 'Organization markup', orgs.length > 0),
      e('people', 'Named people or a team', f.objects.some((o) => typesOf(o).includes('Person')) || f.trust.hasAuthor || null),
    ];
    default: return [];
  }
}

/** "Product markup" → "product markup", but "WebSite markup" stays as it is. */
const lcFirst = (s: string) => (/^[A-Z][a-z]+[A-Z]/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

/**
 * Unmet expectations as recommendations. They never cost points: what a page
 * "should" have depends on the type, and the type is a guess.
 */
export function pageTypeIssues(p: PageTypeData): AuditIssue[] {
  return p.expectations.filter((x) => x.met === false).map((x) => ({
    id: `page-type-${x.id}`,
    severity: /markup|price|phone|contact-methods/.test(x.id) ? 'medium' as const : 'low' as const,
    status: 'warning' as const,
    category: 'Page type',
    group: (/markup|price|availability|hours|breadcrumb/.test(x.id) ? 'structured' : /author|people|brand/.test(x.id) ? 'ai' : /phone|map|contact/.test(x.id) ? 'mobile' : 'content') as CategoryId,
    issue: `${p.label}: no ${lcFirst(x.label)}`,
    location: '<page>',
    fix: `Add ${lcFirst(x.label)}.`,
    details: `Detected as ${p.label.toLowerCase()} (${p.confidence} confidence: ${p.evidence.join(', ')}).${x.detail ? ` Found: ${x.detail}.` : ''} A recommendation for this kind of page; it does not change the score.`,
  }));
}

export function analyzePageType(doc: Document, sourceUrl: string, facts: Omit<PageFacts, 'objects'>): PageTypeData {
  const full: PageFacts = { ...facts, objects: jsonLdObjects(doc) };
  const detected = detectPageType(doc, sourceUrl, full);
  const profile = PROFILES[detected.type];
  // A guess does not re-weight the score; its expectations are still shown as recommendations.
  return { ...detected, weights: detected.confidence === 'low' ? {} : profile.weights, focus: profile.focus, expectations: pageTypeExpectations(detected.type, doc, full) };
}
