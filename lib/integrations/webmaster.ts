// lib/integrations/webmaster.ts
//
// Extension point for index status from the site owner's own accounts:
// Google Search Console (URL Inspection API) and Bing Webmaster Tools.
// Not implemented in this release: nothing here calls either service, and the
// app works without them. Credentials, when added, belong on the server only
// (environment variables or a secrets store), are read-only in scope, and must
// never appear in reports, logs or exports. See docs/INTEGRATIONS.md.

/** Environment variables (process.env, or a plain object in tests). */
type Env = Record<string, string | undefined>;

export type WebmasterSource = 'google-search-console' | 'bing-webmaster-tools';

/** What an inspection would return, normalised across both services. */
export interface IndexInspection {
  url: string;
  source: WebmasterSource;
  /** As the service reports it, e.g. "Submitted and indexed", "Crawled - currently not indexed". */
  coverageState: string;
  indexed: boolean | null;
  googleCanonical?: string | null;
  userCanonical?: string | null;
  lastCrawl?: string | null;
  robotsTxtState?: string | null;
  inspectedAt: string;
}

export interface WebmasterProvider {
  readonly source: WebmasterSource;
  /** Whether the server has what it needs to call the service. */
  configured(env?: Env): boolean;
  /** Read-only inspection of one URL of a verified property. */
  inspect(url: string): Promise<IndexInspection>;
}

/** The environment variables each integration would read (names only). */
export const WEBMASTER_ENV: Record<WebmasterSource, string[]> = {
  'google-search-console': ['GSC_SERVICE_ACCOUNT_JSON', 'GSC_PROPERTY'],
  'bing-webmaster-tools': ['BING_WEBMASTER_API_KEY', 'BING_WEBMASTER_SITE'],
};

/** Status for the health endpoint: never a value, only whether variables are present. */
export function webmasterStatus(env: Env = process.env): Record<WebmasterSource, { implemented: false; variablesPresent: boolean }> {
  const present = (names: string[]) => names.every((n) => !!(env[n] || '').trim());
  return {
    'google-search-console': { implemented: false, variablesPresent: present(WEBMASTER_ENV['google-search-console']) },
    'bing-webmaster-tools': { implemented: false, variablesPresent: present(WEBMASTER_ENV['bing-webmaster-tools']) },
  };
}
