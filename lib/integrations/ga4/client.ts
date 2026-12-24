// lib/integrations/ga4/client.ts — Google Analytics 4 Admin and Data API (read only).
import { googleApi, type Fetcher } from '../google/http';
import { ProviderError } from '../providerTypes';

export interface Ga4Property { property: string; displayName: string; account: string; webStreams: { uri: string; measurementId: string }[] }

/** GA4 properties the account can read, with their web streams (to match the site). */
export async function listProperties(fetcher: Fetcher, token: string, maxProperties = 50): Promise<Ga4Property[]> {
  const out: Ga4Property[] = [];
  let pageToken = '';
  do {
    const data = await googleApi<{ accountSummaries?: { displayName?: string; propertySummaries?: { property: string; displayName?: string; propertyType?: string }[] }[]; nextPageToken?: string }>(
      fetcher, `https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`, token);
    for (const a of data.accountSummaries ?? []) for (const p of a.propertySummaries ?? []) {
      if (p.propertyType && p.propertyType !== 'PROPERTY_TYPE_ORDINARY') continue;
      out.push({ property: p.property, displayName: p.displayName ?? p.property, account: a.displayName ?? '', webStreams: [] });
    }
    pageToken = data.nextPageToken ?? '';
  } while (pageToken && out.length < maxProperties);
  for (const p of out.slice(0, maxProperties)) {
    try {
      const s = await googleApi<{ dataStreams?: { type?: string; webStreamData?: { defaultUri?: string; measurementId?: string } }[] }>(fetcher, `https://analyticsadmin.googleapis.com/v1beta/${p.property}/dataStreams?pageSize=50`, token);
      p.webStreams = (s.dataStreams ?? []).filter((d) => d.type === 'WEB_DATA_STREAM' && d.webStreamData?.defaultUri).map((d) => ({ uri: d.webStreamData!.defaultUri!, measurementId: d.webStreamData!.measurementId ?? '' }));
    } catch (e) {
      if (e instanceof ProviderError && e.state === 'quota_exhausted') throw e;
      // A property whose streams cannot be read is listed without them.
    }
  }
  return out.slice(0, maxProperties);
}

/** The property whose web stream is this site (host without www). */
export function matchProperty(siteUrl: string, props: Ga4Property[]): Ga4Property | null {
  const host = (u: string) => { try { return new URL(/^https?:/i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
  const h = host(siteUrl);
  return props.find((p) => p.webStreams.some((s) => host(s.uri) === h)) ?? null;
}

export interface Ga4Row { dims: string[]; sessions: number; engaged: number; keyEvents: number; revenue: number }

/** runReport with paging; metric values come back as strings. */
export async function runReport(fetcher: Fetcher, token: string, property: string, q: { startDate: string; endDate: string; dimensions: string[]; maxRows?: number }, onRequest?: () => Promise<void>): Promise<{ rows: Ga4Row[]; truncated: boolean; sampled: boolean }> {
  const max = q.maxRows ?? 100_000;
  const rows: Ga4Row[] = [];
  let sampled = false;
  for (let offset = 0; offset < max; offset += 25_000) {
    await onRequest?.();
    const data = await googleApi<{ rows?: { dimensionValues: { value: string }[]; metricValues: { value: string }[] }[]; rowCount?: number; metadata?: { samplingMetadatas?: unknown[]; dataLossFromOtherRow?: boolean } }>(
      fetcher, `https://analyticsdata.googleapis.com/v1beta/${property}:runReport`, token, {
        dateRanges: [{ startDate: q.startDate, endDate: q.endDate }],
        dimensions: q.dimensions.map((name) => ({ name })),
        metrics: [{ name: 'sessions' }, { name: 'engagedSessions' }, { name: 'keyEvents' }, { name: 'totalRevenue' }],
        limit: Math.min(25_000, max - offset), offset, keepEmptyRows: false,
      });
    if (data.metadata?.samplingMetadatas?.length || data.metadata?.dataLossFromOtherRow) sampled = true;
    for (const r of data.rows ?? []) {
      const m = r.metricValues.map((v) => Number(v.value) || 0);
      rows.push({ dims: r.dimensionValues.map((d) => d.value), sessions: m[0], engaged: m[1], keyEvents: m[2], revenue: m[3] });
    }
    if ((data.rows?.length ?? 0) < 25_000 || rows.length >= (data.rowCount ?? 0)) return { rows, truncated: false, sampled };
  }
  return { rows, truncated: true, sampled };
}
