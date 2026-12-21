// lib/audit/analyzers/url.ts
import type { UrlStructureData } from '../types';


export function analyzeUrlStructure(sourceUrl: string): UrlStructureData {
  const issues: string[] = [];
  let parsed: URL;

  try {
    parsed = new URL(sourceUrl);
  } catch {
    return { url: sourceUrl, length: sourceUrl.length, isOptimal: false, hasQueryParams: false, queryParamCount: 0, isDynamic: false, hasUnderscores: false, hasUppercase: false, depth: 0, hasTrailingSlash: false, hasFileExtension: false, issues: ['Invalid URL format'] };
  }

  // Judge the URL people and search engines see: "über-uns", not "%C3%BCber-uns".
  let path = parsed.pathname;
  try {
    path = decodeURIComponent(parsed.pathname);
  } catch {
    /* malformed escape: keep raw */
  }
  const displayUrl = `${parsed.protocol}//${parsed.host}${path}${parsed.search}`;
  const length = displayUrl.length;
  const hasQueryParams = parsed.search.length > 0;
  const queryParamCount = Array.from(parsed.searchParams).length;
  // Session IDs in URLs create endless duplicates; ordinary parameters like ?page=2 are fine.
  const isDynamic = /[?&;](sid|sessionid|session_id|phpsessid|jsessionid|aspsessionid\w*|cfid|cftoken)=/i.test(sourceUrl);
  const hasUnderscores = path.includes('_');
  const hasUppercase = /\p{Lu}/u.test(path);
  const depth = path.split('/').filter(s => s).length;
  const hasTrailingSlash = path.endsWith('/') && path !== '/';
  const hasFileExtension = /\.(html|htm|php|asp|aspx|jsp)$/i.test(path);

  if (length > 100) issues.push('URL too long (>100 chars)');
  else if (length > 75) issues.push('URL length suboptimal (>75 chars)');
  if (hasQueryParams && queryParamCount > 3) issues.push('Too many query parameters');
  if (isDynamic) issues.push('URL contains a session ID');
  if (hasUnderscores) issues.push('Use hyphens instead of underscores');
  if (hasUppercase) issues.push('URL contains uppercase letters');
  if (depth > 4) issues.push('URL too deep (>4 levels)');
  if (hasFileExtension) issues.push('URL has file extension (consider clean URLs)');

  return {
    url: sourceUrl, length, isOptimal: length <= 75 && !hasQueryParams && !hasUnderscores && !hasUppercase && depth <= 4,
    hasQueryParams, queryParamCount, isDynamic, hasUnderscores, hasUppercase, depth, hasTrailingSlash, hasFileExtension, issues
  };
}
