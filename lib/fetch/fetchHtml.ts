import { URL } from 'url';
import { reserveOutboundRequest } from '../security/requestBudget';
import tls from 'tls';
import net from 'net';
import type { IncomingHttpHeaders } from 'http';
import type { FetchResult, SiteTreeData, SiteTreeNode } from '../audit/types';
import { requestUrl } from './request';
import { assertSafeUrl, isPublicIp, privateHostsAllowed, safeLookup } from '../security/netguard';
import { ROBOTS_MAX_BYTES } from '../checks/robots';

// --------------------
// Core Fetch
// --------------------

export async function fetchHtml(url: string, timeout = 15000): Promise<FetchResult> {
  const result = await requestUrl({ url, timeout, method: 'GET', readBody: true });
  return {
    html: result.body || '',
    status: result.status,
    finalUrl: result.finalUrl,
    headers: result.headers,
  };
}

export function validateUrl(url: string): { valid: boolean; error?: string } {
  try {
    assertSafeUrl(url);
    return { valid: true };
  } catch (e) {
    return { valid: false, error: e instanceof Error ? e.message : 'Invalid URL' };
  }
}

// --------------------
// robots.txt
// --------------------

/**
 * found: rules to apply. missing: 404/410 (no rules, everything allowed).
 * invalid: 200 with an HTML page (soft 404; Google finds no rules, so everything is allowed).
 * server-error: 5xx; Google treats the whole site as disallowed while this lasts.
 * unverified: blocked, rate-limited, timed out, or anything else we cannot interpret.
 */
export type RobotsState = 'found' | 'missing' | 'invalid' | 'server-error' | 'unverified';
export type TextFileResult = { state: 'found' | 'missing' | 'unverified'; content: string | null };
export interface RobotsFetchResult {
  state: RobotsState;
  content: string | null;
  status?: number;
  /** Larger than Google's 500 KiB limit; content holds the part Google reads. */
  truncated?: boolean;
  bytes?: number;
}

// Bot walls answer with 403 or 503 and a challenge page; that says nothing about what Googlebot gets.
const isChallenge = (headers: IncomingHttpHeaders, body: string) =>
  !!headers['cf-mitigated'] || /captcha|challenge-platform|cf-chl|just a moment|attention required|access denied/i.test(body.slice(0, 4000));

/** Fetch /robots.txt and classify the answer the way Google does (RFC 9309 section 2.3.1). */
export async function fetchRobotsTxt(baseUrl: string): Promise<RobotsFetchResult> {
  try {
    const res = await requestUrl({ url: new URL('/robots.txt', baseUrl).href, timeout: 8000, maxBodySize: 2 * 1024 * 1024 });
    const body = res.body ?? '';
    const status = res.status;
    if (status >= 200 && status < 300) {
      // Google ignores the Content-Type; an HTML page is what tells a missing file apart.
      if (/^\s*(<!doctype html|<html|<head|<body)/i.test(body)) return { state: 'invalid', content: null, status };
      const bytes = Buffer.byteLength(body);
      const truncated = bytes > ROBOTS_MAX_BYTES;
      return { state: 'found', content: truncated ? Buffer.from(body).subarray(0, ROBOTS_MAX_BYTES).toString('utf8') : body, status, truncated, bytes };
    }
    if (status === 404 || status === 410) return { state: 'missing', content: null, status };
    if (status >= 500 && status < 600 && status !== 503 && !isChallenge(res.headers, body)) return { state: 'server-error', content: null, status };
    if (status === 503 && !isChallenge(res.headers, body)) return { state: 'server-error', content: null, status };
    return { state: 'unverified', content: null, status };
  } catch {
    return { state: 'unverified', content: null };
  }
}

// --------------------
// llms.txt
// --------------------

export interface LlmsFetchResult {
  found: boolean;
  state: TextFileResult['state'];
  /** Up to 300 KB, enough to validate. */
  content?: string;
  contentType?: string;
  /** The server answered 200 with an HTML page (soft 404). */
  softMissing?: boolean;
  /** /llms-full.txt exists too. */
  fullTxt?: boolean | null;
}

const looksLikeHtml = (body: string) => /^\s*(<!doctype html|<html|<head|<body|<\?xml)/i.test(body);

export async function checkLlmsTxt(baseUrl: string): Promise<LlmsFetchResult> {
  try {
    const parsed = new URL(baseUrl);
    const root = `${parsed.protocol}//${parsed.host}`;
    // The audited origin only: an http file is no proof of an https one.
    const [res, full] = await Promise.all([
      requestUrl({ url: `${root}/llms.txt`, timeout: 10000, readBody: true, maxBodySize: 2 * 1024 * 1024 }),
      requestUrl({ url: `${root}/llms-full.txt`, method: 'HEAD', timeout: 8000, readBody: false }).catch(() => null),
    ]);
    const fullTxt = full ? (full.status >= 200 && full.status < 300 && !/html/i.test(String(full.headers['content-type'] || '')) ? true : full.status === 404 || full.status === 410 ? false : null) : null;
    const body = res.body ?? '';
    const contentType = String(res.headers['content-type'] || '') || undefined;
    if (res.status === 200 && body.trim().length > 0) {
      if (looksLikeHtml(body)) return { found: false, state: 'missing', softMissing: true, contentType, fullTxt };
      return { found: true, state: 'found', content: body.slice(0, 300000), contentType, fullTxt };
    }
    if (res.status === 404 || res.status === 410) return { found: false, state: 'missing', fullTxt };
    return { found: false, state: 'unverified', fullTxt };
  } catch {
    return { found: false, state: 'unverified' };
  }
}

// --------------------
// Link checks (one pass per link)
// --------------------

export interface LinkCheck {
  href: string;
  text: string;
  /** HTTP status of the first response (0 = no response). */
  status: number;
  /** Redirect target when status is 3xx. */
  location?: string;
  /** 'ok' | 'redirect' | 'broken' | 'unverified' (blocked, rate-limited, timeout, ...). */
  state: 'ok' | 'redirect' | 'broken' | 'unverified';
  error?: string;
}

/**
 * Check links once each: HEAD without following redirects, GET when HEAD is
 * not supported. 404/410/5xx (except 503) and DNS failures count as broken;
 * 401/403/429/503, anti-bot codes and timeouts count as unverified.
 */
export async function checkLinks(links: { href: string; text: string }[], concurrency = 5): Promise<LinkCheck[]> {
  const results: LinkCheck[] = [];
  const checkOne = async (link: { href: string; text: string }): Promise<LinkCheck> => {
    const base = { href: link.href, text: link.text };
    try {
      let res = await requestUrl({ url: link.href, method: 'HEAD', timeout: 8000, followRedirects: false, readBody: false });
      // Many servers and SPAs answer HEAD wrongly (404/405/403...), so confirm failures with GET.
      if (res.status >= 400) {
        res = await requestUrl({ url: link.href, method: 'GET', timeout: 10000, followRedirects: false, readBody: false });
      }
      const s = res.status;
      if ([301, 302, 303, 307, 308].includes(s) && res.headers.location) {
        const loc = res.headers.location || '';
        let location = loc;
        try {
          location = new URL(loc, link.href).href;
        } catch {
          /* keep raw */
        }
        return { ...base, status: s, location, state: 'redirect' };
      }
      if (s === 404 || s === 410) return { ...base, status: s, state: 'broken' };
      if (s >= 200 && s < 300) return { ...base, status: s, state: 'ok' };
      return { ...base, status: s, state: 'unverified', error: `HTTP ${s}` };
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Connection error';
      // DNS name gone or nothing listening: broken. Timeouts and resets: could be a slow or protective server.
      const broken = false;
      if (/Blocked/i.test(msg)) return { ...base, status: 0, state: 'unverified', error: msg };
      return { ...base, status: 0, state: broken ? 'broken' : 'unverified', error: msg };
    }
  };
  for (let i = 0; i < links.length; i += concurrency) {
    results.push(...(await Promise.all(links.slice(i, i + concurrency).map(checkOne))));
  }
  return results;
}

// --------------------
// Security headers (from the page's own response)
// --------------------

/** What each security header does and a typical value, for the report. */
export const SECURITY_HEADER_INFO: Record<string, { does: string; example: string }> = {
  'Content-Security-Policy': { does: 'Limits where scripts, styles and frames may load from, which blocks most injected scripts (XSS).', example: "default-src 'self'; frame-ancestors 'self' (start with Content-Security-Policy-Report-Only to test)" },
  'Strict-Transport-Security': { does: 'Tells browsers to use HTTPS only, so no one can downgrade a visit to HTTP.', example: 'max-age=31536000; includeSubDomains' },
  'X-Content-Type-Options': { does: 'Stops browsers from guessing file types, which can turn an upload into a script.', example: 'nosniff' },
  'X-Frame-Options': { does: 'Stops other sites from showing this page in a frame (clickjacking). CSP frame-ancestors does the same.', example: 'SAMEORIGIN' },
  'Referrer-Policy': { does: 'Controls how much of the URL is sent to other sites when a visitor follows a link.', example: 'strict-origin-when-cross-origin' },
  'Permissions-Policy': { does: 'Turns off browser features the site does not use (camera, microphone, location).', example: 'camera=(), microphone=(), geolocation=()' },
};

const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': 'Content-Security-Policy',
  'strict-transport-security': 'Strict-Transport-Security',
  'x-content-type-options': 'X-Content-Type-Options',
  'x-frame-options': 'X-Frame-Options',
  'referrer-policy': 'Referrer-Policy',
  'permissions-policy': 'Permissions-Policy',
};

export function securityHeadersFrom(headers: IncomingHttpHeaders, isHttps: boolean): {
  headers: Record<string, string | null>;
  score: number;
  issues: string[];
} {
  const found: Record<string, string | null> = {};
  const issues: string[] = [];
  const csp = String(headers['content-security-policy'] || '');
  for (const [lower, display] of Object.entries(SECURITY_HEADERS)) {
    const raw = headers[lower];
    const value = Array.isArray(raw) ? raw.join(', ') : raw || null;
    found[display] = value;
    if (value) continue;
    if (lower === 'strict-transport-security' && !isHttps) continue;
    // CSP frame-ancestors replaces X-Frame-Options.
    if (lower === 'x-frame-options' && /frame-ancestors/i.test(csp)) continue;
    issues.push(`Missing ${display}`);
  }
  const applicable = Object.keys(SECURITY_HEADERS).length - (isHttps ? 0 : 1);
  const score = Math.round(((applicable - issues.length) / applicable) * 100);
  return { headers: found, score, issues };
}

export const LARGE_IMAGE_BYTES = 500 * 1024;

/** File size from response headers: Content-Length, or the total in Content-Range of a ranged answer. */
function sizeFromHeaders(headers: IncomingHttpHeaders): number | null {
  const range = String(headers['content-range'] || '').match(/\/(\d+)\s*$/);
  if (range) return Number(range[1]);
  const len = Number(headers['content-length']);
  return Number.isFinite(len) && headers['content-length'] !== undefined ? len : null;
}

export async function checkImageSize(
  images: { src: string; alt: string }[],
  concurrency = 6
): Promise<{
  checked: number;
  largeCount: number;
  oldFormatCount: number;
  largeList: { src: string; size: string; type: string | null }[];
  oldFormatList: { src: string; type: string | null }[];
  sizes: { src: string; bytes: number; type: string | null }[];
  candidates: number;
}> {
  const sizes: { src: string; bytes: number; type: string | null }[] = [];
  const oldFormats = ['image/jpeg', 'image/png', 'image/gif', 'image/bmp'];
  // Converting icons and flags gains nothing measurable.
  const OLD_FORMAT_MIN_BYTES = 10 * 1024;
  const unique = [...new Map(images.map((img) => [img.src, img])).values()];

  for (let i = 0; i < unique.length; i += concurrency) {
    await Promise.all(
      unique.slice(i, i + concurrency).map(async (img) => {
        try {
          let res = await requestUrl({ url: img.src, method: 'HEAD', timeout: 5000, readBody: false });
          let bytes = res.status === 200 ? sizeFromHeaders(res.headers) : null;
          // Some servers and CDNs send no length for HEAD: ask for one byte and read the total from Content-Range.
          if (bytes === null && (res.status === 200 || res.status === 405 || res.status === 403)) {
            res = await requestUrl({ url: img.src, method: 'GET', timeout: 5000, readBody: false, headers: { Range: 'bytes=0-0' } });
            bytes = res.status === 206 || res.status === 200 ? sizeFromHeaders(res.headers) : null;
          }
          const type = String(res.headers['content-type'] || '') || null;
          if (bytes !== null && (!type || /^image\//i.test(type))) sizes.push({ src: img.src, bytes, type });
        } catch {
          // Not measurable: left out, never counted as small.
        }
      })
    );
  }

  const large = sizes.filter((x) => x.bytes > LARGE_IMAGE_BYTES).sort((a, b) => b.bytes - a.bytes);
  const old = sizes.filter((x) => x.type && oldFormats.some((f) => x.type!.includes(f)) && x.bytes >= OLD_FORMAT_MIN_BYTES);
  return {
    checked: sizes.length,
    largeCount: large.length,
    oldFormatCount: old.length,
    largeList: large.slice(0, 20).map((x) => ({ src: x.src, size: `${Math.round(x.bytes / 1024)}KB`, type: x.type })),
    oldFormatList: old.slice(0, 20).map((x) => ({ src: x.src, type: x.type })),
    sizes,
    candidates: images.length,
  };
}

// --------------------
// SSL Certificate
// --------------------

export async function checkSSLCertificate(
  url: string
): Promise<{
  valid: boolean;
  issuer?: string;
  validFrom?: string;
  validTo?: string;
  daysUntilExpiry?: number;
  error?: string;
  /** True when the check itself could not run (timeout, network): not evidence of a bad certificate. */
  inconclusive?: boolean;
}> {
  try {
    const parsed = new URL(url);

    // Only check HTTPS URLs
    if (parsed.protocol !== 'https:') {
      return { valid: false, error: 'Not HTTPS' };
    }

    // Same SSRF rules as every other outbound request
    assertSafeUrl(parsed);
    const host = parsed.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && !privateHostsAllowed() && !isPublicIp(host)) {
      return { valid: false, error: 'Blocked: private or reserved address' };
    }

    const remaining = reserveOutboundRequest();
    return new Promise((resolve) => {
      const socket = tls.connect(
        {
          host,
          port: parseInt(parsed.port) || 443,
          servername: net.isIP(host) ? undefined : host,
          lookup: safeLookup as unknown as typeof import('dns').lookup,
          rejectUnauthorized: false, // We want to check even invalid certs
        },
        () => {
          try {
            const cert = socket.getPeerCertificate();
            const authorized = socket.authorized;

            socket.destroy();

            if (!cert || !cert.valid_to) {
              resolve({ valid: false, error: 'No certificate found' });
              return;
            }

            const validFrom = new Date(cert.valid_from);
            const validTo = new Date(cert.valid_to);
            const now = new Date();

            const daysUntilExpiry = Math.floor(
              (validTo.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
            );

            const isValid = authorized && now >= validFrom && now <= validTo;

            resolve({
              valid: isValid,
              issuer: [cert.issuer?.O, cert.issuer?.CN].flat().find(Boolean) || 'Unknown',
              validFrom: validFrom.toISOString().split('T')[0],
              validTo: validTo.toISOString().split('T')[0],
              daysUntilExpiry,
              error: !isValid && !authorized ? String(socket.authorizationError || 'Certificate not authorized') : undefined,
            });
          } catch (e) {
            socket.destroy();
            resolve({ valid: false, error: e instanceof Error ? e.message : 'Certificate error' });
          }
        }
      );

      const timer = setTimeout(() => {
        socket.destroy();
        resolve({ valid: false, inconclusive: true, error: 'Connection timeout' });
      }, Math.min(8000, remaining));
      socket.once('close', () => clearTimeout(timer));

      socket.on('error', (err) => {
        socket.destroy();
        // Connection succeeded but cert may still be valid
        if (err.message.includes('certificate')) {
          resolve({ valid: false, error: err.message });
        } else {
          resolve({ valid: false, inconclusive: true, error: `Connection error: ${err.message}` });
        }
      });
    });
  } catch (e) {
    return {
      valid: false,
      inconclusive: true,
      error: e instanceof Error ? e.message : 'Error',
    };
  }
}

// --------------------
// Host / protocol canonicalisation
// --------------------

const redirectTarget = (from: string, location: string | undefined): URL | null => {
  if (!location) return null;
  try {
    return new URL(location, from);
  } catch {
    return null;
  }
};

export async function checkWwwRedirect(baseUrl: string): Promise<{
  wwwRedirectsToNonWww: boolean;
  nonWwwRedirectsToWww: boolean;
  bothAccessible: boolean;
  preferredVersion: 'www' | 'non-www' | 'unknown';
  issue?: string;
}> {
  const unknown = { wwwRedirectsToNonWww: false, nonWwwRedirectsToWww: false, bothAccessible: false, preferredVersion: 'unknown' as const };
  try {
    const parsed = new URL(baseUrl);
    const host = parsed.hostname;
    // Only meaningful for a registrable domain plus optional www (not app.example.com).
    if (net.isIP(host.replace(/^\[|\]$/g, '')) || host.split('.').length > (host.startsWith('www.') ? 4 : 3)) return unknown;
    const wwwHost = host.startsWith('www.') ? host : `www.${host}`;
    const bareHost = host.startsWith('www.') ? host.slice(4) : host;
    const wwwUrl = `${parsed.protocol}//${wwwHost}/`;
    const bareUrl = `${parsed.protocol}//${bareHost}/`;

    const head = (url: string) => requestUrl({ url, method: 'HEAD', timeout: 8000, followRedirects: false, readBody: false }).catch(() => null);
    const [www, bare] = await Promise.all([head(wwwUrl), head(bareUrl)]);

    const wwwTarget = www && www.status >= 300 && www.status < 400 ? redirectTarget(wwwUrl, www.headers.location) : null;
    const bareTarget = bare && bare.status >= 300 && bare.status < 400 ? redirectTarget(bareUrl, bare.headers.location) : null;
    const wwwRedirectsToNonWww = wwwTarget?.hostname === bareHost;
    const nonWwwRedirectsToWww = bareTarget?.hostname === wwwHost;
    const wwwServes = !!www && www.status >= 200 && www.status < 300;
    const bareServes = !!bare && bare.status >= 200 && bare.status < 300;

    // Both serve content without redirecting: duplicate hosts. Unless one declares the other as canonical,
    // which we can't see from a HEAD request, so this stays a recommendation.
    const bothAccessible = wwwServes && bareServes;
    return {
      wwwRedirectsToNonWww,
      nonWwwRedirectsToWww,
      bothAccessible,
      preferredVersion: wwwRedirectsToNonWww ? 'non-www' : nonWwwRedirectsToWww ? 'www' : 'unknown',
      issue: bothAccessible ? `Both ${wwwHost} and ${bareHost} return 200 without redirecting to one another.` : undefined,
    };
  } catch {
    return unknown;
  }
}

export async function checkHttpsRedirect(baseUrl: string): Promise<{
  httpRedirectsToHttps: boolean;
  httpsAccessible: boolean;
  httpAccessible: boolean;
  issue?: string;
}> {
  try {
    const host = new URL(baseUrl).host;
    const httpUrl = `http://${host}/`;
    const res = await requestUrl({ url: httpUrl, method: 'HEAD', timeout: 8000, followRedirects: false, readBody: false }).catch(() => null);
    if (!res) return { httpRedirectsToHttps: false, httpsAccessible: true, httpAccessible: false };
    const target = res.status >= 300 && res.status < 400 ? redirectTarget(httpUrl, res.headers.location) : null;
    const httpRedirectsToHttps = target?.protocol === 'https:';
    const httpAccessible = res.status >= 200 && res.status < 300;
    return {
      httpRedirectsToHttps,
      httpsAccessible: true,
      httpAccessible,
      issue: httpAccessible ? 'The HTTP version returns content instead of redirecting to HTTPS.' : undefined,
    };
  } catch {
    return { httpRedirectsToHttps: false, httpsAccessible: false, httpAccessible: false };
  }
}

// --------------------
// Site tree (from sitemap URLs already loaded)
// --------------------

export function buildSiteTree(
  sitemapUrls: string[],
  currentPageUrl: string,
  isCurrentPage: (url: string) => boolean,
  maxUrls = 1000
): SiteTreeData {
  const current = new URL(currentPageUrl);
  const host = current.hostname.replace(/^www\./, '');
  const root: SiteTreeNode = { path: '/', fullUrl: `${current.protocol}//${current.host}/`, children: [], inSitemap: false };
  const shown = sitemapUrls.slice(0, maxUrls);

  for (const url of shown) {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      continue;
    }
    if (u.hostname.replace(/^www\./, '') !== host) continue;
    let node = root;
    let parts: string[];
    try {
      parts = decodeURIComponent(u.pathname).split('/').filter(Boolean);
    } catch {
      parts = u.pathname.split('/').filter(Boolean);
    }
    if (parts.length === 0) root.inSitemap = true;
    parts.forEach((part, i) => {
      let child = node.children.find((c) => c.path === part);
      if (!child) {
        child = { path: part, fullUrl: `${u.protocol}//${u.host}/${parts.slice(0, i + 1).join('/')}`, children: [], inSitemap: false };
        node.children.push(child);
      }
      node = child;
    });
    node.inSitemap = true;
    if (isCurrentPage(url)) node.isCurrentPage = true;
  }

  const sortTree = (n: SiteTreeNode) => {
    n.children.sort((a, b) => a.path.localeCompare(b.path));
    n.children.forEach(sortTree);
  };
  sortTree(root);

  const currentPagePath: string[] = [];
  const find = (n: SiteTreeNode, trail: string[]): boolean => {
    if (n.isCurrentPage) {
      currentPagePath.push(...trail, n.path);
      return true;
    }
    return n.children.some((c) => find(c, [...trail, n.path]));
  };
  find(root, []);

  return { tree: root, totalUrls: sitemapUrls.length, displayedUrls: shown.length, sitemapUrls: shown, currentPagePath, issues: [] };
}

// --------------------
// URL friendliness
// --------------------

export function analyzeUrlSeoFriendliness(url: string): {
  score: number;
  issues: { issue: string; severity: 'high' | 'medium' | 'low'; recommendation: string }[];
  details: {
    length: number;
    hasUnderscores: boolean;
    hasUppercase: boolean;
    hasSpecialChars: boolean;
    hasNumbers: boolean;
    depth: number;
    hasFileExtension: boolean;
    hasDuplicateSlashes: boolean;
    hasTrailingSlash: boolean;
  };
} {
  const issues: { issue: string; severity: 'high' | 'medium' | 'low'; recommendation: string }[] = [];
  let score = 100;

  try {
    const parsed = new URL(url);
    // Judge the readable path ("über-uns"), not its percent-encoding ("%C3%BCber-uns").
    let path = parsed.pathname;
    try {
      path = decodeURIComponent(parsed.pathname);
    } catch {
      /* keep raw */
    }
    const pathWithoutSlash = path.replace(/^\/|\/$/g, '');

    const details = {
      length: path.length,
      hasUnderscores: path.includes('_'),
      hasUppercase: /\p{Lu}/u.test(path),
      // Letters of any alphabet are fine (Google shows them decoded); flag spaces, quotes, brackets etc.
      hasSpecialChars: /[^\p{L}\p{N}\-\/_.~]/u.test(path),
      hasNumbers: /\d/.test(path),
      depth: pathWithoutSlash ? pathWithoutSlash.split('/').length : 0,
      hasFileExtension: /\.(html|htm|php|asp|aspx|jsp)$/i.test(path),
      hasDuplicateSlashes: /\/\/+/.test(path),
      hasTrailingSlash: path.length > 1 && path.endsWith('/')
    };

    // Check URL length (path only)
    if (path.length > 100) {
      issues.push({
        issue: `URL path too long (${path.length} chars)`,
        severity: 'high',
        recommendation: 'Keep URL path under 100 characters. Use shorter, descriptive words.'
      });
      score -= 20;
    } else if (path.length > 75) {
      issues.push({
        issue: `URL path is long (${path.length} chars)`,
        severity: 'medium',
        recommendation: 'Consider shortening URL path to under 75 characters.'
      });
      score -= 10;
    }

    // Check for underscores (should use hyphens)
    if (details.hasUnderscores) {
      issues.push({
        issue: 'URL contains underscores (_)',
        severity: 'medium',
        recommendation: 'Use hyphens (-) instead of underscores (_). Google treats hyphens as word separators.'
      });
      score -= 15;
    }

    // Check for uppercase letters
    if (details.hasUppercase) {
      issues.push({
        issue: 'URL contains uppercase letters',
        severity: 'medium',
        recommendation: 'Use lowercase letters only. URLs are case-sensitive and uppercase can cause duplicate content issues.'
      });
      score -= 10;
    }

    // Check for special characters (excluding normal URL chars)
    if (details.hasSpecialChars) {
      issues.push({
        issue: 'URL contains special characters',
        severity: 'high',
        recommendation: 'Avoid special characters in URLs. Use only letters, numbers, and hyphens.'
      });
      score -= 20;
    }

    // Check URL depth
    if (details.depth > 4) {
      issues.push({
        issue: `URL depth too deep (${details.depth} levels)`,
        severity: 'medium',
        recommendation: 'Keep URL structure shallow (3-4 levels max). Deep URLs are harder to crawl and rank.'
      });
      score -= 10;
    }

    // Check for file extensions
    if (details.hasFileExtension) {
      issues.push({
        issue: 'URL has file extension (.html, .php, etc.)',
        severity: 'low',
        recommendation: 'Consider removing file extensions for cleaner URLs.'
      });
      score -= 5;
    }

    // Check for duplicate slashes
    if (details.hasDuplicateSlashes) {
      issues.push({
        issue: 'URL contains duplicate slashes (//)',
        severity: 'high',
        recommendation: 'Remove duplicate slashes. They can cause duplicate content and crawling issues.'
      });
      score -= 15;
    }

    return { score: Math.max(0, score), issues, details };
  } catch {
    return {
      score: 0,
      issues: [{ issue: 'Invalid URL format', severity: 'high', recommendation: 'Fix URL format' }],
      details: {
        length: 0,
        hasUnderscores: false,
        hasUppercase: false,
        hasSpecialChars: false,
        hasNumbers: false,
        depth: 0,
        hasFileExtension: false,
        hasDuplicateSlashes: false,
        hasTrailingSlash: false
      }
    };
  }
}


