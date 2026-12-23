// app/api/audit/route.ts

import { withRequestBudget } from '@/lib/security/requestBudget';
import { checkStylesheets } from '@/lib/fetch/stylesheets';
import { NextRequest, NextResponse } from 'next/server';
import { finalizeAudit, verificationCheck as check } from '@/lib/audit/verification';
import { APP_VERSION } from '@/lib/audit/version';
import { runAudit } from '@/lib/audit/runAudit';
import type { AuditIssue, AuditResult } from '@/lib/audit/types';
import {
  fetchHtml,
  fetchRobotsTxt,
  checkLlmsTxt,
  checkLinks,
  checkSSLCertificate,
  securityHeadersFrom,
  SECURITY_HEADER_INFO,
  checkImageSize,
  checkWwwRedirect,
  checkHttpsRedirect,
  analyzeUrlSeoFriendliness,
  buildSiteTree,
  type LinkCheck,
} from '@/lib/fetch/fetchHtml';
import { loadSitemaps, sitemapContains, validateSitemapSample, normalizeForMatch } from '@/lib/fetch/sitemap';
import { parseRobotsTxt, isAllowed } from '@/lib/checks/robots';
import { validateLlmsTxt } from '@/lib/checks/llmsTxt';
import { getHostingInfo, type HostingInfo } from '@/lib/fetch/hosting';
import { checkCanonicalTarget } from '@/lib/fetch/canonicalTarget';
import { checkSoft404 } from '@/lib/audit/soft404Check';
import { canonicalTargetIssues } from '@/lib/checks/canonical';
import { checkHreflangCluster, codesForPage } from '@/lib/fetch/hreflangCluster';
import { hreflangClusterIssues } from '@/lib/audit/hreflangIssues';
import { requestUrl } from '@/lib/fetch/request';
import { assertPublicDestination } from '@/lib/security/netguard';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { signResult } from '@/lib/security/signature';
import { isSiteProfileId } from '@/lib/audit/siteProfile';
import type { SiteProfileId } from '@/lib/audit/types';

const MAX_HTML_SIZE = 10 * 1024 * 1024; // 10MB max HTML payload
const MAX_BODY_SIZE = MAX_HTML_SIZE + 64 * 1024;

type Severity = AuditIssue['severity'];

const issue = (id: string, severity: Severity, category: string, text: string, location: string, fix: string, details: string): AuditIssue => ({
  id, severity, category, issue: text, location, fix, details, ...(['security-headers-missing', 'old-image-formats', 'no-sitemap', 'page-not-in-sitemap', 'www-non-www-both-accessible', 'redirect-links'].includes(id) ? { status: 'warning' as const } : {}),
});

const settled = <T,>(r: PromiseSettledResult<T>): T | null => (r.status === 'fulfilled' ? r.value : null);

export async function POST(request: NextRequest) {
  return withRequestBudget(195, 90000, () => handlePost(request));
}

async function handlePost(request: NextRequest) {
  try {
    const limited = await rateLimit(request, 'audit', 20);
    if (limited) return limited;

    let body: { url?: unknown; html?: unknown; profile?: unknown };
    try {
      body = await readJsonBody(request, MAX_BODY_SIZE);
    } catch (e) {
      if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }
    const url = typeof body?.url === 'string' ? body.url.trim() : '';
    const providedHtml = typeof body?.html === 'string' ? body.html : '';
    const chosenProfile = isSiteProfileId(body?.profile) ? body.profile : null;

    if (!url && !providedHtml) {
      return NextResponse.json({ error: 'URL or HTML is required' }, { status: 400 });
    }

    let result: AuditResult;

    if (providedHtml) {
      // A declared canonical/og:url is a signal, never proof of the page's identity.
      let sourceUrl = 'pasted-html';
      if (url) {
        try {
          const parsed = new URL(url);
          if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) throw new Error('Invalid source URL');
          sourceUrl = parsed.href;
        } catch { return NextResponse.json({ error: 'The optional source URL must be an HTTP(S) URL without credentials.' }, { status: 400 }); }
      }
      result = await runAudit(providedHtml, sourceUrl, { siteProfile: chosenProfile });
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
      if (page.status < 200 || page.status >= 300) {
        const blocked = page.status === 403 || page.status === 429 || page.status === 503;
        return NextResponse.json({
          error: blocked
            ? `The site refused the request (HTTP ${page.status}), probably bot protection. Use "Paste HTML" mode instead.`
            : `The page returned HTTP ${page.status}.`,
          blocked,
        }, { status: 502 });
      }
      const mime = String(page.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!page.html.trim() || (mime && !['text/html', 'application/xhtml+xml'].includes(mime))) {
        return NextResponse.json({ error: 'The URL did not return an HTML document.' }, { status: 422 });
      }
      if (page.html.length < 1000 && page.html.toLowerCase().includes('cloudflare')) {
        return NextResponse.json({ error: 'Site is protected by Cloudflare. Use "Paste HTML" mode instead.', blocked: true }, { status: 403 });
      }

      result = await auditFetchedPage(page.html, page.finalUrl, page.headers, chosenProfile);
    }

    if (result.fetchMethod === 'html') finalizeAudit(result);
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
  return NextResponse.json({ status: 'ok', version: APP_VERSION });
}

// --------------------------------------------------------------------------

async function auditFetchedPage(html: string, finalUrl: string, headers: import('http').IncomingHttpHeaders, chosenProfile: SiteProfileId | null = null): Promise<AuditResult> {
  const pageUrl = new URL(finalUrl);
  const base = pageUrl.origin;
  const isHttps = pageUrl.protocol === 'https:';

  // robots.txt first: it lists the sitemaps and decides whether this page is crawlable.
  const [robotsResponse, llms] = await Promise.all([fetchRobotsTxt(base), checkLlmsTxt(base)]);
  let hosting: HostingInfo | null = null;
  const robotsTxt = robotsResponse.content;
  const robots = robotsTxt != null ? parseRobotsTxt(robotsTxt) : null;

  const [result, sitemapResult] = await Promise.all([
    runAudit(html, finalUrl, { robotsTxt, robotsTxtState: robotsResponse.state, headers, llmsTxtFound: llms.found, llmsTxt: llms.content ?? null, siteProfile: chosenProfile }),
    loadSitemaps(base, robots?.sitemaps ?? []).catch(() => null),
    // Informational; never fails the audit.
    getHostingInfo(finalUrl, headers).then((h) => { hosting = h; }, () => {}),
  ]);
  result.fetchMethod = 'url';
  if (hosting) result.technical.hosting = hosting;
  const issues = result.issues;
  const tech = result.technical;

  const llmsValidation = llms.content ? validateLlmsTxt(llms.content, finalUrl) : null;
  tech.llmsTxt = {
    found: llms.found, mentioned: tech.llmsTxt?.mentioned || false, content: llms.content?.slice(0, 20000),
    contentType: llms.contentType, softMissing: llms.softMissing, fullTxt: llms.fullTxt,
    ...(llmsValidation ? { validation: (({ links: _links, ...rest }) => rest)(llmsValidation) } : {}),
  };

  // ---- robots.txt: how it was served, and lines crawlers will not read as meant
  tech.robotsTxt.status = robotsResponse.status;
  if (robotsResponse.truncated) tech.robotsTxt.truncated = true;
  if (robotsResponse.state === 'server-error') {
    issues.push(issue('robots-server-error', 'high', 'Technical', `robots.txt answers HTTP ${robotsResponse.status}`, '/robots.txt',
      'Make /robots.txt return 200 (or 404 if you have none)',
      `While robots.txt answers with a server error, Google treats the whole site as disallowed and stops crawling it; if this lasts, Google falls back to its cached copy and later crawls without rules. Check the robots.txt report in Search Console to see whether Googlebot gets the same answer as this audit.`));
  } else if (robotsResponse.state === 'invalid') {
    issues.push(issue('robots-html', 'low', 'Technical', 'robots.txt returns an HTML page', '/robots.txt',
      'Serve a plain-text robots.txt, or a 404 if you have none',
      'The server answers /robots.txt with 200 and an HTML page (usually the site\'s 404 page or app shell). Google finds no rules in it and crawls everything, so nothing breaks, but any rules you meant to set are not there.'));
  }
  if (robotsResponse.truncated) {
    issues.push(issue('robots-too-large', 'medium', 'Technical', `robots.txt is ${Math.round((robotsResponse.bytes ?? 0) / 1024)} KiB; Google reads only the first 500 KiB`, '/robots.txt',
      'Shorten robots.txt: group paths with wildcards instead of listing URLs',
      'Rules after the first 500 KiB are ignored by Google.'));
  }
  const robotSyntax = [...(tech.robotsTxt.errors ?? []), ...(tech.robotsTxt.warnings ?? [])];
  if (robotSyntax.length) {
    issues.push({ ...issue('robots-syntax', 'low', 'Technical', `robots.txt has ${robotSyntax.length} line(s) crawlers may read differently`, '/robots.txt',
      'Fix the listed lines',
      `${robotSyntax.slice(0, 6).join('; ')}${robotSyntax.length > 6 ? '; …' : ''}.`), status: 'warning' as const });
  }

  // ---- independent network checks, each allowed to fail on its own
  const linkTargets = dedupeLinks([...(result.links.paginationUrls || []), ...(result.links.internalUrls || [])]).slice(0, 20);
  const externalTargets = dedupeLinks(result.links.externalUrls || []).slice(0, 15);
  const canonicalAbs = tech.canonical.resolved ?? absolute(tech.canonical.href, finalUrl);
  // Fetch the canonical only when it is another URL: this page itself was just fetched.
  const canonicalTargetUrl = canonicalAbs && tech.canonical.isSelf === false && (tech.canonical.distinctCount ?? 1) === 1 ? canonicalAbs : null;
  // The fetched URL and the canonical it declares: return links to either count (see analyzeInternational).
  const pageUrls = [finalUrl, canonicalAbs];
  // llms.txt links on this site, spread over the file: do they still load?
  const llmsSample = (() => {
    const own = (llmsValidation?.links ?? []).filter((l) => { try { return !!l.resolved && new URL(l.resolved).host === new URL(finalUrl).host; } catch { return false; } });
    const step = Math.max(1, Math.floor(own.length / 10));
    return own.filter((_, i) => i % step === 0).slice(0, 10).map((l) => ({ href: l.resolved!, text: l.text }));
  })();
  const [internalR, externalR, sslR, wwwR, httpsR, imagesR, faviconR, sitemapSampleR, hreflangR, canonicalR, llmsLinksR, cssR, soft404R] = await Promise.allSettled([
    checkLinks(linkTargets, 5),
    checkLinks(externalTargets, 3),
    isHttps ? checkSSLCertificate(finalUrl) : Promise.resolve(null),
    checkWwwRedirect(finalUrl),
    isHttps ? checkHttpsRedirect(finalUrl) : Promise.resolve(null),
    result.images.imageUrls?.length ? checkImageSize(result.images.imageUrls.slice(0, 40), 6) : Promise.resolve(null),
    tech.favicon ? Promise.resolve(true) : hasFaviconIco(base),
    sitemapResult?.found ? validateSitemapSample(sitemapResult, 20) : Promise.resolve(null),
    result.international.hreflangs.length > 0 ? checkHreflangCluster(result.international.hreflangs, pageUrls) : Promise.resolve(null),
    canonicalTargetUrl ? checkCanonicalTarget(canonicalTargetUrl, finalUrl, robots) : Promise.resolve(null),
    llmsSample.length ? checkLinks(llmsSample, 5) : Promise.resolve(null),
    checkStylesheets(html, finalUrl),
    checkSoft404(html, finalUrl, headers as Record<string, string | string[] | undefined>, robots),
  ]);

  // ---- soft 404: the page's own signals and the answer to URLs that cannot exist
  const soft = settled(soft404R);
  if (soft) {
    tech.soft404 = soft;
    const probeList = soft.probes.map((p) => `• ${p.url}: ${p.detail}. Chain: ${p.chain.join(' → ')}`).join('\n');
    if (soft.page) {
      issues.push({ ...issue(soft.page.level === 'probable' ? 'soft-404-page' : 'soft-404-page-suspected', soft.page.level === 'probable' ? 'high' : 'medium', 'Indexing',
        `${soft.page.level === 'probable' ? 'Probable' : 'Suspected'} soft 404: this page answers 200 but looks like an error page`, finalUrl, soft.page.fix,
        `Confidence ${Math.round(soft.page.confidence * 100)}% (detected by this tool, not confirmed by a search engine). Signals:\n${soft.page.signals.map((x) => `• ${x.detail}`).join('\n')}`), ...(soft.page.level === 'suspected' ? { status: 'warning' as const } : {}) });
    }
    if (soft.verdict === 'soft-404') issues.push(issue('missing-pages-200', 'high', 'Indexing', 'URLs that cannot exist answer 200 instead of 404', 'Server', 'Make the server answer 404 (or 410) for URLs that do not exist',
      `Every mistyped or deleted URL looks like a real page, so search engines report soft 404s and broken links stay invisible.\n${probeList}`));
    else if (soft.verdict === 'redirect-home' || soft.verdict === 'redirect') issues.push(issue('missing-pages-redirect', 'medium', 'Indexing', soft.verdict === 'redirect-home' ? 'URLs that cannot exist redirect to the home page' : 'URLs that cannot exist redirect to an unrelated page', 'Server',
      'Answer 404 or 410 for URLs that do not exist; redirect a removed page only to its closest replacement', `Google treats such redirects as soft 404s.\n${probeList}`));
    else if (soft.verdict === 'correct') result.passed.push('URLs that cannot exist answer 404 ✓');
  }

  // ---- llms.txt: format and links (a proposal no search engine ranks on; recommendations only)
  const llmsLinks = settled(llmsLinksR);

  // ---- CSS validation
  const css = settled(cssR);
  if (css) {
    result.css = css;
    const t = css.totals;
    const real = t.parseErrors + t.unknownProperties + t.invalidValues;
    if (real > 0) {
      const ex = css.problems.slice(0, 6).map((p) => `• ${p.message}${p.line ? ` (line ${p.line})` : ''} in ${p.source.replace(/^https?:\/\/[^/]+/, '')}: ${p.snippet}`).join('\n');
      issues.push({ ...issue('css-errors', 'low', 'Technical', `${real} CSS error(s) in ${css.files.filter((f) => f.errors).length} stylesheet(s)`, 'Stylesheets',
        'Fix or remove the declarations: browsers ignore them, so the intended styling is not applied',
        `Checked ${css.fetched} of ${css.linked} linked stylesheets and ${css.inlineBlocks} <style> block(s) against the CSS specifications. ${t.parseErrors} syntax error(s), ${t.unknownProperties} unknown propert${t.unknownProperties === 1 ? 'y' : 'ies'}, ${t.invalidValues} invalid value(s). CSS errors do not affect rankings directly; they matter when they break the layout.\n${ex}`), status: 'warning' as const });
    }
    const wrongType = (css.failed || []).filter((f) => /not text\/css/.test(f.reason));
    if (wrongType.length) {
      issues.push(issue('css-wrong-type', 'medium', 'Technical', `${wrongType.length} stylesheet(s) served with the wrong content type`, 'Stylesheets',
        'Serve .css files as text/css', wrongType.map((f) => `• ${f.url}: ${f.reason}`).join('\n')));
    }
  }
  if (llmsLinks) {
    tech.llmsTxt.linkCheck = {
      checked: llmsLinks.length,
      broken: llmsLinks.filter((l) => l.state === 'broken').map((l) => ({ url: l.href, status: l.status })),
      redirects: llmsLinks.filter((l) => l.state === 'redirect').map((l) => ({ url: l.href, location: l.location || '' })),
    };
  }
  if (llms.softMissing) {
    issues.push({ ...issue('llms-html', 'low', 'GEO', 'llms.txt returns an HTML page', '/llms.txt',
      'Serve llms.txt as plain text (text/plain or text/markdown), or a 404 if there is none',
      'The server answers /llms.txt with 200 and an HTML page, usually its 404 page or app shell. Tools that read llms.txt get HTML instead.'), status: 'warning' as const });
  }
  if (llmsValidation && (llmsValidation.errors.length || llmsValidation.warnings.length)) {
    issues.push({ ...issue('llms-format', 'low', 'GEO', `llms.txt: ${llmsValidation.errors.length ? `${llmsValidation.errors.length} format error(s)` : `${llmsValidation.warnings.length} improvement(s)`}`, '/llms.txt',
      'Follow the llmstxt.org format: "# Title", "> summary", then "## Section" lists of "- [name](url): notes"',
      `${[...llmsValidation.errors, ...llmsValidation.warnings].join('; ')}. llms.txt is a proposal read by some AI tools and agents; no search engine is known to rank on it.`), status: 'warning' as const });
  }
  const llmsBroken = tech.llmsTxt.linkCheck?.broken ?? [];
  const llmsRedirects = tech.llmsTxt.linkCheck?.redirects ?? [];
  if (llmsBroken.length || llmsRedirects.length) {
    issues.push({ ...issue('llms-dead-links', 'low', 'GEO', `llms.txt: ${llmsBroken.length ? `${llmsBroken.length} dead` : ''}${llmsBroken.length && llmsRedirects.length ? ', ' : ''}${llmsRedirects.length ? `${llmsRedirects.length} redirecting` : ''} link(s) of ${tech.llmsTxt.linkCheck!.checked} checked`, '/llms.txt',
      'Update llms.txt when pages move or are deleted (or regenerate it)',
      [...llmsBroken.slice(0, 4).map((b) => `• ${b.url} → ${b.status}`), ...llmsRedirects.slice(0, 4).map((r) => `• ${r.url} → ${r.location}`)].join('\n')), status: 'warning' as const });
  }

  // ---- canonical: can Google use the URL this page points to?
  const canonicalTarget = settled(canonicalR);
  if (canonicalTarget) {
    tech.canonical.target = canonicalTarget;
    const found = canonicalTargetIssues(canonicalTarget);
    issues.push(...found.issues);
    result.passed.push(...found.passed);
  }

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
    result.security.ssl = { valid: ssl.valid, inconclusive: ssl.inconclusive, issuer: ssl.issuer, validFrom: ssl.validFrom, validTo: ssl.validTo, daysUntilExpiry: ssl.daysUntilExpiry, error: ssl.error };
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
  // One warning per missing header, so each can be fixed and ticked off.
  for (const missing of sec.issues) {
    const name = missing.replace(/^Missing /, '');
    const info = SECURITY_HEADER_INFO[name];
    issues.push({ ...issue(`security-header-${name.toLowerCase()}`, name === 'Strict-Transport-Security' || name === 'Content-Security-Policy' ? 'medium' : 'low', 'Security', `Missing ${name} header`, 'HTTP response headers',
      `Add "${name}: ${info?.example ?? '…'}" in the server, CDN or framework configuration`,
      `Security, not a ranking factor, but browsers and security scanners expect it. ${info?.does ?? ''}`), status: 'warning' as const });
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
      issues.push(issue('large-images', 'medium', 'Images', `${images.largeCount} image(s) larger than 500 KB`, '<img src>',
        'Compress them (WebP/AVIF, quality 75-85) and serve smaller files to phones with srcset',
        `Large files delay the page, above all on mobile data, and hurt LCP when the image is the main visual. Measured ${images.checked} of ${images.candidates} images:\n${images.largeList.slice(0, 8).map((img) => `• ${img.src} (${img.size})`).join('\n')}`));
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
  const matchesSitemap = sitemap?.found && sitemapContains(sitemap, finalUrl);
  const pageInSitemap = matchesSitemap ? true : sitemap?.found && !sitemap.truncated && !sitemap.errors.length ? false : undefined;
  tech.sitemap = {
    found: !!sitemap?.found,
    url: sitemap?.url ?? null,
    urlCount: sitemap?.urls.length ?? 0,
    pageInSitemap,
    sitemapCount: sitemap?.files.length ?? 0,
    truncated: sitemap?.truncated,
    files: sitemap?.files.slice(0, 30),
    discoveredBy: sitemap?.discoveredBy,
    findings: sitemap?.findings,
    errors: sitemap?.errors.slice(0, 10),
  };

  // Sitemap URLs that Googlebot may not fetch: a contradiction Search Console reports as an error.
  if (sitemap?.found && robots) {
    const blocked = sitemap.urls.filter((u) => {
      try { const x = new URL(u); return x.host === new URL(finalUrl).host && !isAllowed(robots, x.pathname + x.search); } catch { return false; }
    });
    tech.sitemap.blockedByRobots = { count: blocked.length, examples: blocked.slice(0, 5) };
    if (blocked.length) {
      issues.push(issue('sitemap-blocked-by-robots', 'medium', 'Sitemap', `${blocked.length} sitemap URL(s) are blocked by robots.txt`, sitemap.url || 'sitemap.xml',
        'Remove these URLs from the sitemap, or allow them in robots.txt',
        `The sitemap asks Google to crawl pages that robots.txt forbids; Search Console reports them as "Submitted URL blocked by robots.txt". Examples:\n${blocked.slice(0, 5).map((u) => `• ${u}`).join('\n')}`));
    }
  }
  if (sitemap?.found && sitemap.discoveredBy === 'common-location' && robotsResponse.state === 'found') {
    issues.push({ ...issue('sitemap-not-in-robots', 'low', 'Sitemap', 'robots.txt does not list the sitemap', '/robots.txt',
      `Add "Sitemap: ${sitemap.url}" to robots.txt`,
      'Found at a usual location, but robots.txt names no sitemap. Google finds it through Search Console; Bing, other search engines and AI crawlers look in robots.txt.'), status: 'warning' as const });
  }
  const f = sitemap?.findings;
  if (f) {
    const ex = (x: { examples: string[] }) => x.examples.map((e) => `• ${e}`).join('\n');
    if (f.malformed.count || f.oversized.count) {
      issues.push(issue('sitemap-invalid-file', 'medium', 'Sitemap', `${f.malformed.count + f.oversized.count} sitemap file(s) Google may reject`, sitemap!.url || 'sitemap.xml',
        f.oversized.count ? 'Split files over 50,000 URLs or 50 MB; escape & as &amp;' : 'Escape & in URLs as &amp; (or wrap the URL in CDATA)',
        `A sitemap that is not valid XML, or is over 50,000 URLs or 50 MB uncompressed, is rejected as a whole.\n${ex(f.malformed)}${f.malformed.count && f.oversized.count ? '\n' : ''}${ex(f.oversized)}`));
    }
    if (f.invalidUrls.count || f.otherHost.count) {
      issues.push(issue('sitemap-bad-urls', 'medium', 'Sitemap', `${f.invalidUrls.count + f.otherHost.count} sitemap URL(s) Google will ignore`, sitemap!.url || 'sitemap.xml',
        'List absolute URLs on the same host (and protocol) as the sitemap file',
        `${f.invalidUrls.count ? `${f.invalidUrls.count} not absolute http(s) URLs. ` : ''}${f.otherHost.count ? `${f.otherHost.count} on another host than the sitemap file (www and non-www count as different hosts); Google ignores them unless both sites are verified in Search Console. ` : ''}Examples:\n${ex(f.invalidUrls)}${f.invalidUrls.count && f.otherHost.count ? '\n' : ''}${ex(f.otherHost)}`));
    }
    if (f.insecure.count) {
      issues.push(issue('sitemap-http-urls', 'low', 'Sitemap', `${f.insecure.count} http:// URL(s) in an https sitemap`, sitemap!.url || 'sitemap.xml',
        'List the https URLs', `They redirect, or are a second copy of the site. Examples:\n${ex(f.insecure)}`));
    }
    const minor = [
      f.duplicates.count ? `${f.duplicates.count} duplicate entr${f.duplicates.count > 1 ? 'ies' : 'y'} (${f.duplicates.examples[0]})` : '',
      f.badLastmod.count ? `${f.badLastmod.count} invalid or future <lastmod> (${f.badLastmod.examples[0]}); Google only uses lastmod when it is consistently accurate` : '',
      f.wrongNamespace.count ? `${f.wrongNamespace.count} file(s) without the sitemaps.org namespace (${f.wrongNamespace.examples[0]})` : '',
      f.empty.count ? `${f.empty.count} empty file(s) (${f.empty.examples[0]})` : '',
    ].filter(Boolean);
    if (minor.length) {
      issues.push({ ...issue('sitemap-format', 'low', 'Sitemap', 'Sitemap format details to fix', sitemap!.url || 'sitemap.xml',
        'Fix the listed details', minor.join('; ') + '.'), status: 'warning' as const });
    }
  }

  if (sitemap && !sitemap.found && !sitemap.errors.length && !sitemap.truncated) {
    issues.push(issue('no-sitemap', 'low', 'Sitemap', 'No XML sitemap found', '/sitemap.xml',
      'Publish a sitemap and list it in robots.txt with "Sitemap: https://…"',
      'Low priority. Checked the Sitemap lines in robots.txt and the usual locations. Small, well-linked sites do fine without one; larger sites get new pages discovered faster with it.'));
  }
  // Only meaningful for an indexable page that is its own canonical, and when the whole sitemap was read.
  if (sitemap?.found && pageInSitemap === false && !sitemap.truncated && !tech.robots.hasNoindex && !canonicalIsOther) {
    issues.push(issue('page-not-in-sitemap', 'low', 'Sitemap', 'This page is not listed in the sitemap', sitemap.url || 'sitemap.xml',
      'Add the page URL to the sitemap',
      `Low priority. Read ${sitemap.files.length} sitemap file(s) with ${sitemap.urls.length} URLs; this exact URL is not among them.`));
  }

  const sample = settled(sitemapSampleR);
  if (sample) {
    tech.sitemapValidation = sample;
    if (sample.redirects.length > 0) {
      issues.push(issue('sitemap-has-redirects', 'low', 'Sitemap', `${sample.redirects.length} of ${sample.checked} sampled sitemap URLs redirect`, 'sitemap.xml',
        'List final URLs in the sitemap, not redirecting ones',
        `Low priority. Examples:\n${sample.redirects.slice(0, 5).map((r) => `• ${r.url} → ${r.status} → ${r.location}`).join('\n')}`));
    }
    if ((sample.noindex?.length ?? 0) + (sample.canonicalElsewhere?.length ?? 0) > 0) {
      const n = sample.noindex ?? [], c = sample.canonicalElsewhere ?? [];
      issues.push(issue('sitemap-non-indexable', 'medium', 'Sitemap', `${n.length + c.length} of ${sample.checked} sampled sitemap URLs cannot be indexed under that URL`, 'sitemap.xml',
        'List only indexable pages that are their own canonical',
        `A sitemap should name the URLs you want in search. Search Console reports these as "Submitted URL marked noindex" or "Alternate page with proper canonical tag".\n${[...n.slice(0, 4).map((x) => `• ${x.url}: ${x.source}`), ...c.slice(0, 4).map((x) => `• ${x.url}: canonical is ${x.canonical}`)].join('\n')}`));
    }
    if (sample.notFound.length > 0) {
      issues.push(issue('sitemap-has-404s', 'medium', 'Sitemap', `${sample.notFound.length} of ${sample.checked} sampled sitemap URLs return 404/410`, 'sitemap.xml',
        'Remove dead URLs from the sitemap or restore the pages',
        `Medium priority. Examples:\n${sample.notFound.slice(0, 5).map((r) => `• ${r.url} → ${r.status}`).join('\n')}`));
    }
  }

  if (sitemap?.found && sitemap.urls.length > 0) {
    tech.siteTree = buildSiteTree(sitemap.urls, finalUrl, (u) => sitemapContains({ ...sitemap, urls: [u] }, finalUrl), 1000);
  }

  const linkCheck = (id: string, label: string, responses: LinkCheck[], total: number) => {
    const confirmed = responses.filter(x => x.state !== 'unverified').length;
    const broken = responses.filter(x => x.state === 'broken').length;
    const redirects = responses.filter(x => x.state === 'redirect').length;
    return check(id, label, broken ? 'failed' : redirects ? 'warning' : !total ? 'not-applicable' : confirmed === total ? 'passed' : 'not-tested',
      `${confirmed} of ${total} unique targets verified; ${broken} broken, ${redirects} redirecting, ${total - confirmed} not verified.`);
  };
  const imgTotal = result.images.imageTargetCount ?? result.images.imageUrls?.length ?? 0;
  const clusterComplete = cluster && cluster.checked === cluster.total && cluster.alternates.every(a => a.state === 'ok');
  const network = [
    linkCheck('internal-http', 'Internal link HTTP responses', internal, result.links.internalTargetCount ?? linkTargets.length),
    linkCheck('external-http', 'External link HTTP responses', external, result.links.externalTargetCount ?? externalTargets.length),
    check('robots-network', 'robots.txt availability and directives', robotsResponse.state === 'unverified' ? 'not-tested' : robotsResponse.state === 'server-error' || tech.robotsTxt.blocksPage ? 'failed' : robotsResponse.state === 'invalid' || robotSyntax.length ? 'warning' : 'passed',
      robotsResponse.state === 'missing' ? `HTTP ${robotsResponse.status}: no robots.txt, so everything may be crawled.` : robotsResponse.state === 'found' ? `Live robots.txt parsed${robotSyntax.length ? `; ${robotSyntax.length} questionable line(s)` : ''}.` : robotsResponse.state === 'invalid' ? 'HTTP 200 with an HTML page: no rules.' : robotsResponse.state === 'server-error' ? `HTTP ${robotsResponse.status}: Google pauses crawling while robots.txt fails.` : `Could not verify robots.txt${robotsResponse.status ? ` (HTTP ${robotsResponse.status}, possibly a bot wall)` : ''}.`),
    check('llms-network', 'llms.txt availability and format', llms.state === 'unverified' ? 'not-tested' : !llms.found ? (llms.softMissing ? 'warning' : 'not-applicable') : llmsValidation?.errors.length || llmsBroken.length ? 'warning' : 'passed',
      llms.found ? `Text file returned: ${llmsValidation?.linkCount ?? 0} links in ${llmsValidation?.sections.length ?? 0} sections${llmsValidation?.errors.length ? `; ${llmsValidation.errors.length} format error(s)` : ''}${tech.llmsTxt.linkCheck ? `; ${tech.llmsTxt.linkCheck.checked} links checked, ${llmsBroken.length} dead` : ''}.` : llms.softMissing ? 'HTTP 200 with an HTML page, not a text file.' : 'Optional file not published.'),
    check('sitemap-network', 'XML sitemap discovery and coverage', !sitemap || sitemap.truncated || sitemap.errors.length ? 'not-tested' : sitemap.found ? 'passed' : 'warning', sitemap ? `${sitemap.files.length} files; ${sitemap.urls.length} URLs. ${sitemap.truncated ? 'Incomplete. ' : ''}${sitemap.errors.slice(0, 3).join('; ')}` : 'Unable to discover sitemap.'),
    check('sitemap-sample', 'Sitemap target responses', !sample?.checked ? 'not-tested' : sample.notFound.length ? 'failed' : sample.redirects.length || sample.noindex?.length || sample.canonicalElsewhere?.length ? 'warning' : sample.errors.length || !sitemap || sample.checked < sitemap.urls.length ? 'not-tested' : 'passed', sample ? `${sample.checked} sampled, ${sample.errors.length} unverified; ${sitemap?.urls.length || 0} listed URLs.` : 'No sample available.'),
    check('tls', 'TLS certificate', !isHttps ? 'not-applicable' : !ssl || ssl.inconclusive ? 'not-tested' : ssl.valid ? 'passed' : 'failed', ssl?.error || (ssl?.valid ? 'Certificate verified.' : 'No conclusive certificate check.')),
    check('headers', 'HTTP security headers', sec.issues.length ? 'warning' : 'passed', sec.issues.join('; ') || 'Configured security headers present.'),
    check('image-http', 'Image response size and format', !imgTotal ? 'not-applicable' : images?.largeCount || images?.oldFormatCount ? 'warning' : images?.checked === imgTotal ? 'passed' : 'not-tested', `${images?.checked || 0} of ${imgTotal} URLs with verified image type and size; maximum 10 sampled.`),
    check('hreflang-http', 'Hreflang reciprocal targets', !result.international.hreflangs.length ? 'not-applicable' : issues.some(i => i.id.startsWith('hreflang-') && i.status !== 'warning') ? 'failed' : clusterComplete && cluster!.alternates.every(a => a.returnLink && !a.noindex && !a.canonicalIsOther) ? 'passed' : 'not-tested', cluster ? `${cluster.checked} of ${cluster.total} alternate targets checked.` : 'No verified alternate responses.'),
    check('canonical-http', 'Canonical target HTTP/indexability verification', !canonicalTargetUrl ? 'not-applicable' : !canonicalTarget || canonicalTarget.state === 'unverified' ? 'not-tested' : issues.some(i => /^canonical-(redirects|broken|target-noindex|blocked|not-html)$/.test(i.id)) ? 'failed' : canonicalTarget.canonicalIsOther ? 'warning' : 'passed',
      !canonicalTargetUrl ? (tech.canonical.isSelf ? 'The canonical is this page.' : 'No single canonical to another URL.') : canonicalTarget ? `${canonicalTarget.url}: ${canonicalTarget.status ? `HTTP ${canonicalTarget.status}` : canonicalTarget.error || 'no response'}${canonicalTarget.location ? ` → ${canonicalTarget.location}` : ''}.` : 'Not checked.'),
    check('soft-404', 'Soft 404: page signals and missing-page answers', !soft ? 'not-tested' : soft.page?.level === 'probable' || soft.verdict === 'soft-404' ? 'failed' : soft.page || soft.verdict === 'redirect-home' || soft.verdict === 'redirect' ? 'warning' : soft.verdict === 'inconclusive' ? 'inconclusive' : soft.verdict === 'untested' ? 'not-tested' : 'passed',
      !soft ? 'The missing-page test did not run.' : `${soft.probes.map((p) => `${p.base}: ${p.detail}`).join('; ') || 'No folder tested'}${soft.skippedByRobots.length ? `; not tested (robots.txt): ${soft.skippedByRobots.join(', ')}` : ''}. This page: ${soft.page ? `${soft.page.level} soft 404 (${soft.page.signals.map((x) => x.detail).join('; ')})` : 'no soft 404 signals'}.`),
    check('host-redirect', 'WWW and HTTPS redirect behavior', www?.bothAccessible || (https?.httpAccessible && !https.httpRedirectsToHttps) ? 'warning' : 'not-tested', 'A failed or inaccessible alternate host is not proof of a correct redirect.'),
  ];
  return finalizeAudit(result, network);
}

// --------------------------------------------------------------------------

function removeIssue(result: AuditResult, id: string) {
  for (let i = result.issues.length - 1; i >= 0; i--) if (result.issues[i].id === id) result.issues.splice(i, 1);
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

