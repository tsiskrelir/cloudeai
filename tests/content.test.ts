// Phase 6: per-page signals, site-wide content and linking diagnostics, trust
// signals and AI-search readiness.
import { describe, it, expect } from 'vitest';
import { extractPage } from '../lib/crawl/extract';
import { isQuestion } from '../lib/crawl/signals';
import { analyseContent, pageKind, pageIntent, tokens } from '../lib/crawl/content';
import { analyseTrust, analyseReadiness } from '../lib/crawl/trust';
import { verdictOf } from '../lib/crawl/aiAccess';
import { parseRobotsTxt } from '../lib/checks/robots';
import type { CrawlRecord } from '../lib/crawl/engine';
import type { UrlRow } from '../lib/crawl/analyze';
import type { PageSignals } from '../lib/crawl/types';

const H = 'https://site.example';
const key = (u: string) => { try { const x = new URL(u); x.hash = ''; return x.href; } catch { return null; } };
const sig = (s: Partial<PageSignals> = {}): PageSignals => ({ textWords: 400, headings: [], questions: [], published: null, modified: null, dateSource: null, author: null, authorUrl: null, authorSource: null, reviewer: null, credentials: [], experience: [], organisation: null, ids: [], fragments: [], ...s });
function rec(path: string, extra: Partial<CrawlRecord> = {}): CrawlRecord {
  const k = H + path;
  return { key: k, url: k, finalUrl: k, status: 200, contentType: 'text/html', bytes: 1000, ms: 100, isHtml: true, redirects: [], noindex: false, nofollowPage: false, canonical: null, title: 'T', metaDescription: 'd', h1: ['H'], h2Count: 0, lang: 'en', hreflangCount: 0, wordCount: 300, contentHash: null, minhash: [], blocks: [], passages: [], links: [], resources: [], foundDepth: 1, foundFrom: null, inSitemap: false, signals: sig(), ...extra } as unknown as CrawlRecord;
}
const row = (path: string, extra: Partial<UrlRow> = {}): UrlRow => ({ url: H + path, status: 200, indexable: true, linkScore: 10, uniqueInlinks: 3, inlinks: 3, contentInlinks: 1, outlinks: 5, depth: 1, anchors: [], inSitemap: true, canonical: null, ...extra } as UrlRow);
const link = (to: string, position: 'content' | 'nav' = 'content', anchor = 'x') => ({ url: H + to, anchor, rel: '', follow: true, position });
const text = (s: string) => [{ t: s }];

describe('page signals', () => {
  const html = `<html lang="en"><head><meta name="author" content="Meta Name"><meta property="article:modified_time" content="2026-03-04T10:00:00Z">
    <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"BlogPosting","headline":"x","datePublished":"2025-01-02","author":{"@type":"Person","name":"Dr. Nino Beridze","url":"https://site.example/team/nino"},"reviewedBy":{"@type":"Person","name":"Giorgi K."}},
    {"@type":"TravelAgency","name":"Georgia Tours","telephone":"+995 555 12 34","address":{"@type":"PostalAddress","streetAddress":"Rustaveli 1","addressLocality":"Tbilisi"},"sameAs":["https://facebook.com/gt","https://instagram.com/gt"]}]}</script></head>
    <body><nav><a href="/">Home</a><a href="/a">A</a><a href="/b">B</a></nav><main><h1>Wine tours</h1>
    <h2 id="what">What is qvevri wine?</h2><p>Qvevri wine is fermented and aged in large clay vessels buried in the ground, a method practised in Georgia for about eight thousand years.</p>
    <h2>Our route</h2><p>We visited twelve family wineries in Kakheti in May and tested every tasting ourselves.</p>
    <a href="/guide#planning">Planning</a><a href="#what">Up</a><a href="/x#/route">SPA</a></main><footer>Contact us any time, lots of footer text here</footer></body></html>`;
  const p = extractPage({ url: `${H}/blog/wine`, finalUrl: `${H}/blog/wine`, status: 200, html, headers: {} });
  it('reads dates, author, reviewer, credentials, experience and organisation', () => {
    expect(p.signals).toMatchObject({ published: '2025-01-02', modified: '2026-03-04', author: 'Dr. Nino Beridze', authorUrl: 'https://site.example/team/nino', authorSource: 'JSON-LD', reviewer: 'Giorgi K.' });
    expect(p.signals!.experience).toEqual(expect.arrayContaining(['we visited']));
    expect(p.signals!.organisation).toMatchObject({ type: 'TravelAgency', name: 'Georgia Tours', telephone: '+995 555 12 34', address: 'Rustaveli 1, Tbilisi', sameAs: 2 });
  });
  it('finds question headings with their answer length, ids and fragment links', () => {
    expect(p.signals!.questions).toEqual([{ q: 'What is qvevri wine?', answerWords: 24 }]);
    expect(p.signals!.headings.map((h) => h.t)).toEqual(['What is qvevri wine?', 'Our route']);
    expect(p.signals!.ids).toContain('what');
    expect(p.signals!.fragments).toEqual([{ url: `${H}/guide`, frag: 'planning' }, { url: `${H}/blog/wine`, frag: 'what' }]);
    expect(p.signals!.textWords).toBeGreaterThan(p.wordCount);
  });
  it('recognises questions in several languages', () => {
    expect(isQuestion('Wie lange dauert die Tour')).toBe(true);
    expect(isQuestion('როდის არის საუკეთესო დრო?')).toBe(true);
    expect(isQuestion('Our prices')).toBe(false);
  });
});

describe('content diagnostics', () => {
  it('classifies page kinds and intent hypotheses', () => {
    expect(pageKind(rec('/'))).toBe('home');
    expect(pageKind(rec('/de/'))).toBe('home');
    expect(pageKind(rec('/impressum'))).toBe('utility');
    expect(pageKind(rec('/blog/post'))).toBe('article');
    expect(pageKind(rec('/x', { structured: { types: ['Product'] } } as Partial<CrawlRecord>))).toBe('product');
    expect(pageKind(rec('/kontakt'))).toBe('contact');
    expect(pageIntent(rec('/tours/best', { title: 'Best wine tours compared' }), 'service').intent).toBe('commercial');
    expect(pageIntent(rec('/tours/book', { title: 'Book a wine tour' }), 'service').intent).toBe('transactional');
    expect(pageIntent(rec('/blog/a', { title: 'How qvevri wine is made' }), 'article').intent).toBe('informational');
    expect(tokens('The Wine-Tours of Georgia, 2026!')).toEqual(['wine', 'tours', 'georgia']);
  });

  const wine = (p: string, extra: Partial<CrawlRecord> = {}) => rec(p, { title: `Kakheti wine tour ${p}`, h1: ['Kakheti wine tasting tour'], passages: text('qvevri wine tasting kakheti winery saperavi rkatsiteli vineyard harvest'), ...extra });
  const hike = (p: string, extra: Partial<CrawlRecord> = {}) => rec(p, { title: `Kazbegi hiking ${p}`, h1: ['Kazbegi mountain hiking'], passages: text('kazbegi gergeti glacier trail mountain hiking trek altitude'), ...extra });
  const records = [
    rec('/', { title: 'Georgia Tours', passages: text('welcome') }),
    wine('/tours/wine-1', { links: [link('/tours/wine-2'), link('/tours/wine-3')] }),
    wine('/tours/wine-2', { links: [link('/tours/wine-1')] }),
    wine('/tours/wine-3'),
    wine('/de/touren/wein', { lang: 'de', hreflangs: [{ lang: 'en', href: `${H}/tours/wine-1`, source: 'html' }] }),
    hike('/tours/hike-1', { links: [link('/tours/hike-2#gear'), link('/tours/hike-3#prices')], signals: sig({ fragments: [{ url: `${H}/tours/hike-2`, frag: 'gear' }, { url: `${H}/tours/hike-3`, frag: 'prices' }, { url: `${H}/elsewhere`, frag: 'x' }] }) }),
    hike('/tours/hike-2', { signals: sig({ ids: ['gear'] }) }),
    hike('/tours/hike-3', { signals: sig({ ids: ['top'] }) }),
    rec('/blog/old', { title: 'Best tours 2022', wordCount: 120, signals: sig({ published: '2021-01-01', textWords: 900 }) }),
  ];
  const rows = [
    row('/', { depth: 0, linkScore: 100 }), row('/tours/wine-1', { linkScore: 60 }), row('/tours/wine-2', { linkScore: 30 }), row('/tours/wine-3', { linkScore: 20, contentInlinks: 0 }),
    row('/de/touren/wein'), row('/tours/hike-1', { linkScore: 50 }), row('/tours/hike-2'), row('/tours/hike-3', { depth: 5 }), row('/blog/old', { contentInlinks: 0, uniqueInlinks: 2 }),
  ];
  const { content, linking } = analyseContent({ records, rows, key, now: new Date('2026-12-20') });

  it('clusters topics per language and never pairs translations', () => {
    const wineCluster = content.clusters.find((c) => c.pages.includes(`${H}/tours/wine-1`))!;
    expect(wineCluster.pages.sort()).toEqual([`${H}/tours/wine-1`, `${H}/tours/wine-2`, `${H}/tours/wine-3`]);
    expect(wineCluster.hub).toBe(`${H}/tours/wine-1`);
    expect(wineCluster.notLinkingToHub).toEqual([`${H}/tours/wine-3`]);
    expect(content.clusters.every((c) => !c.pages.includes(`${H}/de/touren/wein`) || c.lang === 'de')).toBe(true);
    expect(linking.opportunities.some((o) => o.to.includes('/de/') || o.from.includes('/de/'))).toBe(false);
  });

  it('suggests links to related pages with few contextual links, with evidence', () => {
    const o = linking.opportunities.find((x) => x.to === `${H}/tours/wine-3` && x.from === `${H}/tours/wine-2`);
    expect(o).toBeTruthy();
    expect(o!.similarity).toBeGreaterThan(0.3);
    expect(o!.shared.length).toBeGreaterThan(0);
    expect(o!.reason).toMatch(/no links from page content/);
    expect(linking.opportunities.find((x) => x.from === `${H}/tours/wine-1` && x.to === `${H}/tours/wine-2`)).toBeUndefined();
  });

  it('finds broken fragments only where the target is known', () => {
    expect(linking.fragments).toEqual([{ from: `${H}/tours/hike-1`, to: `${H}/tours/hike-3`, frag: 'prices' }]);
    expect(linking.fragmentsChecked).toBe(2);
  });

  it('reports thin pages by kind, boilerplate share, freshness and buried pages', () => {
    expect(content.thin.map((t) => [t.url, t.kind, t.threshold])).toEqual([[`${H}/blog/old`, 'article', 300]]);
    expect(content.boilerplate.map((b) => b.url)).toEqual([`${H}/blog/old`]);
    expect(content.freshness.stale.map((s) => s.why)).toEqual(['last date 2021-01-01 (over two years)']);
    expect(linking.navOnly.map((n) => n.url)).toContain(`${H}/blog/old`);
    expect(linking.buried.map((b) => b.url)).toEqual([`${H}/tours/hike-3`]);
  });
});

describe('trust signals and AI readiness', () => {
  const org = { type: 'LegalService', name: 'Kanzlei Muster', telephone: '+49 30 1234', address: 'Str. 1, Berlin', sameAs: 0 };
  const records = [
    rec('/', { structured: { types: ['LegalService'] } as CrawlRecord['structured'], signals: sig({ organisation: org }) }),
    rec('/impressum'), rec('/kontakt'), rec('/ueber-uns'),
    rec('/blog/a', { signals: sig({ author: 'RA Max', authorUrl: `${H}/team/max`, published: '2026-01-01', credentials: ['fachanwalt'], organisation: { ...org, telephone: '030 1234' } }), links: [{ url: 'https://www.gesetze-im-internet.de/bgb/', anchor: '§ 573 BGB', rel: '', follow: true, position: 'content' }] }),
    rec('/blog/b', { wordCount: 30, directives: { metaRobots: ['robots: max-snippet:0'], headerRobots: [], canonicals: [], canonicalInBody: false, metaRefresh: null, notFoundText: null }, signals: sig({ questions: [{ q: 'Wann kann gekündigt werden?', answerWords: 40 }] }) }),
  ];
  const rows = records.map((r) => row(r.key.slice(H.length)));
  it('detects the profile, reads coverage and gives profile recommendations without a score', () => {
    const t = analyseTrust({ records, rows, startUrl: `${H}/` });
    expect(t.detected.profile).toBe('legal');
    expect(t.signals.find((s) => s.id === 'authors')).toMatchObject({ observed: 1, eligible: 2, status: 'partial' });
    expect(t.signals.find((s) => s.id === 'organisation')!.status).toBe('partial'); // two telephone formats differ
    expect(t.organisation.telephones.map((x) => x.value)).toEqual(['+49301234', '0301234']);
    expect(t.recommendations.some((r) => /Fachanwalt/.test(r.text))).toBe(true);
    expect(JSON.stringify(t)).not.toMatch(/"score"/);
    expect(analyseTrust({ records, rows, startUrl: `${H}/`, profile: 'healthcare' }).recommendations.some((r) => /medically/.test(r.text))).toBe(true);
  });
  it('separates established, content and experimental readiness', () => {
    const robots = parseRobotsTxt('User-agent: PerplexityBot\nDisallow: /\n\nUser-agent: GPTBot\nDisallow: /\n');
    const r = analyseReadiness({ records, rows, startUrl: `${H}/`, robotsByHost: new Map([['site.example', robots]]) });
    expect(r.established.find((x) => x.id === 'robots-search')!.detail).toMatch(/PerplexityBot/);
    expect(r.established.find((x) => x.id === 'snippets')).toMatchObject({ status: 'partial' });
    expect(r.established.find((x) => x.id === 'html-content')).toMatchObject({ observed: 5, eligible: 6 });
    expect(r.established.find((x) => x.id === 'agents')!.status).toBe('untested');
    expect(r.experimental.find((x) => x.id === 'training')!.detail).toMatch(/Blocked from the start page: GPTBot/);
    expect(r.experimental.every((x) => x.status === 'info' || x.status === 'untested')).toBe(true);
  });
  it('judges crawler answers against the browser answer', () => {
    const base = { status: 200, words: 800 };
    expect(verdictOf({ status: 403, words: 0, title: null }, base)).toBe('blocked');
    expect(verdictOf({ status: 200, words: 10, title: 'Just a moment...' }, base)).toBe('challenge');
    expect(verdictOf({ status: 200, words: 100, title: 'Home' }, base)).toBe('different');
    expect(verdictOf({ status: 200, words: 790, title: 'Home' }, base)).toBe('same');
  });
});
