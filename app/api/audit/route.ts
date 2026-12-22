// app/api/audit/route.ts

import { NextRequest, NextResponse } from 'next/server';
import { runAudit, calculateScore } from '@/lib/audit/runAudit';
import type { AuditIssue, AuditResult } from '@/lib/audit/types';
import {
  fetchHtml,
  fetchRobotsTxt,
  checkLlmsTxt,
  checkLinks,
  checkSSLCertificate,
  securityHeadersFrom,
  checkImageSize,
  checkWwwRedirect,
  checkHttpsRedirect,
  analyzeUrlSeoFriendliness,
  buildSiteTree,
  type LinkCheck,
} from '@/lib/fetch/fetchHtml';
import { loadSitemaps, sitemapContains, validateSitemapSample, normalizeForMatch } from '@/lib/fetch/sitemap';
import { parseRobotsTxt } from '@/lib/checks/robots';
import { checkHreflangCluster, codesForPage } from '@/lib/fetch/hreflangCluster';
import { hreflangClusterIssues } from '@/lib/audit/hreflangIssues';
import { requestUrl } from '@/lib/fetch/request';
import { assertPublicDestination } from '@/lib/security/netguard';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { signResult } from '@/lib/security/signature';

const MAX_HTML_SIZE = 10 * 1024 * 1024; // 10MB max HTML payload
const MAX_BODY_SIZE = MAX_HTML_SIZE + 64 * 1024;

type Severity = AuditIssue['severity'];

const issue = (id: string, severity: Severity, category: string, text: string, location: string, fix: string, details: string): AuditIssue => ({
  id, severity, category, issue: text, location, fix, details,
});

const settled = <T,>(r: PromiseSettledResult<T>): T | null => (r.status === 'fulfilled' ? r.value : null);

export async function POST(request: NextRequest) {
  try {
    const limited = await rateLimit(request, 'audit', 20);
    if (limited) return limited;

    let body: { url?: unknown; html?: unknown };
    try {
      body = await readJsonBody(request, MAX_BODY_SIZE);
    } catch (e) {
      if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }
    const url = typeof body?.url === 'string' ? body.url.trim() : '';
    const providedHtml = typeof body?.html === 'string' ? body.html : '';

    if (!url && !providedHtml) {
      return NextResponse.json({ error: 'URL or HTML is required' }, { status: 400 });
    }

    let result: AuditResult;

    if (providedHtml) {
      const canonical = providedHtml.match(/<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']/i);
      const ogUrl = providedHtml.match(/<meta[^>]*property=["']og:url["'][^>]*content=["']([^"']+)["']/i);
      const finalUrl = canonical?.[1] || ogUrl?.[1] || url || 'pasted-html';
      result = await runAudit(providedHtml, finalUrl);
      result.fetchMethod = 'html';
    } else {
      try {
        await assertPublicDestination(url);
      } catch (e) {
        return NextResponse.json({ error: e instanceof Error ? e.message : 'Invalid URL' }, { status: 400 });
      }

      let page;
      try {
        page = await fetchHtml(url);
      } catch (e) {
        return NextResponse.json({ error: `URL could not be loaded: ${e instanceof Error ? e.message : 'Error'}` }, { status: 502 });
      }
      if (page.status >= 400) {
        const blocked = page.status === 403 || page.status === 429 || page.status === 503;
        return NextResponse.json({
          error: blocked
            ? `The site refused the request (HTTP ${page.status}), probably bot protection. Use "Paste HTML" mode instead.`
            : `The page returned HTTP ${page.status}.`,
          blocked,
        }, { status: 502 });
      }
      if (page.html.length < 1000 && page.html.toLowerCase().includes('cloudflare')) {
        return NextResponse.json({ error: 'Site is protected by Cloudflare. Use "Paste HTML" mode instead.', blocked: true }, { status: 403 });
      }

      result = await auditFetchedPage(page.html, page.finalUrl, page.headers);
    }

    finalizeScore(result);
    return NextResponse.json(signResult(result));
  } catch (error) {
    console.error('[Audit]', error);
    const message = error instanceof Error ? error.message : 'Unknown server error';
    return NextResponse.json({
      error: 'Audit failed to complete',
      details: message,
      hint: 'Check URL accessibility, robots/firewall restrictions, and server logs for the failing request.'
    }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ status: 'ok', version: '1.0.0' });
}

// --------------------------------------------------------------------------

async function auditFetchedPage(html: string, finalUrl: string, headers: import('http').IncomingHttpHeaders): Promise<AuditResult> {
  const pageUrl = new URL(finalUrl);
  const base = pageUrl.origin;
  const isHttps = pageUrl.protocol === 'https:';

  // robots.txt first: it lists the sitemaps and decides whether this page is crawlable.
  const [robotsTxt, llms] = await Promise.all([fetchRobotsTxt(base), checkLlmsTxt(base).catch(() => ({ found: false as const, content: undefined }))]);
  const robots = robotsTxt != null ? parseRobotsTxt(robotsTxt) : null;

  const [result, sitemapResult] = await Promise.all([
    runAudit(html, finalUrl, { robotsTxt, headers, llmsTxtFound: llms.found, llmsTxt: llms.content ?? null }),
    loadSitemaps(base, robots?.sitemaps ?? []).catch(() => null),
  ]);
  result.fetchMethod = 'url';
  const issues = result.issues;
  const tech = result.technical;

  tech.llmsTxt = { found: llms.found, mentioned: tech.llmsTxt?.mentioned || false, content: llms.content };

  // ---- independent network checks, each allowed to fail on its own
  const linkTargets = dedupeLinks([...(result.links.paginationUrls || []), ...(result.links.internalUrls || [])]).slice(0, 20);
  const externalTargets = dedupeLinks(result.links.externalUrls || []).slice(0, 15);
  const canonicalAbs = absolute(tech.canonical.href, finalUrl);
  const pageUrls = [finalUrl, canonicalAbs];
  const [internalR, externalR, sslR, wwwR, httpsR, imagesR, faviconR, sitemapSampleR, hreflangR] = await Promise.allSettled([
    checkLinks(linkTargets, 5),
    checkLinks(externalTargets, 3),
    isHttps ? checkSSLCertificate(finalUrl) : Promise.resolve(null),
    checkWwwRedirect(finalUrl),
    isHttps ? checkHttpsRedirect(finalUrl) : Promise.resolve(null),
    result.images.imageUrls?.length ? checkImageSize(result.images.imageUrls.slice(0, 10), 3) : Promise.resolve(null),
    tech.favicon ? Promise.resolve(true) : hasFaviconIco(base),
    sitemapResult?.found ? validateSitemapSample(sitemapResult, 20) : Promise.resolve(null),
    result.international.hreflangs.length > 0 ? checkHreflangCluster(result.international.hreflangs, pageUrls) : Promise.resolve(null),
  ]);

  // ---- favicon: browsers fall back to /favicon.ico
  if (settled(faviconR) && !tech.favicon) {
    tech.favicon = true;
    removeIssue(result, 'no-favicon');
    result.passed.push('Favicon ✓');
  }

  // ---- internal links
  const internal = settled(internalR) || [];
  const redirects = internal.filter((l) => l.state === 'redirect');
  if (redirects.length > 0) {
    result.links.redirectLinks = redirects.length;
    result.links.redirectList = redirects.map((r) => ({ href: r.href, text: r.text, status: r.status, location: r.location || '' }));
    issues.push(issue('redirect-links', 'low', 'Links', `${redirects.length} internal link(s) point to a redirect`, '<a href>',
      'Link directly to the final URL',
      `Low priority. Each redirect costs the visitor a round trip. Found: ${redirects.slice(0, 3).map((r) => `${r.href} → ${r.status} ${r.location || ''}`).join('; ')}`));
  }
  const brokenInternal = internal.filter((l) => l.state === 'broken');
  if (brokenInternal.length > 0) {
    result.links.brokenInternalLinks = brokenInternal.length;
    result.links.brokenInternalList = brokenInternal.map(linkSummary);
    issues.push(issue('broken-internal-links', 'high', 'Links', `${brokenInternal.length} internal link(s) are broken`, '<a href>',
      'Fix or remove broken internal links',
      `High priority. Broken internal links waste crawl budget and frustrate visitors. Found: ${brokenInternal.slice(0, 3).map(describeLink).join('; ')}`));
    const pagination = new Set((result.links.paginationUrls || []).map((l) => l.href));
    const brokenPagination = brokenInternal.filter((l) => pagination.has(l.href));
    if (brokenPagination.length > 0) {
      issues.push(issue('broken-pagination-links', 'high', 'Links', `${brokenPagination.length} pagination link(s) are broken`, 'Pagination navigation',
        'Update or remove broken pagination URLs',
        `High priority. Broken pagination stops crawlers from reaching deeper pages. Found: ${brokenPagination.slice(0, 3).map(describeLink).join('; ')}`));
    }
  }

  // ---- external links (only clear failures; bot walls and rate limits are "unverified")
  const external = settled(externalR) || [];
  const brokenExternal = external.filter((l) => l.state === 'broken');
  if (brokenExternal.length > 0) {
    result.links.brokenExternalLinks = brokenExternal.length;
    result.links.brokenExternalList = brokenExternal.map(linkSummary);
    issues.push(issue('broken-external-links', 'medium', 'Links', `${brokenExternal.length} external link(s) are broken`, '<a href>',
      'Remove or update broken external links',
      `Medium priority. Links to missing pages hurt user experience. Found: ${brokenExternal.slice(0, 3).map(describeLink).join('; ')}`));
  }

  // ---- TLS certificate
  const ssl = settled(sslR);
  if (ssl) {
    result.security.ssl = { valid: ssl.valid, issuer: ssl.issuer, validFrom: ssl.validFrom, validTo: ssl.validTo, daysUntilExpiry: ssl.daysUntilExpiry, error: ssl.error };
    if (!ssl.valid && !ssl.inconclusive) {
      issues.push(issue('ssl-invalid', 'critical', 'Security', `SSL certificate problem: ${ssl.error || 'invalid or expired'}`, 'HTTPS',
        'Renew or fix the SSL certificate', 'Critical priority. Browsers show a full-page warning for invalid certificates.'));
    } else if (ssl.valid && ssl.daysUntilExpiry !== undefined && ssl.daysUntilExpiry < 14) {
      issues.push(issue('ssl-expiring-soon', 'high', 'Security', `SSL certificate expires in ${ssl.daysUntilExpiry} days`, 'HTTPS',
        'Renew the certificate (check that auto-renewal works)',
        `High priority. Expires on ${ssl.validTo}. Issuer: ${ssl.issuer || 'Unknown'}. Automated certificates normally renew 30 days ahead, so this means renewal is failing.`));
    }
  }

  // ---- security headers from the page's own response
  const sec = securityHeadersFrom(headers, isHttps);
  result.security.securityHeaders = sec;
  if (sec.issues.length > 0) {
    issues.push(issue('security-headers-missing', 'low', 'Security', `Missing ${sec.issues.length} security header(s)`, 'HTTP Headers',
      'Add the missing headers in the server or CDN configuration',
      `Low priority for SEO, good practice for security. ${sec.issues.join(', ')}.`));
  }

  // ---- www / non-www and http → https
  const www = settled(wwwR);
  if (www) {
    tech.wwwRedirect = www;
    if (www.bothAccessible) {
      issues.push(issue('www-non-www-both-accessible', 'medium', 'Technical', 'Both www and non-www versions return content', 'Domain configuration',
        'Redirect one host to the other with a 301',
        `Medium priority. ${www.issue} Without a redirect, links and signals can be split across two hosts (canonical tags reduce but don't remove this).`));
    }
  }
  const https = settled(httpsR);
  if (https) {
    tech.httpsRedirect = https;
    if (https.httpAccessible && !https.httpRedirectsToHttps) {
      issues.push(issue('http-no-redirect-to-https', 'high', 'Security', 'HTTP version does not redirect to HTTPS', 'Server configuration',
        'Add a 301 redirect from http:// to https://', `High priority. ${https.issue}`));
    }
  }

  // ---- image sizes
  const images = settled(imagesR);
  if (images) {
    result.images.imageSizeAnalysis = images;
    if (images.largeCount > 0) {
      issues.push(issue('large-images', 'medium', 'Images', `${images.largeCount} image(s) larger than 500KB`, '<img src>',
        'Compress images or serve responsive sizes',
        `Medium priority. Large images slow down page loading.\nExamples:\n${images.largeList.map((img) => `• ${img.src} (${img.size})`).join('\n')}`));
    }
    if (images.oldFormatCount > 0) {
      issues.push(issue('old-image-formats', 'low', 'Images', `${images.oldFormatCount} image(s) not in WebP/AVIF`, '<img src>',
        'Consider WebP or AVIF', 'Low priority. WebP and AVIF are typically 25-50% smaller at similar quality.'));
    }
  }

  // ---- URL friendliness (data only: runAudit already reports URL issues)
  const urlSeo = analyzeUrlSeoFriendliness(finalUrl);
  result.urlStructure = { ...result.urlStructure, seoScore: urlSeo.score, seoIssues: urlSeo.issues, details: urlSeo.details };

  // ---- hreflang: do the alternates exist and link back?
  const cluster = settled(hreflangR);
  if (cluster && cluster.checked > 0) {
    result.international.cluster = cluster;
    const found = hreflangClusterIssues(cluster, codesForPage(result.international.hreflangs, pageUrls));
    issues.push(...found.issues);
    result.passed.push(...found.passed);
  }

  // ---- sitemap
  const sitemap = sitemapResult;
  const canonicalIsOther = !!canonicalAbs && normalizeForMatch(canonicalAbs) !== normalizeForMatch(finalUrl);
  const pageInSitemap = sitemap?.found ? sitemapContains(sitemap, finalUrl, canonicalAbs) : undefined;
  tech.sitemap = {
    found: !!sitemap?.found,
    url: sitemap?.url ?? null,
    urlCount: sitemap?.urls.length ?? 0,
    pageInSitemap,
    sitemapCount: sitemap?.files.length ?? 0,
    truncated: sitemap?.truncated,
  };

  if (sitemap && !sitemap.found) {
    issues.push(issue('no-sitemap', 'low', 'Sitemap', 'No XML sitemap found', '/sitemap.xml',
      'Publish a sitemap and list it in robots.txt with "Sitemap: https://…"',
      'Low priority. Checked the Sitemap lines in robots.txt and the usual locations. Small, well-linked sites do fine without one; larger sites get new pages discovered faster with it.'));
  }
  // Only meaningful for an indexable page that is its own canonical, and when the whole sitemap was read.
  if (sitemap?.found && !pageInSitemap && !sitemap.truncated && !tech.robots.hasNoindex && !canonicalIsOther) {
    issues.push(issue('page-not-in-sitemap', 'low', 'Sitemap', 'This page is not listed in the sitemap', sitemap.url || 'sitemap.xml',
      'Add the page URL to the sitemap',
      `Low priority. Read ${sitemap.files.length} sitemap file(s) with ${sitemap.urls.length} URLs; this URL (or its canonical) is not among them.`));
  }

  const sample = settled(sitemapSampleR);
  if (sample) {
    tech.sitemapValidation = sample;
    if (sample.redirects.length > 0) {
      issues.push(issue('sitemap-has-redirects', 'low', 'Sitemap', `${sample.redirects.length} of ${sample.checked} sampled sitemap URLs redirect`, 'sitemap.xml',
        'List final URLs in the sitemap, not redirecting ones',
        `Low priority. Examples:\n${sample.redirects.slice(0, 5).map((r) => `• ${r.url} → ${r.status} → ${r.location}`).join('\n')}`));
    }
    if (sample.notFound.length > 0) {
      issues.push(issue('sitemap-has-404s', 'medium', 'Sitemap', `${sample.notFound.length} of ${sample.checked} sampled sitemap URLs return 404/410`, 'sitemap.xml',
        'Remove dead URLs from the sitemap or restore the pages',
        `Medium priority. Examples:\n${sample.notFound.slice(0, 5).map((r) => `• ${r.url} → ${r.status}`).join('\n')}`));
    }
  }

  if (sitemap?.found && sitemap.urls.length > 0) {
    tech.siteTree = buildSiteTree(sitemap.urls, finalUrl, (u) => sitemapContains({ ...sitemap, urls: [u] }, finalUrl, canonicalAbs), 1000);
  }

  return result;
}

// --------------------------------------------------------------------------

function finalizeScore(result: AuditResult) {
  result.score = calculateScore(result.issues, result.passed);
  const count = (s: Severity) => result.issues.filter((i) => i.severity === s).length;
  result.summary = {
    ...result.summary,
    criticalIssues: count('critical'),
    highIssues: count('high'),
    mediumIssues: count('medium'),
    lowIssues: count('low'),
    totalChecks: result.issues.length + result.passed.length,
    passedChecks: result.passed.length,
  };
}

function removeIssue(result: AuditResult, id: string) {
  result.issues = result.issues.filter((i) => i.id !== id);
}

function dedupeLinks(links: { href: string; text: string }[]) {
  const seen = new Set<string>();
  return links.filter((l) => {
    const key = l.href.split('#')[0];
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const linkSummary = (l: LinkCheck) => ({ href: l.href, text: l.text, status: l.status, error: l.error });
const describeLink = (l: LinkCheck) => `${l.href} → ${l.status || l.error || 'error'}`;

function absolute(href: string | null, base: string): string | null {
  if (!href) return null;
  try {
    return new URL(href, base).href;
  } catch {
    return null;
  }
}

async function hasFaviconIco(origin: string): Promise<boolean> {
  try {
    const res = await requestUrl({ url: `${origin}/favicon.ico`, method: 'GET', timeout: 5000, readBody: false });
    const ct = String(res.headers['content-type'] || '');
    return res.status === 200 && !ct.includes('html');
  } catch {
    return false;
  }
}
