// lib/crawl/trust.ts
//
// Site-wide trust signals (often discussed as E-E-A-T) and readiness for
// answer engines and AI search, from the crawl. Three things are kept apart:
//   1. established technical requirements (crawlable, indexable, not blocked,
//      snippets allowed, valid markup),
//   2. observable content and trust signals (authors, reviewers, dates,
//      sources, organisation identity, questions with direct answers),
//   3. experimental items (llms.txt, AI training crawlers, FAQ markup) that
//      are shown but never counted against the site.
// Nothing here is Google's E-E-A-T assessment or a score: Google does not
// publish one. Expectations depend on the kind of site (legal, health,
// travel, professional services, shops).
import type { CrawlRecord } from './engine';
import type { UrlRow } from './analyze';
import type { ParsedRobots } from '../checks/robots';
import { isAllowed } from '../checks/robots';
import { AI_CRAWLERS } from '../audit/analyzers/geo';
import { pageKind, type PageKind } from './content';
import type { Measurements } from './samples';

export type TrustProfile = 'general' | 'legal' | 'healthcare' | 'travel' | 'professional' | 'ecommerce';
export const TRUST_PROFILES: Record<TrustProfile, string> = { general: 'General website', legal: 'Law firm / legal information', healthcare: 'Health and medicine', travel: 'Travel and tourism', professional: 'Professional services', ecommerce: 'Online shop' };

export type CheckStatus = 'ok' | 'partial' | 'missing' | 'info' | 'untested';
export interface SignalRow { id: string; label: string; status: CheckStatus; observed: number | null; eligible: number | null; detail: string; examples: string[] }

export interface TrustReport {
  profile: TrustProfile;
  detected: { profile: TrustProfile; reason: string };
  pages: { label: string; url: string | null }[];
  organisation: { pages: number; names: { value: string; pages: number }[]; telephones: { value: string; pages: number }[]; addresses: { value: string; pages: number }[]; sameAs: number };
  signals: SignalRow[];
  recommendations: { text: string; status: CheckStatus; evidence: string }[];
  note: string;
}

export interface ReadinessReport {
  established: SignalRow[];
  content: SignalRow[];
  experimental: SignalRow[];
  note: string;
}

const path = (u: string) => { try { return decodeURIComponent(new URL(u).pathname).toLowerCase(); } catch { return u.toLowerCase(); } };
const hostOf = (u: string) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const statusOf = (a: number, b: number): CheckStatus => (!b ? 'info' : a === b ? 'ok' : a === 0 ? 'missing' : a / b >= 0.8 ? 'ok' : 'partial');

const SOCIAL = /(?:facebook|twitter|x|instagram|linkedin|youtube|tiktok|pinterest|vk|t|wa|whatsapp|telegram|xing)\.(?:com|me|ru)$|^(?:t\.me|wa\.me)$/;
const AUTHORITATIVE = /(?:^|\.)(?:gov|edu|mil)(?:\.[a-z]{2})?$|(?:^|\.)(?:ac|gov|gv|gob|gouv|admin)\.[a-z]{2}$|(?:^|\.)(?:doi\.org|pubmed\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov|nih\.gov|who\.int|europa\.eu|eur-lex\.europa\.eu|wikipedia\.org|gesetze-im-internet\.de|bundesgerichtshof\.de|dejure\.org|bverfg\.de|juris\.de|cochrane\.org|nature\.com|sciencedirect\.com|springer\.com|thelancet\.com|bmj\.com|nejm\.org|oecd\.org|un\.org|worldbank\.org|destatis\.de|statistik)/;

const PAGES: { label: string; re: RegExp }[] = [
  { label: 'About', re: /\/(?:about|about-us|ueber-uns|uber-uns|über-uns|unternehmen|wir|quienes-somos|sobre-nosotros|qui-sommes-nous|o-nas|о-нас|о-компании|chi-siamo)(?:[-/.]|$)/ },
  { label: 'Contact', re: /\/(?:contact|contacts|kontakt|contacto|contatti|nous-contacter|контакт|kontakty)(?:[-/.]|$)/ },
  { label: 'Imprint / legal notice', re: /\/(?:impressum|imprint|legal-notice|mentions-legales|aviso-legal|note-legali)(?:[-/.]|$)/ },
  { label: 'Privacy policy', re: /\/(?:privacy|privacy-policy|datenschutz|datenschutzerklaerung|politica-de-privacidad|confidentialite|политика-конфиденциальности)(?:[-/.]|$)/ },
  { label: 'Editorial policy / how we work', re: /\/(?:editorial|editorial-policy|editorial-guidelines|redaktion|redaktionelle-richtlinien|methodology|methodik|how-we-(?:test|review|work)|so-testen-wir|fact-check(?:ing)?|corrections)(?:[-/.]|$)/ },
  { label: 'Team / authors', re: /\/(?:team|our-team|unser-team|authors?|autoren|experts?|experten|people|staff|anwaelte|rechtsanwaelte|aerzte|doctors|guides)(?:[-/.]|$)/ },
  { label: 'Terms / shipping and returns', re: /\/(?:terms|agb|conditions|shipping|versand|returns?|widerruf|ruecksendung|delivery|lieferung)(?:[-/.]|$)/ },
];

function detectProfile(records: CrawlRecord[]): { profile: TrustProfile; reason: string } {
  const types = new Map<string, number>();
  for (const r of records) for (const t of r.structured?.types ?? []) types.set(t, (types.get(t) ?? 0) + 1);
  const has = (re: RegExp) => [...types].filter(([t]) => re.test(t)).reduce((s, [, n]) => s + n, 0);
  if (has(/^(?:LegalService|Attorney|Notary)$/)) return { profile: 'legal', reason: 'legal service markup' };
  if (has(/^(?:MedicalOrganization|Physician|Hospital|Dentist|MedicalClinic|Pharmacy|MedicalWebPage|MedicalCondition|Drug)$/)) return { profile: 'healthcare', reason: 'medical markup' };
  if (has(/^(?:TravelAgency|TouristTrip|TouristAttraction|LodgingBusiness|Hotel|Trip|TouristDestination)$/)) return { profile: 'travel', reason: 'travel markup' };
  if (has(/^(?:Product|ProductGroup|Offer|AggregateOffer)$/) >= 3) return { profile: 'ecommerce', reason: 'product markup on several pages' };
  if (has(/^(?:ProfessionalService|AccountingService|FinancialService|InsuranceAgency|RealEstateAgent|EmploymentAgency)$/)) return { profile: 'professional', reason: 'professional service markup' };
  const text = records.slice(0, 200).map((r) => `${r.title ?? ''} ${path(r.key)}`).join(' ').toLowerCase();
  if (/rechtsanwalt|kanzlei|lawyer|attorney|law firm|abogado|avocat|адвокат/.test(text)) return { profile: 'legal', reason: 'legal wording in titles and URLs' };
  if (/arzt|praxis|clinic|klinik|doctor|medical|health|gesundheit|врач|клиника/.test(text)) return { profile: 'healthcare', reason: 'medical wording in titles and URLs' };
  if (/tour|travel|reise|trip|hotel|excursion|urlaub|туры|путешеств/.test(text)) return { profile: 'travel', reason: 'travel wording in titles and URLs' };
  if (/shop|warenkorb|cart|product|produkt|kaufen|buy/.test(text)) return { profile: 'ecommerce', reason: 'shop wording in titles and URLs' };
  return { profile: 'general', reason: 'nothing more specific found' };
}

export interface TrustInput { records: CrawlRecord[]; rows: UrlRow[]; startUrl: string; profile?: TrustProfile | null; robotsByHost?: Map<string, ParsedRobots | null>; measurements?: Measurements | null; rendered?: boolean }

export function analyseTrust({ records, rows, startUrl, profile }: TrustInput): TrustReport {
  const rowOf = new Map(rows.map((r) => [r.url, r]));
  const html = records.filter((r) => r.isHtml && r.status >= 200 && r.status < 300 && !r.error && !r.redirects.length);
  const idx = html.filter((r) => rowOf.get(r.key)?.indexable);
  const detected = detectProfile(html);
  const p = profile ?? detected.profile;
  const site = hostOf(startUrl);

  const pages = PAGES.map((x) => ({ label: x.label, url: html.find((r) => x.re.test(path(r.key)))?.key ?? null }));

  // Organisation identity across pages: names, telephones and addresses in JSON-LD.
  const tally = (vals: (string | null | undefined)[]) => { const m = new Map<string, number>(); for (const v of vals) if (v) { const k = v.trim(); m.set(k, (m.get(k) ?? 0) + 1); } return [...m].map(([value, pages]) => ({ value, pages })).sort((a, b) => b.pages - a.pages); };
  const orgs = html.map((r) => r.signals?.organisation).filter((o): o is NonNullable<typeof o> => !!o);
  const normPhone = (t: string | null) => (t ? t.replace(/[^\d+]/g, '').replace(/^00/, '+') : null);
  const organisation = { pages: orgs.length, names: tally(orgs.map((o) => o.name)), telephones: tally(orgs.map((o) => normPhone(o.telephone))), addresses: tally(orgs.map((o) => o.address)), sameAs: Math.max(0, ...orgs.map((o) => o.sameAs)) };

  const articles = idx.filter((r) => pageKind(r) === 'article');
  const content = idx.filter((r) => !['utility', 'contact', 'home'].includes(pageKind(r) as PageKind));
  const citations = (r: CrawlRecord) => r.links.filter((l) => l.position === 'content' && hostOf(l.url) && hostOf(l.url) !== site && !hostOf(l.url).endsWith('.' + site) && !SOCIAL.test(hostOf(l.url)));
  const examples = (rs: CrawlRecord[]) => rs.slice(0, 10).map((r) => r.key);
  const row = (id: string, label: string, set: CrawlRecord[], test: (r: CrawlRecord) => boolean, detail: (a: number, b: number) => string): SignalRow => {
    const ok = set.filter(test);
    return { id, label, status: statusOf(ok.length, set.length), observed: ok.length, eligible: set.length, detail: set.length ? detail(ok.length, set.length) : 'No pages of this kind were crawled.', examples: examples(set.filter((r) => !test(r))) };
  };
  const signals: SignalRow[] = [
    { id: 'trust-pages', label: 'About, contact and legal pages', status: pages.slice(0, 3).every((x) => x.url) ? 'ok' : pages.slice(0, 2).some((x) => x.url) ? 'partial' : 'missing', observed: pages.filter((x) => x.url).length, eligible: pages.length, detail: pages.map((x) => `${x.label}: ${x.url ? 'found' : 'not found in the crawl'}`).join(' · '), examples: [] },
    { id: 'organisation', label: 'Organisation identity in structured data', status: !orgs.length ? 'missing' : organisation.names.length > 1 || organisation.telephones.length > 1 || organisation.addresses.length > 1 ? 'partial' : 'ok', observed: orgs.length, eligible: html.length, detail: !orgs.length ? 'No Organization or LocalBusiness markup found.' : `${orgs.length} pages; ${organisation.names.length} name${organisation.names.length === 1 ? '' : 's'}, ${organisation.telephones.length} telephone number${organisation.telephones.length === 1 ? '' : 's'}, ${organisation.addresses.length} address${organisation.addresses.length === 1 ? '' : 'es'}${organisation.sameAs ? `, up to ${organisation.sameAs} sameAs profiles` : ', no sameAs profiles'}. Differences between pages are listed below.`, examples: [] },
    row('authors', 'Named author on articles', articles, (r) => !!r.signals?.author, (a, b) => `${a} of ${b} articles name an author.`),
    row('author-pages', 'Author linked to a profile page', articles, (r) => !!r.signals?.authorUrl, (a, b) => `${a} of ${b} articles link the author to a profile (rel=author or the author's URL in markup).`),
    row('dates', 'Publication or update date on articles', articles, (r) => !!(r.signals?.published || r.signals?.modified), (a, b) => `${a} of ${b} articles show a date in markup, meta tags or a <time> element.`),
    row('reviewer', 'Reviewer named ("reviewed by")', p === 'healthcare' || p === 'legal' ? content : articles, (r) => !!r.signals?.reviewer, (a, b) => `${a} of ${b} pages name a reviewer.`),
    row('credentials', 'Professional credentials mentioned', content, (r) => (r.signals?.credentials.length ?? 0) > 0, (a, b) => `${a} of ${b} content pages mention a credential (title, licence, certification).`),
    row('sources', 'Sources cited in the text', p === 'ecommerce' ? articles : content, (r) => citations(r).length > 0, (a, b) => `${a} of ${b} pages link to other sites from the main text; ${(p === 'ecommerce' ? articles : content).filter((r) => citations(r).some((l) => AUTHORITATIVE.test(hostOf(l.url)))).length} link to official, academic or reference sources.`),
    row('experience', 'First-hand experience wording', p === 'travel' || p === 'ecommerce' ? content : articles, (r) => (r.signals?.experience.length ?? 0) > 0, (a, b) => `${a} of ${b} pages use first-hand wording ("we visited", "I tested"). A weak hint: original photos, data and details matter more.`),
  ];
  // Kind-specific expectations: everything else applies to all sites.
  if (p === 'general' || p === 'ecommerce' || p === 'travel') signals.find((s) => s.id === 'reviewer')!.status = signals.find((s) => s.id === 'reviewer')!.status === 'missing' ? 'info' : signals.find((s) => s.id === 'reviewer')!.status;

  const s = (id: string) => signals.find((x) => x.id === id)!;
  const ev = (id: string) => `${s(id).observed ?? 0} of ${s(id).eligible ?? 0}`;
  const page = (label: string) => pages.find((x) => x.label === label)!;
  const recs: Record<TrustProfile, { text: string; status: CheckStatus; evidence: string }[]> = {
    general: [
      { text: 'Make it easy to see who runs the site: an About page, a contact page with address or telephone, and Organization markup with the same name and details on every page.', status: s('trust-pages').status === 'ok' && s('organisation').status === 'ok' ? 'ok' : 'partial', evidence: `${s('trust-pages').detail}` },
      { text: 'Name the author of articles and link to a page about them.', status: s('authors').status, evidence: `Authors on ${ev('authors')} articles.` },
    ],
    legal: [
      { text: 'Lawyer profiles with admission, bar or chamber membership and specialist titles (e.g. Fachanwalt), linked from every article they wrote.', status: s('author-pages').status === 'ok' && s('credentials').status !== 'missing' ? 'ok' : 'partial', evidence: `Author profile links on ${ev('author-pages')} articles; credentials on ${ev('credentials')} pages.` },
      { text: 'State the legal status date of articles ("Stand", last reviewed) and keep it current when laws or case law change.', status: s('dates').status, evidence: `Dates on ${ev('dates')} articles.` },
      { text: 'Cite statutes and court decisions with links to official sources.', status: s('sources').status, evidence: s('sources').detail },
      { text: 'Imprint with the professional regulations and chamber required for lawyers in your country, and LegalService or Attorney markup with address.', status: page('Imprint / legal notice').url && s('organisation').status !== 'missing' ? 'ok' : 'partial', evidence: `Imprint: ${page('Imprint / legal notice').url ? 'found' : 'not found'}; organisation markup on ${s('organisation').observed} pages.` },
    ],
    healthcare: [
      { text: 'Health content written or reviewed by named, qualified professionals, with their qualifications on a profile page.', status: s('reviewer').status === 'ok' || s('credentials').status === 'ok' ? 'ok' : 'partial', evidence: `Reviewer on ${ev('reviewer')} pages; credentials on ${ev('credentials')}.` },
      { text: 'Show when content was last medically reviewed, and review it on a schedule.', status: s('dates').status, evidence: `Dates on ${ev('dates')} articles.` },
      { text: 'Reference current guidelines and studies (official health bodies, peer-reviewed journals).', status: s('sources').status, evidence: s('sources').detail },
      { text: 'Publish an editorial or medical review policy and a clear disclaimer that content does not replace a consultation.', status: page('Editorial policy / how we work').url ? 'ok' : 'missing', evidence: `Editorial policy page: ${page('Editorial policy / how we work').url ? 'found' : 'not found in the crawl'}.` },
    ],
    travel: [
      { text: 'Show first-hand experience: your own photos, dates of visits, practical details only a visitor knows, and who guided or wrote it.', status: s('experience').status === 'missing' ? 'partial' : s('experience').status, evidence: s('experience').detail },
      { text: 'Licences, memberships (tourism associations), guide profiles, and a contact address in the country of operation.', status: s('trust-pages').status, evidence: s('trust-pages').detail },
      { text: 'Clear booking terms, cancellation and prices with the date they apply to.', status: page('Terms / shipping and returns').url ? 'ok' : 'missing', evidence: `Terms page: ${page('Terms / shipping and returns').url ? 'found' : 'not found in the crawl'}.` },
      { text: 'TravelAgency / TouristTrip markup with the same business details as the contact page.', status: s('organisation').status, evidence: s('organisation').detail },
    ],
    professional: [
      { text: 'Team pages with qualifications, certifications and memberships; authors linked from articles and case studies.', status: page('Team / authors').url ? (s('credentials').status === 'missing' ? 'partial' : 'ok') : 'missing', evidence: `Team page: ${page('Team / authors').url ? 'found' : 'not found'}; credentials on ${ev('credentials')} pages.` },
      { text: 'Case studies or references with concrete results, and the same business name, address and telephone everywhere.', status: s('organisation').status, evidence: s('organisation').detail },
      { text: 'Cite sources for figures and regulations you refer to.', status: s('sources').status, evidence: s('sources').detail },
    ],
    ecommerce: [
      { text: 'Merchant identity: imprint, contact, returns and shipping pages linked from every page.', status: page('Terms / shipping and returns').url && page('Contact').url ? 'ok' : 'partial', evidence: pages.map((x) => `${x.label}: ${x.url ? 'found' : '—'}`).join(' · ') },
      { text: 'Product pages with original descriptions, specifications, real photos and reviews from buyers.', status: 'info', evidence: 'See thin content by page kind and near duplicates in the content report.' },
      { text: 'Product markup with offers, availability and the return policy; Organization markup with the shop name.', status: s('organisation').status, evidence: s('organisation').detail },
      { text: 'Buying guides written by named people with product experience.', status: s('authors').status, evidence: `Authors on ${ev('authors')} articles.` },
    ],
  };

  return {
    profile: p, detected, pages, organisation, signals,
    recommendations: [...(p === 'general' ? [] : recs.general), ...recs[p]],
    note: 'Observed signals only. These are not Google’s E-E-A-T assessment (Google does not publish one) and no score is calculated; quality raters and ranking systems look at far more than markup and wording.',
  };
}

/* ------------------------------------------------------------ AI search readiness */

const SEARCH_AGENTS = ['Googlebot', 'bingbot', 'OAI-SearchBot', 'Claude-SearchBot', 'PerplexityBot'];

export function analyseReadiness({ records, rows, startUrl, robotsByHost, measurements, rendered }: TrustInput): ReadinessReport {
  const rowOf = new Map(rows.map((r) => [r.url, r]));
  const html = records.filter((r) => r.isHtml && r.status >= 200 && r.status < 300 && !r.error && !r.redirects.length);
  const idx = html.filter((r) => rowOf.get(r.key)?.indexable);
  const host = (() => { try { return new URL(startUrl).host; } catch { return ''; } })();
  const robots = robotsByHost?.get(host);
  const sample = idx.slice(0, 300).map((r) => { try { const u = new URL(r.key); return u.pathname + u.search; } catch { return '/'; } });
  const blockedFor = (agent: string) => (robots ? sample.filter((p) => !isAllowed(robots, p, agent)).length : null);
  const access = measurements?.aiAccess?.at(-1) ?? null;
  const renders = measurements?.render ?? [];

  const established: SignalRow[] = [];
  // 1. Main content in the HTML the server sends.
  if (!rendered) {
    const withText = idx.filter((r) => r.wordCount >= 50);
    established.push({ id: 'html-content', label: 'Main content without JavaScript', status: statusOf(withText.length, idx.length), observed: withText.length, eligible: idx.length, detail: `${withText.length} of ${idx.length} indexable pages have at least 50 words of main content in the HTML as sent (most AI crawlers do not run JavaScript).`, examples: idx.filter((r) => r.wordCount < 50).slice(0, 10).map((r) => r.key) });
  } else {
    const high = renders.filter((r) => r.rawVsRendered.some((d) => d.impact === 'high'));
    established.push({ id: 'html-content', label: 'Main content without JavaScript', status: renders.length ? (high.length ? 'partial' : 'ok') : 'untested', observed: renders.length ? renders.length - high.length : null, eligible: renders.length || null, detail: renders.length ? `${high.length} of ${renders.length} sampled pages change important content when JavaScript runs.` : 'This crawl rendered JavaScript; run the sampled rendering checks to compare with the HTML as sent.', examples: high.map((r) => r.url).slice(0, 10) });
  }
  // 2. Indexable and canonical.
  const canon = idx.filter((r) => !r.canonical || r.canonical === r.key || rowOf.get(r.key)?.canonical === r.key);
  established.push({ id: 'canonical', label: 'Indexable pages that are their own canonical', status: statusOf(canon.length, idx.length), observed: canon.length, eligible: idx.length, detail: `${idx.length} of ${html.length} HTML pages are indexable; ${canon.length} of them name themselves (or nothing) as canonical.`, examples: [] });
  // 3. robots.txt for search and answer crawlers.
  if (!robots) established.push({ id: 'robots-search', label: 'Search and answer crawlers allowed in robots.txt', status: robotsByHost?.has(host) ? 'ok' : 'untested', observed: null, eligible: null, detail: robotsByHost?.has(host) ? 'The site has no robots.txt: nothing is blocked.' : 'robots.txt was not read in this crawl.', examples: [] });
  else {
    const blocked = SEARCH_AGENTS.map((a) => ({ a, n: blockedFor(a)! })).filter((x) => x.n > 0);
    established.push({ id: 'robots-search', label: 'Search and answer crawlers allowed in robots.txt', status: blocked.length ? 'partial' : 'ok', observed: SEARCH_AGENTS.length - blocked.length, eligible: SEARCH_AGENTS.length, detail: blocked.length ? `Blocked on indexable pages: ${blocked.map((x) => `${x.a} (${x.n} of ${sample.length})`).join(', ')}.` : `${SEARCH_AGENTS.join(', ')} may fetch the ${sample.length} indexable pages checked.`, examples: [] });
  }
  // 4. Snippet controls.
  const nosnippet = idx.filter((r) => [...(r.directives?.metaRobots ?? []), ...(r.directives?.headerRobots ?? [])].some((v) => /\bnosnippet\b|max-snippet\s*:\s*0\b/i.test(v)));
  established.push({ id: 'snippets', label: 'Snippets allowed', status: nosnippet.length ? 'partial' : 'ok', observed: idx.length - nosnippet.length, eligible: idx.length, detail: nosnippet.length ? `${nosnippet.length} indexable pages use nosnippet or max-snippet:0, which also keeps them out of Google's AI Overviews and AI Mode.` : 'No indexable page restricts snippets.', examples: nosnippet.slice(0, 10).map((r) => r.key) });
  // 5. Valid structured data.
  const withLd = idx.filter((r) => (r.structured?.blocks ?? 0) > 0);
  const validLd = withLd.filter((r) => !r.structured!.invalid && !r.structured!.parseErrors);
  established.push({ id: 'markup', label: 'Valid structured data', status: !withLd.length ? 'missing' : statusOf(validLd.length, withLd.length), observed: validLd.length, eligible: idx.length, detail: `${withLd.length} of ${idx.length} indexable pages have JSON-LD; ${validLd.length} without errors.`, examples: withLd.filter((r) => r.structured!.invalid || r.structured!.parseErrors).slice(0, 10).map((r) => r.key) });
  // 6. Answers to crawler user agents.
  if (!access) established.push({ id: 'agents', label: 'Same answer for search and AI crawler user agents', status: 'untested', observed: null, eligible: null, detail: 'Run the user-agent check to compare the answers.', examples: [] });
  else {
    const off = access.agents.filter((a) => a.purpose !== 'training' && a.purpose !== 'browser' && a.verdict !== 'same');
    established.push({ id: 'agents', label: 'Same answer for search and AI crawler user agents', status: off.length ? 'partial' : 'ok', observed: access.agents.filter((a) => a.purpose !== 'training' && a.purpose !== 'browser').length - off.length, eligible: access.agents.filter((a) => a.purpose !== 'training' && a.purpose !== 'browser').length, detail: off.length ? `Different answers: ${off.map((a) => `${a.agent} (${a.verdict}, HTTP ${a.status || '—'})`).join(', ')}. The check sends the user-agent string only; the real crawlers come from their own IP addresses.` : `Search and answer user agents got the same page as a browser (${access.url}, ${access.checkedAt.slice(0, 10)}).`, examples: [] });
  }

  const content: SignalRow[] = [];
  const qPages = idx.filter((r) => (r.signals?.questions.length ?? 0) > 0);
  const qs = qPages.flatMap((r) => r.signals!.questions);
  const direct = qs.filter((q) => q.answerWords >= 15 && q.answerWords <= 120);
  content.push({ id: 'questions', label: 'Questions answered directly', status: !qs.length ? 'info' : statusOf(direct.length, qs.length), observed: direct.length, eligible: qs.length, detail: qs.length ? `${qs.length} question headings on ${qPages.length} pages; ${direct.length} are followed by a short, self-contained answer (15 to 120 words).` : 'No question headings found. Not required: answer-style sections help where visitors ask questions.', examples: qPages.filter((r) => r.signals!.questions.some((q) => q.answerWords < 15 || q.answerWords > 120)).slice(0, 10).map((r) => r.key) });
  const long = idx.filter((r) => r.wordCount >= 400);
  const structuredHeads = long.filter((r) => (r.signals?.headings.length ?? r.h2Count) >= 2);
  content.push({ id: 'headings', label: 'Long pages organised with subheadings', status: statusOf(structuredHeads.length, long.length), observed: structuredHeads.length, eligible: long.length, detail: `${structuredHeads.length} of ${long.length} pages over 400 words have at least two subheadings.`, examples: long.filter((r) => !structuredHeads.includes(r)).slice(0, 10).map((r) => r.key) });
  const site = hostOf(startUrl);
  const articles = idx.filter((r) => pageKind(r) === 'article');
  const cite = articles.filter((r) => r.links.some((l) => l.position === 'content' && hostOf(l.url) && hostOf(l.url) !== site && !SOCIAL.test(hostOf(l.url))));
  content.push({ id: 'citations', label: 'Citable sources in articles', status: articles.length ? statusOf(cite.length, articles.length) : 'info', observed: cite.length, eligible: articles.length, detail: articles.length ? `${cite.length} of ${articles.length} articles link to sources from the text.` : 'No articles were found.', examples: articles.filter((r) => !cite.includes(r)).slice(0, 10).map((r) => r.key) });
  const names = new Set(html.map((r) => r.signals?.organisation?.name?.trim()).filter(Boolean));
  content.push({ id: 'entity', label: 'One consistent name for the organisation', status: names.size === 0 ? 'missing' : names.size === 1 ? 'ok' : 'partial', observed: names.size, eligible: null, detail: names.size === 0 ? 'No organisation name in structured data.' : `Names in structured data: ${[...names].slice(0, 5).join(' · ')}.`, examples: [] });
  const dated = articles.filter((r) => r.signals?.published || r.signals?.modified);
  content.push({ id: 'dates', label: 'Dated content', status: articles.length ? statusOf(dated.length, articles.length) : 'info', observed: dated.length, eligible: articles.length, detail: `${dated.length} of ${articles.length} articles carry a date answer engines can read.`, examples: articles.filter((r) => !dated.includes(r)).slice(0, 10).map((r) => r.key) });

  const experimental: SignalRow[] = [];
  experimental.push(access ? { id: 'llms', label: 'llms.txt', status: 'info', observed: null, eligible: null, detail: access.llms.state === 'found' ? `Found with ${access.llms.links} links${access.llms.errors.length ? `; format problems: ${access.llms.errors.slice(0, 3).join('; ')}` : ''}${access.llms.fullTxt ? '; llms-full.txt too' : ''}.` : access.llms.softMissing ? 'Not found (the server answers with an HTML page).' : access.llms.state === 'missing' ? 'Not found.' : 'Could not be checked.', examples: [] }
    : { id: 'llms', label: 'llms.txt', status: 'untested', observed: null, eligible: null, detail: 'Run the user-agent check, which also reads /llms.txt.', examples: [] });
  const training = AI_CRAWLERS.filter((c) => c.purpose === 'training');
  experimental.push({ id: 'training', label: 'AI training crawlers', status: 'info', observed: null, eligible: null, detail: robots ? `Blocked from the start page: ${training.filter((c) => !isAllowed(robots, '/', c.agent)).map((c) => c.agent).join(', ') || 'none'}. Allowed: ${training.filter((c) => isAllowed(robots, '/', c.agent)).map((c) => c.agent).join(', ') || 'none'}. A business decision; it does not affect search results.` : 'robots.txt was not read.', examples: [] });
  const faq = idx.filter((r) => r.structured?.types.includes('FAQPage'));
  experimental.push({ id: 'faq', label: 'FAQ markup', status: 'info', observed: faq.length, eligible: idx.length, detail: `${faq.length} pages use FAQPage markup. Google shows FAQ rich results only for well-known government and health sites; whether answer engines use the markup is not documented.`, examples: [] });

  return { established, content, experimental, note: 'Established: documented requirements for being crawled, indexed and quoted. Content: observable signals that help answer engines quote a page. Experimental: proposals without documented effect; never counted against the site. No ranking requirement for AI search has been published.' };
}
