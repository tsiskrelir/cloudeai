import { describe, it, expect } from 'vitest';
import { computeSiteScore, scoreChange, affectedUrls, type ScoringInput, type ScoredRecord, type ScoredRow } from '../lib/crawl/scoring';
import { DEFAULT_CONFIG, validateConfig, CATEGORY_ORDER } from '../lib/crawl/scoringRules';
import { ruleFor, type ScoringContext } from '../lib/crawl/issueRegistry';
import type { Finding } from '../lib/crawl/findings';

const H = 'https://site.example';
const ctx = (over: Partial<ScoringContext> = {}): ScoringContext => ({
  mode: 'spider', observed: 1, html: 1, indexable: 1, robotsRead: true, sitemapRead: true, probeVerdict: 'decided',
  duplicatesAnalysed: true, resourcesChecked: true, hasHreflang: false, multipleLanguages: false, measured: {}, ...over,
});

/** n HTML pages; the first is the start page. */
function site(n: number, opts: { noindex?: number[]; status?: Record<number, number> } = {}) {
  const records: ScoredRecord[] = [];
  const rows: ScoredRow[] = [];
  for (let i = 0; i < n; i++) {
    const url = i === 0 ? `${H}/` : `${H}/p${i}`;
    const status = opts.status?.[i] ?? 200;
    records.push({ key: url, status, isHtml: true, redirects: [] });
    const noindex = opts.noindex?.includes(i);
    rows.push({ url, status, indexable: status === 200 && !noindex, reason: noindex ? 'noindex (meta robots)' : status >= 400 ? `HTTP ${status}` : null, depth: i === 0 ? 0 : 1, linkScore: i === 0 ? 100 : 20, redirectTo: null });
  }
  return { records, rows };
}

const finding = (id: string, severity: Finding['severity'], group: Finding['group'], columns: string[], rows: string[][]): Finding =>
  ({ id, severity, group, title: id, fix: '', why: '', count: rows.length, columns, rows });

function input(n: number, findings: Finding[], over: Partial<ScoringInput> & { site?: ReturnType<typeof site> } = {}): ScoringInput {
  const s = over.site ?? site(n);
  return { rows: s.rows, records: s.records, findings, context: ctx({ observed: n, html: n, indexable: s.rows.filter((r) => r.indexable).length, ...(over.context ?? {}) }), crawl: { state: 'complete', discovered: n, startUrl: `${H}/`, ...(over.crawl ?? {}) } };
}

describe('configuration', () => {
  it('default weights add up to 100 and are versioned', () => {
    expect(validateConfig(DEFAULT_CONFIG)).toEqual([]);
    expect(CATEGORY_ORDER.reduce((n, k) => n + DEFAULT_CONFIG.weights[k], 0)).toBe(100);
    expect(validateConfig({ ...DEFAULT_CONFIG, weights: { ...DEFAULT_CONFIG.weights, crawlability: 30 } })[0]).toMatch(/108/);
  });
});

describe('site health score', () => {
  it('a clean, complete crawl scores 100 on what was tested; untested categories are not counted as passed', () => {
    const s = computeSiteScore(input(20, []));
    expect(s.overallScore).toBe(100);
    expect(s.provisional).toBe(false);
    const structured = s.categoryScores.find((c) => c.category === 'structured')!;
    expect(structured.status).toBe('untested');
    expect(structured.score).toBeNull();
    expect(s.verificationCoverage.untested.map((u) => u.check)).toEqual(expect.arrayContaining(['schema', 'core-web-vitals', 'mobile']));
    expect(s.verificationCoverage.score).toBeLessThan(1);
    // Performance ran only partly: its weight shrinks with its coverage.
    const perf = s.categoryScores.find((c) => c.category === 'performance')!;
    expect(perf.coverage).toBeCloseTo(0.35, 5);
    expect(s.categoryScores.reduce((n, c) => n + c.effectiveWeight, 0)).toBeCloseTo(100, 0);
  });

  it('marks an incomplete crawl as provisional', () => {
    const s = computeSiteScore(input(10, [], { crawl: { state: 'truncated', discovered: 40, startUrl: `${H}/` } }));
    expect(s.provisional).toBe(true);
    expect(s.provisionalReasons[0]).toMatch(/truncated/);
    expect(s.verificationCoverage.urls).toBe(0.25);
  });

  it('leaves out categories that do not apply and redistributes their weight', () => {
    const mono = computeSiteScore(input(10, []));
    expect(mono.categoryScores.find((c) => c.category === 'international')!.status).toBe('not_applicable');
    const multi = computeSiteScore(input(10, [], { context: ctx({ hasHreflang: true }) }));
    expect(multi.categoryScores.find((c) => c.category === 'international')!.status).toBe('scored');
    expect(mono.categoryScores.find((c) => c.category === 'crawlability')!.effectiveWeight).toBeGreaterThan(multi.categoryScores.find((c) => c.category === 'crawlability')!.effectiveWeight);
  });

  it('does not penalise intentionally noindex pages for content findings', () => {
    const s0 = site(10, { noindex: [3, 4] });
    const dupOnNoindex = finding('duplicate-titles', 'medium', 'duplicates', ['Title', 'Pages', 'URLs'], [['Login', '2', `${H}/p3\n${H}/p4`]]);
    const s = computeSiteScore(input(10, [dupOnNoindex], { site: s0 }));
    expect(s.categoryScores.find((c) => c.category === 'onpage')!.score).toBe(100);
    expect(s.scoreDeductions).toHaveLength(0);
  });

  it('counts a URL once per root cause (exact duplicate and its duplicate title)', () => {
    const urls = [`${H}/p1`, `${H}/p2`];
    const exact = finding('exact-duplicates', 'high', 'duplicates', ['Group', 'URL', 'Indexability', 'Canonical'], urls.map((u) => ['1', u, 'Indexable', '']));
    const title = finding('duplicate-titles', 'medium', 'duplicates', ['Title', 'Pages', 'URLs'], [['Same', '2', urls.join('\n')]]);
    const s = computeSiteScore(input(20, [exact, title]));
    const t = s.scoreDeductions.find((d) => d.issueId === 'duplicate-titles');
    expect(t).toBeUndefined();
    expect(s.scoreDeductions.find((d) => d.issueId === 'exact-duplicates')!.affected).toBe(2);
  });

  it('counts unique affected URLs, not link occurrences', () => {
    const rows = Array.from({ length: 30 }, (_, i) => [`${H}/p1`, `${H}/gone${i}`, 'x', '404']);
    const s = computeSiteScore(input(10, [finding('broken-links', 'high', 'links', ['Linked from', 'Broken URL', 'Anchor text', 'Status'], rows)]));
    const d = s.scoreDeductions.find((x) => x.issueId === 'broken-links')!;
    expect(d.affected).toBe(1);
    expect(d.ratio).toBeCloseTo(0.1, 5);
  });

  it('applies the documented cap for verified critical site-wide failures', () => {
    const soft = finding('soft-404-site', 'critical', 'indexing', ['Test URL', 'Result'], [[`${H}/zz-not-here`, 'Answers 200']]);
    const s = computeSiteScore(input(10, [soft]));
    const crawl = s.categoryScores.find((c) => c.category === 'crawlability')!;
    expect(crawl.score).toBeLessThanOrEqual(50);
    expect(s.criticalCaps.map((c) => c.id)).toContain('site-soft-404');

    const home404 = computeSiteScore(input(10, [], { site: site(10, { status: { 0: 404 } }) }));
    expect(home404.overallScore).toBeLessThanOrEqual(40);
    expect(home404.criticalCaps[0].id).toBe('start-page-not-indexable');
  });

  it('does not cap on an inconclusive test, and an inconclusive check is not a pass', () => {
    const inc = finding('soft-404-site-inconclusive', 'advice', 'indexing', ['Test URL'], [[`${H}/x`]]);
    const s = computeSiteScore(input(10, [inc]));
    expect(s.criticalCaps).toEqual([]);
    expect(s.categoryScores.find((c) => c.category === 'crawlability')!.checks.find((c) => c.id === 'soft-404')!.status).toBe('inconclusive');
  });

  it('weighs heuristic findings less than verified ones', () => {
    const urls = Array.from({ length: 5 }, (_, i) => [`${H}/p${i + 1}`]);
    const verified = computeSiteScore(input(20, [finding('server-errors', 'high', 'indexing', ['URL', 'Status'], urls.map((u) => [...u, '500']))], { site: site(20, { status: { 1: 500, 2: 500, 3: 500, 4: 500, 5: 500 } }) }));
    const heuristic = computeSiteScore(input(20, [finding('soft-404', 'high', 'indexing', ['URL', 'Level'], urls.map((u) => [...u, 'Suspected']))]));
    expect(heuristic.scoreDeductions[0].confidence).toBeLessThan(verified.scoreDeductions[0].confidence);
    expect(heuristic.scoreDeductions[0].impact).toBeLessThan(verified.scoreDeductions[0].impact);
  });

  it('gives similar results for the same affected share on small and large sites', () => {
    const at = (n: number) => computeSiteScore(input(n, [finding('missing-title', 'high', 'content', ['URL'], Array.from({ length: n / 10 }, (_, i) => [`${H}/p${i + 1}`]))]));
    const small = at(20).categoryScores.find((c) => c.category === 'onpage')!.score!;
    const large = at(2000).categoryScores.find((c) => c.category === 'onpage')!.score!;
    expect(Math.abs(small - large)).toBeLessThanOrEqual(3);
  });

  it('is deterministic whatever the order of findings', () => {
    const fs = [
      finding('missing-title', 'high', 'content', ['URL'], [[`${H}/p2`]]),
      finding('thin', 'advice', 'content', ['URL', 'Words'], [[`${H}/p3`, '40']]),
      finding('broken-links', 'high', 'links', ['Linked from', 'Broken URL', 'Anchor text', 'Status'], [[`${H}/p4`, `${H}/x`, 'a', '404']]),
      finding('long-titles', 'low', 'content', ['URL', 'Title', 'Characters'], [[`${H}/p5`, 't', '80']]),
    ];
    const a = computeSiteScore(input(10, fs));
    const b = computeSiteScore(input(10, [...fs].reverse()));
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    // Deductions explain the score: points add up to what each category lost.
    for (const c of a.categoryScores.filter((x) => x.status === 'scored' && !x.cap)) {
      expect(Math.abs(100 - c.score! - c.deductions.reduce((n, d) => n + d.points, 0))).toBeLessThanOrEqual(1);
    }
  });

  it('never scores advice, and counts severities by unique issue', () => {
    const s = computeSiteScore(input(10, [finding('thin', 'advice', 'content', ['URL', 'Words'], [[`${H}/p3`, '40']])]));
    expect(s.overallScore).toBe(100);
    expect(s.issueCounts.advice).toBe(1);
  });

  it('compares scores only under the same scoring version', () => {
    const a = { overallScore: 70, scoringVersion: 'site-health-1.0', weightsVersion: 'w1' };
    expect(scoreChange(a, { ...a, overallScore: 75 })).toEqual({ delta: 5, comparable: true, note: null });
    const c = scoreChange(a, { ...a, overallScore: 90, scoringVersion: 'site-health-2.0' });
    expect(c.comparable).toBe(false);
    expect(c.note).toMatch(/not an SEO change/);
  });
});

describe('affected URL extraction', () => {
  it('reads multi-line cells and the configured columns only', () => {
    const f = finding('large-images', 'medium', 'resources', ['Image', 'Size (KB)', 'Used on'], [[`${H}/a.jpg`, '900', `${H}/p1\n${H}/p2\n(2 of 9 pages listed)`]]);
    expect(affectedUrls(f, ruleFor('large-images', 'resources'))).toEqual([`${H}/p1`, `${H}/p2`]);
  });
  it('falls back to the first URL column for unknown findings', () => {
    const f = finding('new-check', 'low', 'content', ['Note', 'Page'], [['x', `${H}/p1`]]);
    expect(affectedUrls(f, ruleFor('new-check', 'content'))).toEqual([`${H}/p1`]);
  });
});
