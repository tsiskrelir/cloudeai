import { describe, it, expect } from 'vitest';
import { compareIssues, countStates, type CrawlIssues } from '../lib/crawl/issueStates';
import { previousComparable, compareHealth, type HistoricCrawl } from '../lib/crawl/history';

const H = 'https://s.example';
const crawl = (id: string, issues: CrawlIssues['issues'], urls: CrawlIssues['urls'], over: Partial<CrawlIssues> = {}): CrawlIssues =>
  ({ id, complete: true, issues, checks: { titles: 'failed', 'broken-links': 'passed', 'http-status': 'passed', 'soft-404': 'passed' }, urls, ...over });
const t = (urls: string[], severity: 'high' | 'medium' = 'medium') => ({ severity, check: 'titles', title: 'Missing titles', urls });
const seen = (...u: string[]) => u.map((url) => ({ url, observed: true }));

describe('issue states', () => {
  it('resolves an issue only when every affected URL was observed again', () => {
    const before = crawl('a', { 'missing-title': t([`${H}/1`, `${H}/2`]) }, seen(`${H}/1`, `${H}/2`));
    const fixed = compareIssues(before, crawl('b', {}, seen(`${H}/1`, `${H}/2`)));
    expect(fixed[0].state).toBe('resolved');
    expect(fixed[0].fixedUrls).toEqual([`${H}/1`, `${H}/2`]);

    const missing = compareIssues(before, crawl('b', {}, seen(`${H}/1`)));
    expect(missing[0].state).toBe('unverified');
    expect(missing[0].unverifiedUrls).toEqual([{ url: `${H}/2`, reason: 'not-rediscovered' }]);
  });

  it('gives the reason a URL could not be re-checked', () => {
    const before = crawl('a', { 'missing-title': t([`${H}/1`, `${H}/2`, `${H}/3`, `${H}/4`]) }, seen(`${H}/1`, `${H}/2`, `${H}/3`, `${H}/4`));
    const after = crawl('b', {}, [{ url: `${H}/1`, observed: false, why: 'blocked' }, { url: `${H}/2`, observed: false, why: 'failed' }, { url: `${H}/3`, observed: false, why: 'not-fetched' }], { complete: false });
    const r = compareIssues(before, after)[0];
    expect(r.state).toBe('unverified');
    expect(r.unverifiedUrls.map((u) => u.reason)).toEqual(['blocked', 'temporarily-unavailable', 'skipped-by-limits', 'crawl-incomplete']);
  });

  it('does not resolve when the check did not run', () => {
    const before = crawl('a', { 'missing-title': t([`${H}/1`]) }, seen(`${H}/1`));
    const r = compareIssues(before, crawl('b', {}, seen(`${H}/1`), { checks: { titles: 'untested' } }))[0];
    expect(r.state).toBe('unverified');
    expect(r.unverifiedUrls[0].reason).toBe('check-not-run');
  });

  it('classifies new, worsened, improved, unchanged, reappeared and accepted issues', () => {
    const before = crawl('a', { w: t([`${H}/1`]), i: t([`${H}/1`, `${H}/2`]), u: t([`${H}/1`]), x: t([`${H}/3`]) }, seen(`${H}/1`, `${H}/2`, `${H}/3`));
    const after = crawl('b', { n: t([`${H}/1`]), w: t([`${H}/1`, `${H}/2`]), i: t([`${H}/1`]), u: t([`${H}/1`]), r: t([`${H}/2`]), x: t([`${H}/3`]) }, seen(`${H}/1`, `${H}/2`, `${H}/3`));
    const older = crawl('0', { r: t([`${H}/2`]) }, seen(`${H}/2`));
    const states = Object.fromEntries(compareIssues(before, after, { history: [older], accepted: new Set(['x']) }).map((c) => [c.id, c.state]));
    expect(states).toEqual({ n: 'new', w: 'worsened', i: 'improved', u: 'unchanged', r: 'reappeared', x: 'accepted_exception' });
    expect(countStates(compareIssues(before, after)).new).toBe(2);
  });

  it('treats a higher severity as worsened', () => {
    const r = compareIssues(crawl('a', { k: t([`${H}/1`]) }, seen(`${H}/1`)), crawl('b', { k: t([`${H}/1`], 'high') }, seen(`${H}/1`)))[0];
    expect(r.state).toBe('worsened');
  });

  it('resolves a site-wide issue only on a complete crawl where the check ran', () => {
    const sw = { severity: 'high' as const, check: 'soft-404', title: 'Soft 404', urls: [], siteWide: true };
    const before = crawl('a', { 'soft-404-site': sw }, []);
    expect(compareIssues(before, crawl('b', {}, []))[0].state).toBe('resolved');
    expect(compareIssues(before, crawl('b', {}, [], { complete: false }))[0].state).toBe('unverified');
    expect(compareIssues(before, crawl('b', {}, [], { checks: { 'soft-404': 'inconclusive' } }))[0].state).toBe('unverified');
  });
});

describe('history health comparison', () => {
  const base = (id: string, date: string, over: Partial<HistoricCrawl> = {}): HistoricCrawl => ({ version: 1, appVersion: '2.0.0', id, date, scope: 's', host: 's.example', state: 'complete', urls: [], findings: {}, ...over });
  it('finds the latest earlier comparable crawl', () => {
    const h = [base('1', '2026-01-01'), base('2', '2026-02-01', { state: 'truncated' }), base('3', '2026-03-01', { scope: 'other' }), base('4', '2026-01-15')];
    expect(previousComparable(h, { id: 'now', host: 's.example', scope: 's', date: '2026-04-01' })!.id).toBe('4');
  });
  it('does not present a scoring-method change as an improvement', () => {
    const score = (overall: number, v: string) => ({ overall, scoringVersion: v, weightsVersion: 'w', provisional: false, coverage: 0.7, categories: {} });
    const r = compareHealth(base('1', '2026-01-01', { score: score(60, 'site-health-1.0') }), base('2', '2026-02-01', { score: score(80, 'site-health-2.0') }));
    expect(r.score!.comparable).toBe(false);
    expect(r.score!.delta).toBeNull();
    expect(r.issues).toBeNull();
  });

  it('does not count URLs an incomplete earlier crawl never observed as new or worsened', () => {
    const iss = (urls: string[]) => ({ x: { severity: 'medium' as const, check: 'titles', title: 'X', urls } });
    const pres = (urls: string[]) => urls.map((url) => ({ url, observed: true }));
    const before = { id: 'b', complete: false, checks: { titles: 'failed' as const }, urls: pres(['/a', '/b']), issues: iss(['/a']) };
    const after = { id: 'c', complete: true, checks: { titles: 'failed' as const }, urls: pres(['/a', '/b', '/c', '/d']), issues: iss(['/a', '/c', '/d']) };
    const [c] = compareIssues(before, after);
    expect(c).toMatchObject({ state: 'unchanged', newUrls: [], firstCheckedUrls: ['/c', '/d'] });
    const [d] = compareIssues(before, { ...after, issues: iss(['/a', '/b', '/c']) });
    expect(d).toMatchObject({ state: 'worsened', newUrls: ['/b'], firstCheckedUrls: ['/c'] });
    const [e] = compareIssues({ ...before, issues: {} }, { ...after, issues: iss(['/c']) });
    expect(e.state).toBe('first_checked');
    // A complete earlier crawl that did not have the URL: a new page with the issue.
    const [f] = compareIssues({ ...before, complete: true, issues: {} }, { ...after, issues: iss(['/c']) });
    expect(f).toMatchObject({ state: 'new', newUrls: ['/c'] });
  });
});
