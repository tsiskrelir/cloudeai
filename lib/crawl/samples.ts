// lib/crawl/samples.ts
//
// Measurements that are too expensive to take on every crawled page: Core
// Web Vitals (PageSpeed Insights, with CrUX field data where Google has it),
// raw-versus-rendered HTML, mobile-versus-desktop parity, mobile usability and
// automated accessibility (axe-core). They are taken on a sample the user
// starts from the report: the start page and the most-linked indexable page
// of each section. A check without a measurement stays "untested" in the
// score; it is never counted against the site.
import type { AiAccessResult } from './aiAccess';
import type { CrawlRecord } from './engine';
import type { UrlRow } from './analyze';
import type { Finding } from './findings';
import type { AxeSummary, RenderedAudit } from '../audit/types';
import type { PageSpeedResult } from '../fetch/pagespeed';
import { segmentOf } from './diagnostics';

export const MAX_SAMPLES = 10;

export interface CwvSample {
  url: string;
  fetchedAt: string;
  /** ok: measured; quota: no key or quota used up; error: Google could not test the page. */
  state: 'ok' | 'quota' | 'error';
  error?: string;
  /** Real-user data from CrUX: for the URL itself or, with little traffic, for the whole origin. */
  field: { scope: 'page' | 'origin'; overall: 'good' | 'needs-improvement' | 'poor' | null; lcp?: number; inp?: number; cls?: number } | null;
  /** One simulated visit (Lighthouse, mobile). */
  lab: { score: number; lcp: number; cls: number; tbt: number } | null;
}

export interface RenderSample {
  url: string;
  fetchedAt: string;
  error?: string;
  status?: number | null;
  /** Differences between the HTML the server sent and the rendered page that matter for search. */
  rawVsRendered: { label: string; raw: string; rendered: string; impact: 'high' | 'medium' | 'low' }[];
  /** Differences between the mobile and the desktop rendering. */
  parity: { serving: string; differences: { label: string; mobile: string; desktop: string; impact: 'high' | 'medium' | 'low' }[] } | null;
  mobile: { overflow: boolean; narrowOverflow: boolean; viewportMeta: string | null; smallTapTargets: number; smallTextShare: number; interstitial: string | null } | null;
  axe: AxeSummary | null;
  jsErrors: number;
}

export interface Measurements {
  cwv: CwvSample[];
  render: RenderSample[];
  /** llms.txt and the answers to AI and search crawler user agents (since 2.0). */
  aiAccess?: AiAccessResult[];
}

export const emptyMeasurements = (): Measurements => ({ cwv: [], render: [] });

/** The sample: the start page, then the most-linked indexable HTML page of each section, then the most-linked others. */
export function sampleUrls(rows: UrlRow[], records: Map<string, CrawlRecord> | CrawlRecord[], startUrl: string | null, max = MAX_SAMPLES): string[] {
  const recs = records instanceof Map ? records : new Map(records.map((r) => [r.key, r]));
  const ok = rows.filter((r) => r.indexable && recs.get(r.url)?.isHtml).sort((a, b) => b.linkScore - a.linkScore || b.uniqueInlinks - a.uniqueInlinks || a.url.localeCompare(b.url));
  const out: string[] = [];
  if (startUrl && ok.some((r) => r.url === startUrl)) out.push(startUrl);
  const seen = new Set(out.map(segmentOf));
  for (const r of ok) { if (out.length >= max) break; const s = segmentOf(r.url); if (!seen.has(s) && !out.includes(r.url)) { out.push(r.url); seen.add(s); } }
  for (const r of ok) { if (out.length >= max) break; if (!out.includes(r.url)) out.push(r.url); }
  return out;
}

export function compactCwv(url: string, r: PageSpeedResult): CwvSample {
  const fetchedAt = new Date().toISOString();
  if (r.error) return { url, fetchedAt, state: r.errorKind === 'quota' ? 'quota' : 'error', error: r.error, field: null, lab: null };
  const f = r.fieldData;
  return {
    url, fetchedAt, state: 'ok',
    field: f ? { scope: f.scope, overall: f.overall, lcp: f.lcp?.p75, inp: f.inp?.p75, cls: f.cls?.p75 } : null,
    lab: { score: r.score, lcp: r.metrics.lcp, cls: r.metrics.cls, tbt: r.metrics.tbt },
  };
}

export function compactRender(r: RenderedAudit): RenderSample {
  const m = r.mobile;
  return {
    url: r.url, fetchedAt: r.fetchedAt, status: r.status ?? null,
    ...(r.error ? { error: r.error } : {}),
    rawVsRendered: (r.differences ?? []).filter((d) => d.impact !== 'low').map((d) => ({ label: d.label, raw: d.raw.slice(0, 200), rendered: d.rendered.slice(0, 200), impact: d.impact })),
    parity: r.parity ? { serving: r.parity.serving, differences: r.parity.differences.map((d) => ({ label: d.label, mobile: d.mobile.slice(0, 200), desktop: d.desktop.slice(0, 200), impact: d.impact })) } : null,
    mobile: m ? { overflow: m.horizontalOverflow, narrowOverflow: !!m.narrow?.horizontalOverflow, viewportMeta: m.viewportMeta, smallTapTargets: m.smallTapTargets, smallTextShare: m.smallTextShare, interstitial: m.interstitial ? `${m.interstitial.kind}, ${m.interstitial.coverage} % of the screen${m.interstitial.scrollLocked ? ', scrolling locked' : ''}` : null } : null,
    axe: r.axe ?? null,
    jsErrors: r.jsErrors?.length ?? 0,
  };
}

/** Which sampled checks have at least one real measurement. */
export function measuredFlags(m: Measurements | null | undefined): { coreWebVitals?: boolean; mobile?: boolean; accessibility?: boolean; rendering?: boolean } {
  if (!m) return {};
  const rendered = m.render.filter((r) => !r.error);
  return {
    coreWebVitals: m.cwv.some((c) => c.state === 'ok'),
    mobile: rendered.some((r) => r.mobile),
    rendering: rendered.length > 0,
    accessibility: rendered.some((r) => r.axe && !r.axe.error),
  };
}

const ms = (n?: number) => (n == null ? '' : `${(n / 1000).toFixed(1)} s`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** URLs with a successful measurement: the population sampled findings are scored against. */
export function sampledUrls(m: Measurements | null | undefined): string[] {
  if (!m) return [];
  return [...new Set([...m.cwv.filter((c) => c.state === 'ok').map((c) => c.url), ...m.render.filter((r) => !r.error).map((r) => r.url)])];
}

/** Findings from the sampled measurements, in the same shape as the crawl's. */
export function measurementFindings(m: Measurements | null | undefined): Finding[] {
  if (!m) return [];
  const out: Finding[] = [];
  const add = (f: Omit<Finding, 'count'> & { count?: number }) => { const count = f.count ?? f.rows.length; if (count > 0) out.push({ ...f, count }); };
  const cwv = m.cwv.filter((c) => c.state === 'ok');
  // Field data decides when there is any; Lighthouse alone is a lab hint, not a Core Web Vitals verdict.
  const poor = cwv.filter((c) => c.field?.overall === 'poor');
  const ni = cwv.filter((c) => c.field?.overall === 'needs-improvement');
  const cols = ['URL', 'Data for', 'LCP (p75)', 'INP (p75)', 'CLS (p75)'];
  const row = (c: CwvSample) => [c.url, c.field!.scope === 'page' ? 'This URL' : 'Whole origin', ms(c.field!.lcp), c.field!.inp == null ? '' : `${c.field!.inp} ms`, c.field!.cls == null ? '' : String(c.field!.cls)];
  add({ id: 'cwv-poor', severity: 'high', group: 'resources', title: `${plural(poor.length, 'sampled page')} fail Core Web Vitals for real users`, fix: 'Start with the metric rated poor: LCP (server time, hero image, render-blocking CSS and JS), INP (long JavaScript tasks), CLS (reserve space for images, ads and embeds)', why: 'Core Web Vitals from real Chrome users (CrUX) are part of Google\'s page experience signals.', columns: cols, rows: poor.map(row) });
  add({ id: 'cwv-needs-improvement', severity: 'medium', group: 'resources', title: `${plural(ni.length, 'sampled page')} need improvement in Core Web Vitals`, fix: 'Improve the metric that is not "good"; small gains are often enough to pass', why: 'Pages pass when LCP, INP and CLS are all good at the 75th percentile of real visits.', columns: cols, rows: ni.map(row) });
  const labOnly = cwv.filter((c) => !c.field && c.lab && c.lab.score < 50);
  add({ id: 'cwv-lab-slow', severity: 'advice', group: 'resources', title: `${plural(labOnly.length, 'sampled page')} score below 50 in the lab test (no real-user data)`, fix: 'Check the PageSpeed opportunities for these pages', why: 'Without CrUX data Google has no field measurement for these pages; the lab test is one simulated visit and only a hint.', columns: ['URL', 'Lighthouse score', 'LCP (lab)', 'TBT (lab)', 'CLS (lab)'], rows: labOnly.map((c) => [c.url, String(c.lab!.score), ms(c.lab!.lcp), `${Math.round(c.lab!.tbt)} ms`, String(c.lab!.cls)]) });

  const rendered = m.render.filter((r) => !r.error);
  const rawDiff = rendered.filter((r) => r.rawVsRendered.some((d) => d.impact === 'high'));
  add({ id: 'render-dependent', severity: 'medium', group: 'indexing', title: `${plural(rawDiff.length, 'sampled page')} change important content when JavaScript runs`, fix: 'Serve titles, canonicals, robots directives, headings, main text and links in the HTML the server sends', why: 'Google renders JavaScript later and not always; Bing and AI crawlers often not at all. Signals that exist only after rendering may be missed or read late.', columns: ['URL', 'What changes', 'Server HTML', 'Rendered'], rows: rawDiff.flatMap((r) => r.rawVsRendered.filter((d) => d.impact === 'high').map((d) => [r.url, d.label, d.raw, d.rendered])), count: rawDiff.length, rowUnit: 'difference' });
  const parity = rendered.filter((r) => r.parity?.differences.some((d) => d.impact === 'high'));
  add({ id: 'mobile-desktop-parity', severity: 'high', group: 'indexing', title: `${plural(parity.length, 'sampled page')} show less to phones than to desktops`, fix: 'Give the mobile version the same main content, headings, links, structured data and metadata', why: 'Google indexes the mobile version only (mobile-first indexing). What exists only on desktop is invisible to it.', columns: ['URL', 'Difference', 'Mobile', 'Desktop'], rows: parity.flatMap((r) => r.parity!.differences.filter((d) => d.impact === 'high').map((d) => [r.url, d.label, d.mobile, d.desktop])), count: parity.length, rowUnit: 'difference' });
  const mobile = rendered.filter((r) => r.mobile && (r.mobile.overflow || !r.mobile.viewportMeta || r.mobile.interstitial));
  add({ id: 'mobile-usability', severity: 'medium', group: 'content', title: `${plural(mobile.length, 'sampled page')} with mobile usability problems`, fix: 'Add a responsive viewport meta tag, keep content within the screen width, and avoid overlays that cover the content on load', why: 'Pages that are hard to use on phones lose visitors; intrusive interstitials can lower how Google ranks the page.', columns: ['URL', 'Viewport meta', 'Wider than the screen', 'Overlay on load'], rows: mobile.map((r) => [r.url, r.mobile!.viewportMeta ?? 'missing', r.mobile!.overflow ? 'Yes (412 px)' : r.mobile!.narrowOverflow ? 'Only at 360 px' : 'No', r.mobile!.interstitial ?? '']) });
  const axe = rendered.filter((r) => r.axe && !r.axe.error && r.axe.violations.some((v) => v.impact === 'serious' || v.impact === 'critical'));
  add({ id: 'a11y-serious', severity: 'medium', group: 'content', title: `${plural(axe.length, 'sampled page')} with serious accessibility violations (axe-core)`, fix: 'Fix the listed rules; each links to an explanation with examples', why: 'Automated checks find a part of WCAG failures (contrast, names of buttons and links, form labels, language). They do not replace a manual audit.', columns: ['URL', 'Rule', 'Impact', 'Elements', 'Help'], rows: axe.flatMap((r) => r.axe!.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => [r.url, v.id, v.impact ?? '', String(v.nodes), v.helpUrl])), count: axe.length, rowUnit: 'violation' });
  const axeMinor = rendered.filter((r) => r.axe && !r.axe.error && r.axe.violations.length && !axe.includes(r));
  add({ id: 'a11y-minor', severity: 'low', group: 'content', title: `${plural(axeMinor.length, 'sampled page')} with minor or moderate accessibility violations`, fix: 'Fix the listed rules', why: 'Automated checks cover part of WCAG; these are less severe but still barriers for some visitors.', columns: ['URL', 'Rule', 'Impact', 'Elements', 'Help'], rows: axeMinor.flatMap((r) => r.axe!.violations.map((v) => [r.url, v.id, v.impact ?? '', String(v.nodes), v.helpUrl])), count: axeMinor.length, rowUnit: 'violation' });
  return out;
}
