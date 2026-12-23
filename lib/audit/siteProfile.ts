// lib/audit/siteProfile.ts
//
// What kind of site this is (WordPress, shop, local business, publisher,
// multilingual, travel, ...), detected from evidence on the page, and what
// is usually worth checking on such a site. The checks of the audit are the
// same for every site; a profile only adds considerations, phrased as
// suggestions, never as rules or score changes. "General" applies when
// nothing more specific is detected.
import type { PageTypeData, SiteProfileData, SiteProfileId, TechStack, InternationalData } from './types';

type Json = Record<string, unknown>;
const typesOf = (o: Json): string[] => (Array.isArray(o['@type']) ? o['@type'] : [o['@type']]).map((t) => String(t).replace(/^https?:\/\/schema\.org\//, ''));

export const SITE_PROFILES: Record<SiteProfileId, { label: string; considerations: string[] }> = {
  general: {
    label: 'General website',
    considerations: [
      'Check that every page you want found answers 200, is indexable and is linked from other pages.',
      'Give each page a title and description that say what it offers, in the words your visitors use.',
      'Add Organization and WebSite markup so search engines can identify the site and its name.',
    ],
  },
  wordpress: {
    label: 'WordPress',
    considerations: [
      'Check that "Discourage search engines from indexing this site" (Settings → Reading) is off on the live site.',
      'Tag, author, date and attachment archives often create thin or duplicate pages: decide which to keep indexable.',
      'Keep plugins and themes updated; outdated versions are visible to anyone, as in the technology list of this report.',
      'If several SEO plugins are active, they may print duplicate titles, canonicals or markup.',
    ],
  },
  ecommerce: {
    label: 'Online shop',
    considerations: [
      'Give product pages Product markup with price, currency and availability, and keep it in sync with the page.',
      'Faceted navigation and sorting parameters can create many near-identical URLs: canonicalise or keep them out of the crawl.',
      'Decide what happens to sold-out and discontinued products (keep with a note, redirect to a close match, or 404/410).',
      'Unique product descriptions help more than manufacturer texts used by many shops.',
    ],
  },
  local: {
    label: 'Local business',
    considerations: [
      'Show the same name, address and phone number on the site as in business profiles and directories.',
      'Add LocalBusiness (or a more specific type) markup with address, phone, opening hours and geo coordinates.',
      'If you serve several locations, consider a page per location with its own details rather than one list.',
    ],
  },
  professional: {
    label: 'Professional services',
    considerations: [
      'Show who provides the service: names, qualifications, memberships and a legal notice where required.',
      'Explain services, process and typical costs in plain language; these are the questions people search for.',
      'Make contact easy on every service page: phone, email or a short form.',
    ],
  },
  publisher: {
    label: 'Publisher or blog',
    considerations: [
      'Show an author and a publication or update date on articles, and in Article markup.',
      'Link related articles to each other and to topic hubs, so older posts stay reachable.',
      'Merge or update thin and outdated posts rather than keeping many weak ones.',
    ],
  },
  multilingual: {
    label: 'Multilingual site',
    considerations: [
      'Every language version should list all versions in hreflang, including itself, and link back from each version.',
      'Use a language-specific URL (folder, subdomain or domain) for each version rather than switching by cookie or browser language.',
      'Translate titles, descriptions, headings and markup, not only the body text.',
    ],
  },
  travel: {
    label: 'Travel or tourism',
    considerations: [
      'Show dates, duration, price, what is included and the meeting point on offer pages; these are compared before booking.',
      'Consider TouristTrip, Event or Product markup for bookable offers and Review markup only for reviews shown on the page.',
      'Seasonal and sold-out offers: keep the page with a note or redirect to a close alternative instead of letting it 404.',
    ],
  },
};

export interface ProfileFacts {
  objects: Json[];
  techStack?: TechStack;
  international?: InternationalData;
  pageType?: PageTypeData;
  html: string;
}

/** The profiles that fit this site, with the evidence for each. General is the fallback. */
export function detectSiteProfiles(f: ProfileFacts): { id: SiteProfileId; reason: string }[] {
  const out: { id: SiteProfileId; reason: string }[] = [];
  const types = new Set(f.objects.flatMap(typesOf));
  const anyType = (re: RegExp) => [...types].find((t) => re.test(t));
  const cms = f.techStack?.cms ?? [];
  if (cms.some((c) => /wordpress/i.test(c)) || /\/wp-(content|includes)\//i.test(f.html)) out.push({ id: 'wordpress', reason: 'WordPress files or generator found' });
  const shop = anyType(/^(Product|ProductGroup|Offer|AggregateOffer|OnlineStore)$/) || (cms.find((c) => /shopify|woocommerce|magento|shopware|prestashop|bigcommerce/i.test(c)));
  if (shop) out.push({ id: 'ecommerce', reason: `${shop} found` });
  const travel = anyType(/^(TouristTrip|TouristAttraction|TouristDestination|TravelAgency|LodgingBusiness|Hotel|Hostel|Resort|BedAndBreakfast|Campground|Trip|BusTrip|Flight)$/);
  if (travel) out.push({ id: 'travel', reason: `${travel} markup found` });
  const pro = anyType(/^(LegalService|Attorney|Notary|AccountingService|FinancialService|InsuranceAgency|ProfessionalService|Physician|Dentist|MedicalClinic|RealEstateAgent|EmploymentAgency)$/);
  if (pro) out.push({ id: 'professional', reason: `${pro} markup found` });
  const local = anyType(/(LocalBusiness|Store|Restaurant|FoodEstablishment|AutoRepair|BeautySalon|HealthClub|HomeAndConstructionBusiness)$/);
  if (local && !pro) out.push({ id: 'local', reason: `${local} markup found` });
  const pub = anyType(/^(NewsArticle|BlogPosting|Article|Blog|NewsMediaOrganization|LiveBlogPosting)$/) || (f.pageType?.type === 'article' && f.pageType.confidence !== 'low' ? 'an article page' : '');
  if (pub) out.push({ id: 'publisher', reason: `${pub} found` });
  const langs = new Set((f.international?.hreflangs ?? []).map((h) => h.hreflang.toLowerCase().split('-')[0]).filter((l) => l !== 'x'));
  if (langs.size >= 2) out.push({ id: 'multilingual', reason: `hreflang for ${langs.size} languages` });
  if (!out.length) out.push({ id: 'general', reason: 'No more specific site type detected' });
  return out;
}

export function siteProfile(f: ProfileFacts, chosen?: SiteProfileId | null): SiteProfileData {
  const detected = detectSiteProfiles(f);
  const list = chosen && chosen !== 'general' && !detected.some((d) => d.id === chosen)
    ? [{ id: chosen, reason: 'Chosen for this audit' }, ...detected.filter((d) => d.id !== 'general')]
    : detected;
  return {
    chosen: chosen ?? null,
    profiles: list.map((d) => ({ id: d.id, label: SITE_PROFILES[d.id].label, reason: d.reason, considerations: SITE_PROFILES[d.id].considerations })),
  };
}

export const isSiteProfileId = (v: unknown): v is SiteProfileId => typeof v === 'string' && v in SITE_PROFILES;
