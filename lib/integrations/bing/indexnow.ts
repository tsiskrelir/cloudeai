// lib/integrations/bing/indexnow.ts
//
// IndexNow diagnostics only: checks the key and its key file the way a search
// engine would (https://www.indexnow.org/documentation). Nothing is submitted.
import { requestUrl } from '../../fetch/request';

export interface IndexNowCheck {
  key: string; keyFormatOk: boolean; keyFileUrl: string;
  status: number | null; finalUrl: string | null; contentType: string | null; body: string | null;
  matches: boolean; problems: string[]; scope: string;
}

export const INDEXNOW_KEY = /^[a-zA-Z0-9-]{8,128}$/;

type Fetcher = typeof requestUrl;

export async function checkIndexNowKey(site: string, key: string, keyLocation?: string | null, fetcher: Fetcher = requestUrl): Promise<IndexNowCheck> {
  const origin = new URL(site).origin;
  const problems: string[] = [];
  const keyFormatOk = INDEXNOW_KEY.test(key);
  if (!keyFormatOk) problems.push('The key must be 8–128 characters of a–z, A–Z, 0–9 and dashes.');
  let keyFileUrl = `${origin}/${key}.txt`;
  if (keyLocation) {
    try {
      const u = new URL(keyLocation, origin);
      if (u.origin !== origin) problems.push('keyLocation must be on the same host as the site.');
      else keyFileUrl = u.href;
    } catch { problems.push('keyLocation is not a valid URL.'); }
  }
  const scope = keyFileUrl.slice(0, keyFileUrl.lastIndexOf('/') + 1);
  if (scope !== `${origin}/`) problems.push(`A key file outside the root only covers URLs under ${scope}.`);
  const out: IndexNowCheck = { key, keyFormatOk, keyFileUrl, status: null, finalUrl: null, contentType: null, body: null, matches: false, problems, scope };
  if (!keyFormatOk) return out;
  try {
    const r = await fetcher({ url: keyFileUrl, method: 'GET', readBody: true, timeout: 10_000 });
    out.status = r.status; out.finalUrl = r.finalUrl;
    const ct = r.headers['content-type'];
    out.contentType = (Array.isArray(ct) ? ct[0] : ct) ?? null;
    out.body = (r.body ?? '').slice(0, 300);
    out.matches = r.status === 200 && (r.body ?? '').replace(/^\uFEFF/, '').trim() === key;
    if (r.status !== 200) problems.push(`The key file answers HTTP ${r.status}; search engines need 200.`);
    else if (!out.matches) problems.push('The key file does not contain exactly the key (UTF-8 text, nothing else).');
    if (r.finalUrl && new URL(r.finalUrl).href !== keyFileUrl) problems.push(`The key file redirects to ${r.finalUrl}; serve it directly.`);
    if (out.contentType && !/text\/plain/i.test(out.contentType)) problems.push(`The key file is served as ${out.contentType}; text/plain is expected.`);
  } catch (e) {
    problems.push(`The key file could not be fetched: ${e instanceof Error ? e.message : 'error'}`);
  }
  return out;
}
