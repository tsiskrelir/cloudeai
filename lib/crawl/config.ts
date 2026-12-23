// lib/crawl/config.ts
// Parses the fetch settings sent to the crawl API. Anything unknown falls back to a safe default.
import type { CrawlAuth, FetchConfig, UserAgentPreset } from './types';
import { checkAuth } from './fetchPage';

const PRESETS: UserAgentPreset[] = ['chrome-mobile', 'chrome-desktop', 'googlebot-smartphone', 'googlebot-desktop', 'bingbot-desktop', 'bingbot-smartphone', 'custom'];
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);

export function parseFetchConfig(raw: unknown): { config: FetchConfig; error?: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const config: FetchConfig = {
    userAgent: PRESETS.includes(r.userAgent as UserAgentPreset) ? (r.userAgent as UserAgentPreset) : 'chrome-mobile',
    customUserAgent: str(r.customUserAgent, 300),
    render: r.render === 'js' ? 'js' : 'html',
    includeHtml: r.includeHtml === true,
    authorised: r.authorised === true,
  };
  const a = r.auth as Record<string, unknown> | undefined;
  if (config.authorised && a && typeof a === 'object' && ['basic', 'header', 'cookie'].includes(String(a.kind))) {
    const auth: CrawlAuth = {
      host: (str(a.host, 260) || '').trim().toLowerCase(),
      kind: a.kind as CrawlAuth['kind'],
      user: str(a.user, 200), password: str(a.password, 500), name: str(a.name, 64), value: str(a.value, 4000),
    };
    const problem = checkAuth(auth);
    if (problem) return { config, error: problem };
    config.auth = auth;
  }
  return { config };
}
