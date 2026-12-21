// lib/checks/schemaRules.ts
//
// Structured-data rules, kept apart from the checking code so they can be
// dated and updated in one place.
//
// "required" means what Google requires for the rich result to show; missing
// it is an error for that feature (the markup itself is still valid
// schema.org). "recommended" means Google recommends it; missing it is only a
// warning. Types with no Google feature have no required properties here.
//
// Rules as of December 2026. Sources: Google Search Central structured data
// documentation and its "simplifying the search results page" changes.

export const SCHEMA_RULES_DATE = '2026-12';

export type RichResultStatus = 'eligible' | 'retired' | 'restricted';

export interface TypeRule {
  /** Google rich result this type can produce. */
  feature?: string;
  status?: RichResultStatus;
  /** Why the feature is retired or restricted, with the date. */
  note?: string;
  required?: string[];
  /** At least one of these must be present (Google). */
  needsOneOf?: string[];
  recommended?: string[];
}

export const SCHEMA_TYPE_RULES: Record<string, TypeRule> = {
  Article: { feature: 'Article', status: 'eligible', recommended: ['headline', 'image', 'datePublished', 'dateModified', 'author'] },
  NewsArticle: { feature: 'Article', status: 'eligible', recommended: ['headline', 'image', 'datePublished', 'dateModified', 'author'] },
  BlogPosting: { feature: 'Article', status: 'eligible', recommended: ['headline', 'image', 'datePublished', 'dateModified', 'author'] },
  BreadcrumbList: { feature: 'Breadcrumb', status: 'eligible', required: ['itemListElement'] },
  Product: { feature: 'Product snippet', status: 'eligible', required: ['name'], needsOneOf: ['offers', 'review', 'aggregateRating'], recommended: ['image', 'description', 'brand', 'sku'] },
  Recipe: { feature: 'Recipe', status: 'eligible', required: ['name', 'image'], recommended: ['author', 'datePublished', 'recipeIngredient', 'recipeInstructions', 'totalTime'] },
  Event: { feature: 'Event', status: 'eligible', required: ['name', 'startDate', 'location'], recommended: ['endDate', 'description', 'image', 'offers', 'organizer', 'eventStatus'] },
  VideoObject: { feature: 'Video', status: 'eligible', required: ['name', 'thumbnailUrl', 'uploadDate'], recommended: ['description', 'duration', 'contentUrl', 'embedUrl'] },
  JobPosting: { feature: 'Job posting', status: 'eligible', required: ['title', 'description', 'datePosted', 'hiringOrganization'], needsOneOf: ['jobLocation', 'applicantLocationRequirements'], recommended: ['employmentType', 'baseSalary', 'validThrough'] },
  LocalBusiness: { feature: 'Local business', status: 'eligible', required: ['name', 'address'], recommended: ['telephone', 'url', 'openingHoursSpecification', 'image', 'geo', 'priceRange'] },
  Review: { feature: 'Review snippet', status: 'eligible', required: ['itemReviewed', 'author', 'reviewRating'], recommended: ['datePublished', 'reviewBody'] },
  SoftwareApplication: { feature: 'Software app', status: 'eligible', required: ['name'], needsOneOf: ['aggregateRating', 'review'], recommended: ['offers', 'operatingSystem', 'applicationCategory'] },
  Dataset: { feature: 'Dataset', status: 'eligible', required: ['name', 'description'] },
  QAPage: { feature: 'Q&A', status: 'eligible', required: ['mainEntity'] },
  DiscussionForumPosting: { feature: 'Discussion forum', status: 'eligible', required: ['author', 'datePublished'], needsOneOf: ['text', 'image', 'video'] },
  ProfilePage: { feature: 'Profile page', status: 'eligible', required: ['mainEntity'] },
  Organization: { feature: 'Organization (logo, knowledge panel)', status: 'eligible', recommended: ['name', 'url', 'logo', 'sameAs', 'address', 'telephone'] },
  Person: { recommended: ['name', 'url', 'jobTitle', 'sameAs'] },
  WebSite: { recommended: ['name', 'url'] },

  FAQPage: { feature: 'FAQ', status: 'retired', note: 'Google stopped showing FAQ rich results on 7 May 2026 (since August 2023 they had shown only for well-known government and health sites). The markup still helps machines read the Q&A; it no longer changes how the result looks.', required: ['mainEntity'] },
  HowTo: { feature: 'How-to', status: 'retired', note: 'Google retired How-to rich results in September 2023.' },
  ClaimReview: { feature: 'Fact check', status: 'retired', note: 'Google retired fact-check rich results in June 2025.' },
  SpecialAnnouncement: { feature: 'Special announcement', status: 'retired', note: 'Google retired special announcements in June 2025.' },
};

/** Types schema.org has deprecated, with what to use instead. */
export const DEPRECATED_SCHEMA_TYPES: Record<string, string> = {
  Attorney: 'LegalService (schema.org deprecated Attorney: LegalService is broader and less ambiguous)',
};

/** LocalBusiness subtypes that inherit its rules. Not exhaustive; the common ones. */
export const LOCAL_BUSINESS_SUBTYPES = new Set([
  'LegalService', 'Attorney', 'Notary', 'Dentist', 'Physician', 'MedicalClinic', 'Restaurant', 'CafeOrCoffeeShop', 'Bakery', 'BarOrPub',
  'Store', 'ClothingStore', 'ElectronicsStore', 'HomeAndConstructionBusiness', 'Plumber', 'Electrician', 'RoofingContractor',
  'AutomotiveBusiness', 'AutoRepair', 'HealthAndBeautyBusiness', 'BeautySalon', 'HairSalon', 'DaySpa', 'LodgingBusiness', 'Hotel',
  'RealEstateAgent', 'FinancialService', 'AccountingService', 'InsuranceAgency', 'TravelAgency', 'ProfessionalService',
  'EmploymentAgency', 'SportsActivityLocation', 'ExerciseGym', 'ChildCare', 'Library', 'EntertainmentBusiness',
]);

/** Entity types that describe the site owner: more than one unlinked copy is a conflict. */
export const OWNER_ENTITY_TYPES = new Set(['Organization', 'Corporation', 'LocalBusiness', 'NGO', 'EducationalOrganization', ...LOCAL_BUSINESS_SUBTYPES]);

export const DATE_PROPERTIES = ['datePublished', 'dateModified', 'dateCreated', 'uploadDate', 'startDate', 'endDate', 'datePosted', 'validThrough', 'validFrom', 'priceValidUntil'];
export const URL_PROPERTIES = ['url', 'sameAs', 'thumbnailUrl', 'contentUrl', 'embedUrl', 'logo', 'image'];
