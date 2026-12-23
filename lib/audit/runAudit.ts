// lib/audit/runAudit.ts
import type { AuditResult } from './types';
import { headerValue, type AuditOptions, type PageAnalysis } from './shared';
import { analyzeDom } from './analyzers/dom';
import { analyzeTechnical } from './analyzers/technical';
import { analyzeInternational } from './analyzers/international';
import { analyzeContent } from './analyzers/content';
import { analyzeLinks } from './analyzers/links';
import { analyzeImages } from './analyzers/images';
import { analyzeSchema } from './analyzers/schema';
import { analyzeSocial } from './analyzers/social';
import { analyzeAccessibility } from './analyzers/accessibility';
import { analyzePerformance } from './analyzers/performance';
import { analyzeSecurity } from './analyzers/security';
import { analyzePlatform } from './analyzers/platform';
import { analyzeStack, analyzeSocialSignals } from './analyzers/stack';
import { analyzeTrustSignals } from './analyzers/trust';
import { analyzeMobile } from './analyzers/mobile';
import { analyzeExternalResources } from './analyzers/externalResources';
import { collectIssues } from './issues';
import { analyzePageType, pageTypeIssues, PROFILES, jsonLdObjects } from './pageType';
import { siteProfile } from './siteProfile';
import { analyzeUrlStructure } from './analyzers/url';
import { analyzeGeo } from './analyzers/geo';
import { collectPassed } from './passed';
import { finalizeAudit } from './verification';
import { calculateScore } from './score';

export type { AuditOptions };
export { calculateScore };

export async function runAudit(rawHtml: string, sourceUrl: string, options?: AuditOptions): Promise<AuditResult> {
  // Unpaired UTF-16 surrogates (possible in pasted HTML, never in decoded UTF-8)
  // crash parse5 7.x (GHSA-wp8c-jm64-5g84); browsers show them as U+FFFD anyway.
  const html = rawHtml.toWellFormed();
  let domUrl: string | undefined;
  try {
    const u = new URL(sourceUrl);
    if (u.protocol === 'http:' || u.protocol === 'https:') domUrl = u.href;
  } catch {
    /* pasted HTML without a usable URL */
  }
  // No scripts run and no resources load: JSDOM's defaults. The URL only makes
  // relative links resolve against the page.
  // Loaded on first use: if the parser cannot load, the route catches the error
  // and reports it, instead of the whole module failing with a bare 500.
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(html, domUrl ? { url: domUrl } : undefined);
  try {
    return analyzeDocument(dom.window.document, html, sourceUrl, options);
  } finally {
    dom.window.close();
  }
}

function analyzeDocument(doc: Document, html: string, sourceUrl: string, options?: AuditOptions): AuditResult {
  const htmlLower = html.toLowerCase();

  const technical = analyzeTechnical(doc, sourceUrl, htmlLower, options);
  const content = analyzeContent(doc, htmlLower, technical.title.value, technical.language);
  const international = analyzeInternational(doc, sourceUrl, technical.canonical.href, technical.language, content.languageGuess, headerValue(options?.headers, 'link'));
  const links = analyzeLinks(doc, sourceUrl);
  const images = analyzeImages(doc);
  const schema = analyzeSchema(doc);
  const social = analyzeSocial(doc);
  const accessibility = analyzeAccessibility(doc, htmlLower);
  const domData = analyzeDom(doc, html);
  const performance = analyzePerformance(doc, html, htmlLower);
  const security = analyzeSecurity(doc, sourceUrl, htmlLower);
  const platform = analyzePlatform(doc, html, htmlLower, content.wordCount);
  const trustSignals = analyzeTrustSignals(doc, schema);
  const mobile = analyzeMobile(doc, html, sourceUrl);
  const externalResources = analyzeExternalResources(doc, sourceUrl);
  const urlStructure = analyzeUrlStructure(sourceUrl);
  const geo = analyzeGeo(doc, sourceUrl, technical.canonical.href, technical.language, platform.cms, options);

  const analysis: PageAnalysis = { technical, international, content, links, images, schema, social, accessibility, dom: domData, performance, security, platform, trustSignals, mobile, urlStructure, geo };
  const pageType = analyzePageType(doc, sourceUrl, { schema, social, trust: trustSignals, wordCount: content.wordCount, title: technical.title.value });
  const relaxed = pageType.confidence === 'low' ? [] : PROFILES[pageType.type].relaxed ?? [];
  const issues = [...collectIssues(analysis, sourceUrl).filter((i) => !relaxed.includes(i.id)), ...pageTypeIssues(pageType)];
  const passed = collectPassed(analysis);
  const score = calculateScore(issues, passed);

  const techStack = analyzeStack(doc, html, options?.headers, platform, sourceUrl);
  const profile = siteProfile({ objects: jsonLdObjects(doc), techStack, international, pageType, html }, options?.siteProfile);

  // The language guess is internal helper data, not part of the result.
  const { languageGuess: _languageGuess, ...contentData } = content;

  return finalizeAudit({
    url: sourceUrl,
    score,
    timestamp: new Date().toISOString(),
    fetchMethod: 'html',
    summary: {
      criticalIssues: issues.filter((i) => i.severity === 'critical').length,
      highIssues: issues.filter((i) => i.severity === 'high').length,
      mediumIssues: issues.filter((i) => i.severity === 'medium').length,
      lowIssues: issues.filter((i) => i.severity === 'low').length,
      totalChecks: issues.length + passed.length,
      passedChecks: passed.length,
    },
    technical, international, content: contentData, links, images, schema, social, accessibility, dom: domData, performance, security, platform, trustSignals, mobile, externalResources, urlStructure, geo,
    techStack,
    siteProfile: profile,
    socialSignals: analyzeSocialSignals(doc, html, social),
    pageType,
    issues, passed,
  });
}

