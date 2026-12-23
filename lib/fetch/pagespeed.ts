// lib/fetch/pagespeed.ts
//
// Google PageSpeed Insights: Core Web Vitals from real Chrome users (CrUX,
// the data Google ranks on) and a Lighthouse lab test of one simulated visit.
// Without PAGESPEED_API_KEY the API uses a shared anonymous quota that is
// usually exhausted, so production needs a key (free, 25,000 tests a day).

const KEY_NAMES = new Set(['PAGESPEEDAPIKEY', 'PAGESPEEDKEY', 'GOOGLEPAGESPEEDAPIKEY', 'PSIAPIKEY', 'PAGESPEEDINSIGHTSAPIKEY']);

/**
 * The PageSpeed Insights key and the variable it came from. PAGESPEED_API_KEY is
 * the documented name; lowercase or near-miss names (pagespeed_api_key,
 * PAGESPEED-API-KEY, PSI_API_KEY) are accepted too, because environment variable
 * names are case-sensitive and that mistake is easy to make. Quotes and
 * whitespace pasted around the value are removed.
 */
export function pagespeedKey(env: Record<string, string | undefined> = process.env): { key: string | null; name: string | null; empty: string[] } {
  const clean = (v: string | undefined) => (v ?? '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  const names = Object.keys(env).filter((n) => KEY_NAMES.has(n.toUpperCase().replace(/[^A-Z]/g, '')));
  names.sort((a, b) => (a === 'PAGESPEED_API_KEY' ? -1 : b === 'PAGESPEED_API_KEY' ? 1 : a.localeCompare(b)));
  const empty: string[] = [];
  for (const n of names) {
    const v = clean(env[n]);
    if (v) return { key: v, name: n, empty };
    empty.push(n);
  }
  return { key: null, name: null, empty };
}

export type FieldCategory = 'good' | 'needs-improvement' | 'poor';
export type PageSpeedStrategy = 'mobile' | 'desktop';

export interface FieldMetric {
  /** 75th percentile of real visits: ms, or the unitless CLS value. */
  p75: number;
  category: FieldCategory;
}

export interface PageSpeedResult {
  /** Lighthouse performance score, 0-100 (lab test, one simulated visit). */
  score: number;
  /** Lighthouse category scores, 0-100; missing when not returned. */
  categories?: { performance?: number; accessibility?: number; bestPractices?: number; seo?: number };
  /** Lab metrics from Lighthouse. */
  metrics: {
    fcp: number; // First Contentful Paint (ms)
    lcp: number; // Largest Contentful Paint (ms)
    cls: number; // Cumulative Layout Shift
    tbt: number; // Total Blocking Time (ms): the lab stand-in for INP
    si: number;  // Speed Index (ms)
    ttfb?: number; // Server response time (ms)
  };
  /** The element that was the Largest Contentful Paint, as an HTML snippet. */
  lcpElement?: string | null;
  /**
   * Core Web Vitals from real Chrome users (CrUX), the data Google ranks on.
   * Null when the page and its origin have too little traffic.
   */
  fieldData: {
    /** 'page' when the URL has its own data, 'origin' when this is the whole site's. */
    scope: 'page' | 'origin';
    /** Google's verdict: passes when LCP, INP and CLS are all good. */
    overall: FieldCategory | null;
    lcp?: FieldMetric;
    inp?: FieldMetric;
    cls?: FieldMetric;
    fcp?: FieldMetric;
    ttfb?: FieldMetric;
  } | null;
  opportunities: { id: string; title: string; description: string; savings: string }[];
  diagnostics: { id: string; title: string; description: string }[];
  /** URL Lighthouse ended up on, when it differs (redirects). */
  finalUrl?: string;
  error?: string;
  /** Why it failed: quota (no key or limit reached), page (Google could not load it), api (anything else). */
  errorKind?: 'quota' | 'page' | 'api';
}

/** A PageSpeed run as stored with an audit, signed by the server like the audit itself. */
export interface PageSpeedRun {
  url: string;
  strategy: PageSpeedStrategy;
  fetchedAt: string;
  result: PageSpeedResult;
  signature?: string;
}

interface PsiAudit { score?: number | null; numericValue?: number; title?: string; description?: string; displayValue?: string; details?: { items?: { node?: { snippet?: string }; items?: { node?: { snippet?: string } }[] }[] } }
interface PsiCruxMetric { percentile?: number; category?: string }
interface PsiExperience { metrics?: Record<string, PsiCruxMetric>; overall_category?: string; origin_fallback?: boolean }
export interface PsiResponse {
  lighthouseResult?: {
    finalUrl?: string;
    finalDisplayedUrl?: string;
    runtimeError?: { code?: string; message?: string };
    audits?: Record<string, PsiAudit>;
    categories?: Record<string, { score?: number | null }>;
  };
  loadingExperience?: PsiExperience;
  originLoadingExperience?: PsiExperience;
  error?: { code?: number; message?: string; status?: string };
}

const CATEGORY: Record<string, FieldCategory> = { FAST: 'good', AVERAGE: 'needs-improvement', SLOW: 'poor' };

function fieldMetric(m: PsiCruxMetric | undefined, scale = 1): FieldMetric | undefined {
  if (!m || typeof m.percentile !== 'number' || !m.category || !CATEGORY[m.category]) return undefined;
  return { p75: m.percentile / scale, category: CATEGORY[m.category] };
}

function readFieldData(data: PsiResponse): PageSpeedResult['fieldData'] {
  const page = data.loadingExperience;
  const usePage = !!page?.metrics && !page.origin_fallback;
  const exp = usePage ? page : data.originLoadingExperience?.metrics ? data.originLoadingExperience : page;
  const m = exp?.metrics;
  if (!m) return null;
  return {
    scope: usePage ? 'page' : 'origin',
    overall: (exp?.overall_category && CATEGORY[exp.overall_category]) || null,
    lcp: fieldMetric(m.LARGEST_CONTENTFUL_PAINT_MS),
    inp: fieldMetric(m.INTERACTION_TO_NEXT_PAINT),
    // CrUX reports CLS multiplied by 100.
    cls: fieldMetric(m.CUMULATIVE_LAYOUT_SHIFT_SCORE, 100),
    fcp: fieldMetric(m.FIRST_CONTENTFUL_PAINT_MS),
    ttfb: fieldMetric(m.EXPERIMENTAL_TIME_TO_FIRST_BYTE),
  };
}

const failed = (error: string, errorKind: PageSpeedResult['errorKind']): PageSpeedResult => ({
  score: 0, metrics: { fcp: 0, lcp: 0, cls: 0, tbt: 0, si: 0 }, fieldData: null, opportunities: [], diagnostics: [], error, errorKind,
});

const pct = (v: number | null | undefined) => (typeof v === 'number' ? Math.round(v * 100) : undefined);

/** Turns an API response (or error body) into a result. Exported for tests. */
export function parsePageSpeed(data: PsiResponse, httpStatus = 200): PageSpeedResult {
  if (httpStatus === 429 || data.error?.code === 429) {
    return failed(pagespeedKey().key
      ? 'The PageSpeed Insights quota for the configured API key is used up. Try again later.'
      : 'PageSpeed Insights needs an API key: the shared anonymous quota is used up. Set PAGESPEED_API_KEY on the server (a free Google Cloud key).', 'quota');
  }
  const runtime = data.lighthouseResult?.runtimeError;
  if (runtime?.code && runtime.code !== 'NO_ERROR') return failed(`Google could not test the page (${runtime.code}): ${runtime.message || ''}`.trim(), 'page');
  if (data.error || httpStatus >= 400) {
    const message = data.error?.message || `HTTP ${httpStatus}`;
    // Lighthouse failures come back as 400/500 with the reason in the message.
    const pageProblem = /FAILED_DOCUMENT_REQUEST|ERRORED_DOCUMENT_REQUEST|NO_FCP|DNS_FAILURE|NOT_HTML|Lighthouse returned error/i.test(message);
    return failed(pageProblem ? `Google could not test the page: ${message}` : `PageSpeed API error: ${message}`, pageProblem ? 'page' : 'api');
  }
  const lighthouse = data.lighthouseResult;
  if (!lighthouse) return failed('No Lighthouse data returned.', 'api');

  const audits = lighthouse.audits || {};
  const num = (id: string) => audits[id]?.numericValue || 0;
  const failing = (ids: string[]) =>
    ids.flatMap((id) => {
      const audit = audits[id];
      if (!audit || audit.score == null || audit.score >= 0.9) return [];
      return [{ id, title: audit.title || id, description: (audit.description || '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'), savings: audit.displayValue || '' }];
    });
  const lcpItem = audits['largest-contentful-paint-element']?.details?.items?.[0];
  const cats = lighthouse.categories || {};

  return {
    score: pct(cats.performance?.score) ?? 0,
    categories: { performance: pct(cats.performance?.score), accessibility: pct(cats.accessibility?.score), bestPractices: pct(cats['best-practices']?.score), seo: pct(cats.seo?.score) },
    metrics: {
      fcp: Math.round(num('first-contentful-paint')),
      lcp: Math.round(num('largest-contentful-paint')),
      cls: parseFloat(num('cumulative-layout-shift').toFixed(3)),
      tbt: Math.round(num('total-blocking-time')),
      si: Math.round(num('speed-index')),
      ttfb: Math.round(num('server-response-time')) || undefined,
    },
    lcpElement: lcpItem?.node?.snippet ?? lcpItem?.items?.[0]?.node?.snippet ?? null,
    fieldData: readFieldData(data),
    opportunities: failing(['render-blocking-resources', 'server-response-time', 'unused-css-rules', 'unused-javascript', 'modern-image-formats', 'uses-optimized-images', 'uses-responsive-images', 'offscreen-images', 'lcp-lazy-loaded', 'prioritize-lcp-image', 'unminified-css', 'unminified-javascript', 'uses-text-compression', 'uses-long-cache-ttl', 'efficient-animated-content', 'duplicated-javascript', 'legacy-javascript', 'third-party-summary']).slice(0, 8),
    diagnostics: failing(['dom-size', 'critical-request-chains', 'font-display', 'layout-shift-elements', 'long-tasks', 'mainthread-work-breakdown', 'bootup-time', 'uses-passive-event-listeners', 'no-document-write', 'unsized-images']).slice(0, 6)
      .map(({ id, title, description }) => ({ id, title, description })),
    finalUrl: lighthouse.finalDisplayedUrl || lighthouse.finalUrl,
  };
}

export async function getPageSpeedInsights(url: string, strategy: PageSpeedStrategy = 'mobile', fetchImpl: typeof fetch = fetch): Promise<PageSpeedResult> {
  const params = new URLSearchParams({ url, strategy });
  for (const c of ['performance', 'accessibility', 'best-practices', 'seo']) params.append('category', c);
  const { key } = pagespeedKey();
  if (key) params.set('key', key);
  try {
    const response = await fetchImpl(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${params}`, {
      headers: { Accept: 'application/json' },
      // Lighthouse runs take 10-60 s; leave room within the function limit.
      signal: AbortSignal.timeout(80_000),
    });
    const data = (await response.json().catch(() => ({}))) as PsiResponse;
    return parsePageSpeed(data, response.status);
  } catch (error) {
    const timedOut = error instanceof Error && /timeout|abort/i.test(error.name + error.message);
    return failed(timedOut ? 'PageSpeed Insights did not answer within 80 seconds. Try again.' : error instanceof Error ? error.message : 'PageSpeed API failed', 'api');
  }
}
