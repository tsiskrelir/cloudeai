// lib/integrations/providerTypes.ts
//
// One result shape for every external provider, so the interface can always
// say why data is missing. A missing or unauthorised integration is never an
// error of the website and never lowers its health score.

export type ProviderId =
  | 'google-search-console' | 'google-analytics' | 'bing-webmaster'
  | 'dataforseo' | 'serpapi' | 'ahrefs' | 'semrush' | 'majestic' | 'csv-import';

export type ProviderState =
  | 'success'                  // data as asked
  | 'not_connected'            // no connection for this workspace / provider
  | 'not_authorised'           // connected, but no access to a property covering the site, or the grant was revoked
  | 'unsupported'              // the provider cannot answer this question
  | 'quota_exhausted'          // our budget or the provider's quota is used up
  | 'temporarily_unavailable'  // provider down, rate limited, timeout
  | 'partial'                  // some data (e.g. sampled, truncated, some requests failed)
  | 'stale'                    // cached data older than wanted, shown with its date
  | 'error';                   // anything else

/**
 * Why a Google request gave no data, finer than the state: the interface
 * names each case differently (none of them is a problem of the website).
 */
export type ProviderReason =
  | 'property_inaccessible'  // the grant works, but the account cannot read this property
  | 'permission_denied'      // the read-only scope was not granted
  | 'grant_revoked'          // the refresh token was revoked or has expired
  | 'api_disabled'           // the API is switched off in the tool's Google Cloud project (operator's setup)
  | 'no_data';               // the property has no performance data for the range

export interface ProviderResult<T> {
  provider: ProviderId;
  state: ProviderState;
  reason?: ProviderReason;
  data: T | null;
  /** Shown to the user; never contains secrets. */
  message?: string;
  property?: string | null;
  fetchedAt?: string;
  /** Why the data is partial or stale. */
  note?: string;
}

export const PROVIDER_NAME: Record<ProviderId, string> = {
  'google-search-console': 'Google Search Console', 'google-analytics': 'Google Analytics 4', 'bing-webmaster': 'Bing Webmaster Tools',
  dataforseo: 'DataForSEO', serpapi: 'SerpApi', ahrefs: 'Ahrefs', semrush: 'Semrush', majestic: 'Majestic', 'csv-import': 'CSV import',
};

/** Exact wording required when Search Console has no property for the site. */
export const GSC_UNAVAILABLE = 'Google Search Console data is unavailable. Your connected Google account does not have access to a verified Search Console property covering this website. Public technical SEO analysis remains available.';
export const GA4_UNAVAILABLE = 'Google Analytics data is unavailable. Your connected account has no Google Analytics 4 property with a web stream for this website. Public technical SEO analysis remains available.';
export const BING_UNAVAILABLE = 'Bing Webmaster Tools data is unavailable. Your connected account has no verified Bing Webmaster Tools site covering this website. Public technical SEO analysis remains available.';

export const NOT_CONNECTED: Record<string, string> = {
  'google-search-console': 'Search Console is not connected. Connect a Google account that has access to this site’s Search Console property.',
  'google-analytics': 'Google Analytics is not connected. Connect a Google account with access to this site’s GA4 property.',
  'bing-webmaster': 'Bing Webmaster Tools is not connected. Add an API key from your Bing Webmaster Tools account.',
  dataforseo: 'DataForSEO is not linked to this project. Add your DataForSEO API login and link it, or import a backlink export as CSV.',
  serpapi: 'No rank-tracking provider is linked to this project. Add a SerpApi key or DataForSEO login and link it.',
};

export const ok = <T>(provider: ProviderId, data: T, extra: Partial<ProviderResult<T>> = {}): ProviderResult<T> => ({ provider, state: 'success', data, fetchedAt: new Date().toISOString(), ...extra });
export const fail = <T>(provider: ProviderId, state: Exclude<ProviderState, 'success'>, message: string, extra: Partial<ProviderResult<T>> = {}): ProviderResult<T> => ({ provider, state, data: null, message, ...extra });

/** An error that carries the state it maps to. */
/** Removes credentials that a message might quote (a URL with its query, an Authorization header). */
export function redactSecrets(message: string): string {
  return message
    .replace(/([?&](?:api_?key|apikey|key|access_token|refresh_token|token|password|client_secret)=)[^&\s"'<>]+/gi, '$1[redacted]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, '$1 [redacted]')
    .replace(/\bya29\.[A-Za-z0-9._-]+/g, '[redacted]').replace(/\b1\/\/[A-Za-z0-9._-]{20,}/g, '[redacted]');
}

export class ProviderError extends Error {
  constructor(readonly state: Exclude<ProviderState, 'success'>, message: string, readonly status = 0, readonly reason?: ProviderReason) { super(redactSecrets(message)); }
}

/** The user's grant itself is gone (revoked, expired, password changed): the connection must be made again. */
export class GrantRevokedError extends ProviderError {
  constructor(message = 'The grant is no longer valid. The person who connected the account has to connect it again.') { super('not_authorised', message, 0, 'grant_revoked'); }
}

export function toResult<T>(provider: ProviderId, e: unknown, property?: string | null): ProviderResult<T> {
  if (e instanceof ProviderError) return fail(provider, e.state, e.message, { property, ...(e.reason ? { reason: e.reason } : {}) });
  return fail(provider, 'error', e instanceof Error ? redactSecrets(e.message).slice(0, 300) : 'Request failed', { property });
}
