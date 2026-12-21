import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import path from 'path';
import { runAudit } from '../lib/audit/runAudit';
import { toCsv, parseUrlList, hostOf, apiError } from '../app/components/utils';
import { mergeHistory } from '../app/components/historyStore';
import { getPageSpeedInsights } from '../lib/fetch/crawler';
import type { AuditResult } from '../lib/audit/types';

describe('CSV export', () => {
  it('doubles quotes and keeps commas and newlines inside one cell', () => {
    expect(toCsv([['a "quoted" word', 'x,y', 'line1\nline2']])).toBe('"a ""quoted"" word","x,y","line1\nline2"');
  });

  it('defuses cells a spreadsheet would run as a formula', () => {
    const csv = toCsv([['=HYPERLINK("http://evil")', '+1', '-2', '@SUM(A1)', 'safe']]);
    expect(csv).toBe(`"'=HYPERLINK(""http://evil"")","'+1","'-2","'@SUM(A1)","safe"`);
  });

  it('writes empty cells for null and undefined', () => {
    expect(toCsv([[null, undefined, 0]])).toBe('"","","0"');
  });
});

describe('URL list input', () => {
  it('keeps http(s) lines only and drops duplicates', () => {
    expect(parseUrlList(' https://a.example/\nftp://x\n\nhttp://b.example\nhttps://a.example/ ')).toEqual([
      'https://a.example/',
      'http://b.example',
    ]);
  });

  it('host ignores www and survives pasted HTML without a URL', () => {
    expect(hostOf('https://www.Example.com/x')).toBe('example.com');
    expect(hostOf('')).toBe('');
  });
});

describe('API error text', () => {
  it('shows the details and hint, not just the headline', () => {
    expect(apiError({ error: 'Audit failed to complete', details: 'Timeout after 15s', hint: 'Check the URL.' })).toBe(
      'Audit failed to complete — Timeout after 15s — Check the URL.'
    );
  });
  it('says so when the server sent nothing readable', () => {
    expect(apiError(null)).toMatch(/no details/);
  });
});

describe('history', () => {
  const entry = (url: string, timestamp: string) => ({ url, timestamp, score: 50 }) as AuditResult;

  it('puts new entries first, removes repeats and caps the list', () => {
    const older = Array.from({ length: 30 }, (_, i) => entry(`https://e.example/${i}`, `t${i}`));
    const merged = mergeHistory([entry('https://new.example/', 'n'), older[0]], older);
    expect(merged[0].url).toBe('https://new.example/');
    expect(merged.filter((e) => e.url === older[0].url)).toHaveLength(1);
    expect(merged).toHaveLength(25);
  });
});

describe('issue IDs', () => {
  const fixtures = readdirSync(path.join(__dirname, 'fixtures')).filter((f) => f.endsWith('.html'));

  it.each(fixtures)('%s: IDs are unique within one result', async (file) => {
    const html = readFileSync(path.join(__dirname, 'fixtures', file), 'utf-8');
    const result = await runAudit(html, 'https://example.org/page');
    const ids = result.issues.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('name the schema type, not its position on the page', async () => {
    const block = (json: object) => `<script type="application/ld+json">${JSON.stringify(json)}</script>`;
    const html = `<html lang="en"><head><title>t</title>
      ${block({ '@context': 'https://schema.org', '@type': 'WebSite', name: 'x', url: 'https://example.org/' })}
      ${block({ '@context': 'https://schema.org', '@type': 'Article' })}
      ${block({ '@context': 'https://schema.org', '@type': 'Article' })}
    </head><body><h1>x</h1></body></html>`;
    const result = await runAudit(html, 'https://example.org/');
    const schemaIds = result.issues.map((i) => i.id).filter((id) => id.startsWith('schema-fields-'));
    expect(schemaIds).toEqual(['schema-fields-article', 'schema-fields-article-2']);
  });

  it('result carries no internal helper data and no removed sections', async () => {
    const result = await runAudit('<html><body><p>Hi</p></body></html>', 'https://example.org/');
    expect(result.content).not.toHaveProperty('languageGuess');
    for (const gone of ['coreWebVitals', 'crawl', 'contentQuality', 'eeat', 'serverResponse']) {
      expect(result).not.toHaveProperty(gone);
    }
    expect(result.issues.every((i) => !('issueGe' in i) && !('fixGe' in i))).toBe(true);
  });
});

describe('PageSpeed', () => {
  afterEach(() => vi.unstubAllGlobals());

  const lighthouse = {
    audits: {
      'largest-contentful-paint': { numericValue: 2100.4 },
      'cumulative-layout-shift': { numericValue: 0.0512 },
      'total-blocking-time': { numericValue: 180 },
      'unused-javascript': { score: 0.4, title: 'Reduce unused JavaScript', displayValue: '120 KiB' },
    },
    categories: { performance: { score: 0.87 } },
  };
  const stub = (body: object) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));

  it('reads real-user Core Web Vitals with INP, CLS scaled back from CrUX', async () => {
    stub({
      lighthouseResult: lighthouse,
      loadingExperience: {
        overall_category: 'AVERAGE',
        metrics: {
          LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2300, category: 'FAST' },
          INTERACTION_TO_NEXT_PAINT: { percentile: 260, category: 'AVERAGE' },
          CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 5, category: 'FAST' },
        },
      },
    });
    const r = await getPageSpeedInsights('https://example.org/');
    expect(r.score).toBe(87);
    expect(r.metrics).toEqual({ fcp: 0, lcp: 2100, cls: 0.051, tbt: 180, si: 0 });
    expect(r.fieldData).toMatchObject({
      scope: 'page',
      overall: 'needs-improvement',
      inp: { p75: 260, category: 'needs-improvement' },
      cls: { p75: 0.05, category: 'good' },
    });
    expect(r.opportunities.map((o) => o.id)).toEqual(['unused-javascript']);
  });

  it('falls back to origin data, and to null without any', async () => {
    stub({
      lighthouseResult: lighthouse,
      loadingExperience: { origin_fallback: true, metrics: {} },
      originLoadingExperience: { overall_category: 'FAST', metrics: { INTERACTION_TO_NEXT_PAINT: { percentile: 90, category: 'FAST' } } },
    });
    expect((await getPageSpeedInsights('https://example.org/')).fieldData).toMatchObject({ scope: 'origin', overall: 'good' });

    stub({ lighthouseResult: lighthouse });
    expect((await getPageSpeedInsights('https://example.org/')).fieldData).toBeNull();
  });
});
