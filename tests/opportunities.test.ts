import { describe, it, expect } from 'vitest';
import { buildOpportunities, type OppInput, type CrawlPageFacts } from '../lib/integrations/opportunities';

const H = 'https://site.example';
const page = (path: string, extra: Partial<CrawlPageFacts> = {}): CrawlPageFacts => ({
  url: H + path, status: 200, indexable: true, title: 'Page', h1: 'Page', depth: 1, linkScore: 10, inlinks: 5,
  page: { kind: 'service', lang: 'en', intent: null, topic: null, terms: [], contentInlinks: 3, published: null, modified: null }, alternates: [], ...extra,
});
const base = (extra: Partial<OppInput> = {}): OppInput => ({
  origin: H, domain: 'site.example', crawl: { date: '2026-12-01T00:00:00Z', urls: [] }, queryPages: [], queryRange: { start: '2026-09-01', end: '2026-11-30' },
  pageTrend: [], trendRange: null, pageTotals: [], sessions: [], analyticsRange: null, backlinks: [], backlinkDate: null, backlinkSource: null, keywords: [], competitors: [], ...extra,
});

describe('opportunities', () => {
  it('finds query cannibalisation within one language and skips translations', () => {
    const urls = [
      page('/tours/wine', { alternates: [`${H}/de/touren/wein`] }), page('/blog/wine-guide'),
      page('/de/touren/wein', { page: { ...page('/').page!, lang: 'de' }, alternates: [`${H}/tours/wine`] }),
    ];
    const o = buildOpportunities(base({ crawl: { date: 'x', urls }, queryPages: [
      { query: 'kakheti wine tour', page: `${H}/tours/wine`, clicks: 10, impressions: 400, position: 6 },
      { query: 'kakheti wine tour', page: `${H}/blog/wine-guide`, clicks: 3, impressions: 300, position: 9 },
      { query: 'kakheti wine tour', page: `${H}/de/touren/wein`, clicks: 0, impressions: 100, position: 30 },
      { query: 'weinreise georgien', page: `${H}/de/touren/wein`, clicks: 5, impressions: 80, position: 4 },
      { query: 'weinreise georgien', page: `${H}/tours/wine`, clicks: 1, impressions: 60, position: 12 },
    ] }));
    expect(o.cannibalisation).toHaveLength(1);
    expect(o.cannibalisation[0]).toMatchObject({ query: 'kakheti wine tour', lang: 'en', impressions: 700 });
    expect(o.cannibalisation[0].pages.map((p) => p.url)).toEqual([`${H}/tours/wine`, `${H}/blog/wine-guide`]);
  });

  it('reports queries not addressed by the ranking page and competitor gaps', () => {
    const o = buildOpportunities(base({
      crawl: { date: 'x', urls: [page('/tours', { title: 'Our tours', h1: 'Tours in Georgia' })] },
      queryPages: [{ query: 'svaneti hiking tour', page: `${H}/tours`, clicks: 0, impressions: 120, position: 18 }],
      keywords: [{ keyword: 'tbilisi day trips', position: null, checkedAt: 'x', results: [{ position: 3, domain: 'rival.example', url: 'https://rival.example/trips' }, { position: 1, domain: 'other.example', url: 'https://other.example/' }] }],
      competitors: ['rival.example'],
    }));
    expect(o.gaps[0]).toMatchObject({ kind: 'not-addressed', query: 'svaneti hiking tour', missing: ['svaneti', 'hiking'] });
    expect(o.gaps[1]).toMatchObject({ kind: 'competitor', query: 'tbilisi day trips', competitors: [{ domain: 'rival.example', position: 3, url: 'https://rival.example/trips' }] });
  });

  it('finds decay, weak internal links with topic sources, and pages not linked internally', () => {
    const topic = (t: number, contentInlinks: number) => ({ ...page('/').page!, topic: t, contentInlinks });
    const urls = [page('/a', { page: topic(1, 0), inlinks: 2 }), page('/b', { page: topic(1, 5), linkScore: 80 }), page('/c', { page: topic(1, 4), linkScore: 40 }), page('/lonely', { inlinks: 0 })];
    const o = buildOpportunities(base({
      crawl: { date: 'x', urls },
      pageTrend: [{ page: `${H}/b`, recentClicks: 40, previousClicks: 100, recentPosition: 8, previousPosition: 4 }, { page: `${H}/c`, recentClicks: 90, previousClicks: 100, recentPosition: 5, previousPosition: 5 }],
      trendRange: { recent: '2026-11-03 – 2026-11-30', previous: '2026-10-06 – 2026-11-02' },
      pageTotals: [{ page: `${H}/a`, clicks: 30, impressions: 5000 }, { page: `${H}/old-offer`, clicks: 12, impressions: 300 }, { page: 'https://elsewhere.example/x', clicks: 50, impressions: 900 }],
      sessions: [{ url: `${H}/lonely`, sessions: 40 }],
      backlinks: [{ target: `${H}/old-offer`, links: 4, domains: 3 }], backlinkDate: '2026-11-20', backlinkSource: 'ahrefs-csv',
    }));
    expect(o.decay).toEqual([expect.objectContaining({ url: `${H}/b`, change: -60 })]);
    expect(o.weakLinks[0]).toMatchObject({ url: `${H}/a`, why: 'impressions', contentInlinks: 0, suggestedFrom: [`${H}/b`, `${H}/c`] });
    expect(o.orphans.map((x) => [x.url, x.sources, x.inCrawl])).toEqual([[`${H}/old-offer`, ['Search Console', 'Backlinks'], false], [`${H}/lonely`, ['Analytics'], true]]);
    expect(o.sources.find((s) => s.name === 'Backlinks')!.kind).toBe('third_party_reported');
  });

  it('marks missing sources as unavailable rather than empty data', () => {
    const o = buildOpportunities(base({ crawl: null, queryRange: null }));
    expect(o.sources.filter((s) => s.kind === 'unavailable').map((s) => s.name)).toEqual(['Crawl', 'Search Console queries by page', 'Search Console clicks by day', 'Analytics sessions', 'Backlinks']);
    expect(o.notes[0]).toMatch(/No saved crawl/);
  });
});
