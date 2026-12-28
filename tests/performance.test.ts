// Performance: the site-wide analyses at five times the crawl limit (10,000
// URLs; a crawl keeps at most 2,000), a large server log, and the project
// report with many affected URLs.
// The limits are generous (a slow CI machine must pass); they catch quadratic
// regressions, which take minutes at this size, not seconds.
import { describe, it, expect } from 'vitest';
import { analyseContent } from '../lib/crawl/content';
import { analyseDuplicates } from '../lib/crawl/duplicates';
import { LogAggregator, parseCombined } from '../lib/logs/parse';
import { issueTable, issuesCsv } from '../lib/report/issues';
import { renderReportHtml } from '../lib/report/render';
import type { CrawlRecord } from '../lib/crawl/engine';
import type { UrlRow } from '../lib/crawl/analyze';
import type { PageSignals } from '../lib/crawl/types';
import type { HistoricCrawl } from '../lib/crawl/history';
import type { ProjectReport } from '../lib/report/projectReport';

const H = 'https://site.example';
const key = (u: string) => { try { const x = new URL(u); x.hash = ''; return x.href; } catch { return null; } };
const sig = (): PageSignals => ({ textWords: 400, headings: [], questions: [], published: null, modified: null, dateSource: null, author: null, authorUrl: null, authorSource: null, reviewer: null, credentials: [], experience: [], organisation: null, ids: [], fragments: [] });
const TOPICS = ['wine tasting kakheti qvevri saperavi vineyard', 'hiking kazbegi glacier trail mountain trek', 'tbilisi old town sulfur baths fortress', 'batumi black sea beach botanical garden', 'svaneti towers ushguli mestia glacier', 'vardzia cave monastery javakheti fortress'];
const timed = <T>(fn: () => T): [T, number] => { const t = performance.now(); const r = fn(); return [r, performance.now() - t]; };

function site(n: number): { records: CrawlRecord[]; rows: UrlRow[] } {
  const records: CrawlRecord[] = [], rows: UrlRow[] = [];
  for (let i = 0; i < n; i++) {
    const topic = TOPICS[i % TOPICS.length];
    const k = `${H}/section-${i % 40}/page-${i}/`;
    const links = Array.from({ length: 12 }, (_, j) => ({ url: `${H}/section-${(i + j) % 40}/page-${(i * 7 + j * 13) % n}/`, anchor: `page ${j}`, rel: '', follow: true, position: j < 8 ? 'nav' : 'content' }));
    records.push({ key: k, url: k, finalUrl: k, status: 200, contentType: 'text/html', bytes: 20_000, ms: 200, isHtml: true, redirects: [], noindex: false, nofollowPage: false, canonical: null,
      title: `${topic.split(' ').slice(0, 3).join(' ')} ${i}`, metaDescription: 'd', h1: [`${topic.split(' ')[0]} ${i}`], h2Count: 3, lang: 'en', hreflangCount: 0, wordCount: 200 + (i % 900), contentHash: `h${i}`, minhash: [],
      blocks: [], passages: [{ t: `${topic} unique words ${i} ${i * 3} paragraph about ${topic} and more ${i % 97}` }, { t: 'Book now. Free cancellation up to 24 hours before the tour. Contact us for private groups.' }],
      links, resources: [], foundDepth: 1 + (i % 6), foundFrom: null, inSitemap: i % 3 !== 0, signals: sig() } as unknown as CrawlRecord);
    rows.push({ url: k, status: 200, indexable: true, linkScore: (i * 37) % 100, uniqueInlinks: 1 + (i % 30), inlinks: 2 + (i % 40), contentInlinks: i % 5, outlinks: 12, depth: 1 + (i % 6), anchors: [], inSitemap: i % 3 !== 0, canonical: null } as unknown as UrlRow);
  }
  return { records, rows };
}

describe('performance beyond the crawl limit', () => {
  it('analyses content and internal links of 10,000 pages in seconds', () => {
    const { records, rows } = site(10_000);
    const [r, ms] = timed(() => analyseContent({ records, rows, key, now: new Date('2026-12-20') }));
    expect(r.content.pages.length).toBe(10_000);
    expect(ms).toBeLessThan(30_000);
  }, 60_000);

  it('finds near duplicates among 3,000 template pages without comparing every pair', () => {
    const tpl = 'Our tours include hotel pickup, an English speaking guide, lunch with local wine and all entrance fees. ';
    const pages = Array.from({ length: 3000 }, (_, i) => {
      const t = `${tpl.repeat(6)} Tour number ${i} visits ${TOPICS[i % 6]} with ${i % 13} stops.`;
      return { url: `${H}/tour/${i}/`, title: `Tour ${i}`, wordCount: t.split(' ').length, contentHash: `c${i}`, passages: [{ t }] };
    });
    const [r, ms] = timed(() => analyseDuplicates(pages));
    expect(r).toBeTruthy();
    expect(ms).toBeLessThan(45_000);
  }, 90_000);

  it('aggregates 300,000 log lines', () => {
    const agg = new LogAggregator((bot, ip) => (bot.verify ? (ip.startsWith('66.249.') ? 'verified' : 'failed') : 'unverified'));
    const uas = ['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)', 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120 Safari/537.36', 'GPTBot/1.1'];
    const [, ms] = timed(() => {
      for (let i = 0; i < 300_000; i++) {
        const d = String(1 + (i % 28)).padStart(2, '0');
        agg.add(parseCombined(`66.249.${i % 200}.${i % 250} - - [${d}/Dec/2026:10:${String(i % 60).padStart(2, '0')}:00 +0000] "GET /section-${i % 40}/page-${i % 5000}/?utm_source=x&q=${i} HTTP/1.1" ${i % 50 ? 200 : 404} ${1000 + i} "-" "${uas[i % 4]}"`));
      }
    });
    const { hits, summary } = agg.result();
    expect(summary.parsed).toBe(300_000);
    expect(hits.length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(30_000);
  }, 60_000);

  it('builds the issue table, CSV and technical report for 10,000 URLs and 40 issues', () => {
    const urls = Array.from({ length: 10_000 }, (_, i) => `${H}/p/${i}`);
    const issues = Object.fromEntries(Array.from({ length: 40 }, (_, j) => [`issue-${j}`, { severity: (['critical', 'high', 'medium', 'low'] as const)[j % 4], check: 'titles', title: `Issue ${j}`, urls: urls.filter((_, i) => (i + j) % (j + 2) === 0) }]));
    const mk = (id: string, date: string): HistoricCrawl => ({ version: 1, appVersion: '2.0.0', id, date, scope: 's', host: 'site.example', state: 'complete', urls: urls.map((u) => ({ url: u, status: 200, observed: true, indexable: true, canonical: null, title: 't', description: 'd', h1: 'h', hash: null, inlinks: 1, hreflang: null, soft404: null })), findings: {}, issues, checks: { titles: 'failed' } });
    // The earlier crawl had none of these issues: every URL is newly affected (the worst case).
    const earlier = { ...mk('a', '2026-01-01'), issues: {} };
    const [tab, ms1] = timed(() => issueTable(mk('b', '2026-02-01'), earlier, new Map()));
    expect(tab.rows[0].added.length).toBe(tab.rows[0].count);
    expect(tab.rows).toHaveLength(40);
    const [csv, ms2] = timed(() => issuesCsv(tab));
    expect(csv.split('\r\n').length).toBeGreaterThan(30_000);
    const report = { mode: 'technical', generatedAt: '2026-12-24T00:00:00Z', appVersion: '2.0.0', project: { id: 'p', name: 'S', domain: 'site.example', startUrl: `${H}/`, profile: 'general' }, crawl: null, score: null, history: [], scoreChange: null, issues: tab, severityCounts: null, recommendations: [], structuredData: [], international: [], search: [], analytics: null, backlinks: null, keywords: null, competitors: null, content: null, flows: null, aiVisibility: null, logs: null, signals: [], dataNotes: [], unavailable: [] } as ProjectReport;
    const [html, ms3] = timed(() => renderReportHtml(report));
    expect(html.length).toBeLessThan(5_000_000);
    expect(ms1 + ms2 + ms3).toBeLessThan(20_000);
  }, 60_000);
});
