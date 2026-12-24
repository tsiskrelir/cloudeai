// lib/audit/analyzers/geo.ts
//
// Generative-engine checks (what AI search and assistants can fetch and quote),
// plus cross-checks between sources that are otherwise only shown side by side:
// robots.txt vs the pages that build trust, llms.txt vs schema vs Open Graph,
// structured data vs the page it sits on.
import { parseRobotsTxt, isAllowed, type ParsedRobots } from '../../checks/robots';
import { OWNER_ENTITY_TYPES } from '../../checks/schemaRules';
import { PATTERNS } from '../../checks/patterns';
import type { GeoData, AiCrawlerAccess } from '../types';
import { headerValue, normalizeUrlForComparison, type AuditOptions } from '../shared';

export const AI_CRAWLERS: Omit<AiCrawlerAccess, 'allowed'>[] = [
  { agent: 'OAI-SearchBot', owner: 'OpenAI', purpose: 'search' },
  { agent: 'ChatGPT-User', owner: 'OpenAI', purpose: 'user' },
  { agent: 'GPTBot', owner: 'OpenAI', purpose: 'training' },
  { agent: 'Claude-SearchBot', owner: 'Anthropic', purpose: 'search' },
  { agent: 'Claude-User', owner: 'Anthropic', purpose: 'user' },
  { agent: 'ClaudeBot', owner: 'Anthropic', purpose: 'training' },
  { agent: 'PerplexityBot', owner: 'Perplexity', purpose: 'search' },
  { agent: 'Perplexity-User', owner: 'Perplexity', purpose: 'user' },
  { agent: 'Google-Extended', owner: 'Google (Gemini)', purpose: 'training' },
  { agent: 'Applebot-Extended', owner: 'Apple', purpose: 'training' },
  { agent: 'CCBot', owner: 'Common Crawl', purpose: 'training' },
  { agent: 'meta-externalagent', owner: 'Meta', purpose: 'training' },
];

type Directives = { nosnippet: boolean; maxSnippet: number | null; noindex: boolean };

/** Snippet directives for Google from meta robots, meta googlebot and X-Robots-Tag. */
function snippetDirectives(doc: Document, xRobotsTag: string | null): Directives {
  const sources: string[] = [];
  doc.querySelectorAll('meta[name="robots" i], meta[name="googlebot" i]').forEach((m) => sources.push(m.getAttribute('content') || ''));
  if (xRobotsTag) {
    // "googlebot: nosnippet" applies to Google, "otherbot: nosnippet" does not.
    let agent: string | null = null;
    for (const raw of xRobotsTag.split(',')) {
      const token = raw.trim().toLowerCase();
      const m = token.match(/^([a-z0-9_-]+)\s*:\s*(.*)$/);
      if (m && !/^(unavailable_after|max-snippet|max-image-preview|max-video-preview)$/.test(m[1])) { agent = m[1]; sources.push(agent === 'googlebot' ? m[2] : ''); continue; }
      if (agent === null || agent === 'googlebot') sources.push(token);
    }
  }
  const all = sources.join(',').toLowerCase();
  const max = [...all.matchAll(/max-snippet\s*:\s*(-?\d+)/g)].map((m) => Number(m[1]));
  return {
    nosnippet: /\b(nosnippet|none)\b/.test(all),
    maxSnippet: max.length ? Math.min(...max.map((n) => (n < 0 ? Infinity : n))) : null,
    noindex: /\b(noindex|none)\b/.test(all),
  };
}

const pathOf = (href: string, base: string): string | null => {
  try {
    const u = new URL(href, base);
    if (u.origin !== new URL(base).origin) return null;
    return u.pathname + u.search;
  } catch {
    return null;
  }
};

const isNode = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const typesOf = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter((t): t is string => typeof t === 'string').map((t) => t.replace(/^https?:\/\/schema\.org\//i, ''));

type JsonLdNode = { node: Record<string, unknown>; key: string | null };

/**
 * Every typed JSON-LD node, with the property it is nested under (null for
 * top-level and @graph nodes), so an Article's embedded author or publisher
 * gets the same checks as one in @graph.
 */
function jsonLdNodes(doc: Document): JsonLdNode[] {
  const nodes: JsonLdNode[] = [];
  doc.querySelectorAll('script[type="application/ld+json" i]').forEach((s) => {
    try {
      const walk = (v: unknown, key: string | null) => {
        if (Array.isArray(v)) v.forEach((x) => walk(x, key));
        else if (isNode(v)) {
          if (v['@type'] !== undefined) nodes.push({ node: v, key });
          Object.entries(v).forEach(([k, x]) => walk(x, k === '@graph' ? key : k));
        }
      };
      walk(JSON.parse(s.textContent || ''), null);
    } catch { /* reported by the schema analyzer */ }
  });
  return nodes;
}

/** Words that name a business form rather than the business itself. */
const GENERIC_NAME_WORDS = new Set(['law', 'firm', 'lawyer', 'lawyers', 'attorney', 'attorneys', 'kanzlei', 'rechtsanwalt', 'rechtsanwalte', 'rechtsanwaltskanzlei', 'anwaltskanzlei', 'anwalt', 'gmbh', 'ag', 'kg', 'ug', 'llc', 'ltd', 'inc', 'co', 'company', 'and', 'und', 'the', 'der', 'die', 'das', 'partner', 'partners', 'group', 'online', 'shop', 'official', 'site', 'website', 'www', 'com', 'de', 'org', 'net']);
const nameTokens = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 3 && !GENERIC_NAME_WORDS.has(t));

export function analyzeGeo(doc: Document, sourceUrl: string, canonicalHref: string | null, pageLang: string | null, platformCms: string[], options?: AuditOptions): GeoData {
  const robotsTxt = options?.robotsTxt ?? null;
  const robots: ParsedRobots | null = robotsTxt != null ? parseRobotsTxt(robotsTxt) : options?.robotsTxtState === 'missing' || options?.robotsTxtState === 'invalid' ? parseRobotsTxt('') : null;
  let pagePath = '/';
  try { const u = new URL(sourceUrl); pagePath = u.pathname + u.search; } catch { /* pasted HTML */ }

  // ---- AI crawlers allowed by robots.txt for this page
  const aiCrawlers: AiCrawlerAccess[] = AI_CRAWLERS.map((c) => ({ ...c, allowed: robots ? isAllowed(robots, pagePath, c.agent) : null }));

  // ---- snippet controls
  const snippet = snippetDirectives(doc, headerValue(options?.headers, 'x-robots-tag'));
  const dataNosnippet = doc.querySelectorAll('[data-nosnippet]').length;

  // ---- robots.txt vs author / about pages the page links to
  const blockedTrustPages: { href: string; kind: 'author' | 'about' }[] = [];
  if (robots) {
    const seen = new Set<string>();
    doc.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href') || '';
      const path = pathOf(href, sourceUrl);
      if (!path || seen.has(path)) return;
      const lower = (() => { try { return decodeURIComponent(path).toLowerCase(); } catch { return path.toLowerCase(); } })();
      const kind = a.getAttribute('rel')?.split(/\s+/).includes('author') || /\/(author|autor|authors|autoren)\//.test(lower) ? 'author'
        : PATTERNS.TRUST_PATTERNS.about.some((p) => lower.includes(p)) ? 'about' : null;
      if (!kind) return;
      seen.add(path);
      if (!isAllowed(robots, path, 'Googlebot')) blockedTrustPages.push({ href: new URL(href, sourceUrl).href, kind });
    });
  }
  const allNodes = jsonLdNodes(doc);
  // Author URLs given in structured data, in @graph or embedded.
  if (robots) {
    allNodes.map((n) => n.node).filter((n) => typesOf(n['@type']).includes('Person') && typeof n.url === 'string').forEach((n) => {
      const path = pathOf(n.url as string, sourceUrl);
      if (path && !isAllowed(robots, path, 'Googlebot') && !blockedTrustPages.some((b) => b.href === n.url)) blockedTrustPages.push({ href: n.url as string, kind: 'author' });
    });
  }
  const authorArchivesBlocked = !!robots && platformCms.includes('WordPress') && !isAllowed(robots, '/author/example/', 'Googlebot');

  // ---- names of the business across sources
  const names: { source: string; name: string }[] = [];
  // Top-level entities and embedded publishers; other nested businesses (itemReviewed, brand, ...) may be someone else.
  allNodes.filter((x) => x.key === null || x.key === 'publisher').forEach(({ node: n }) => {
    if (typesOf(n['@type']).some((t) => OWNER_ENTITY_TYPES.has(t)) && typeof n.name === 'string' && n.name.trim()) names.push({ source: `schema ${typesOf(n['@type']).join('/')}`, name: n.name.trim() });
  });
  const siteName = doc.querySelector('meta[property="og:site_name" i]')?.getAttribute('content')?.trim();
  if (siteName) names.push({ source: 'og:site_name', name: siteName });
  const llms = options?.llmsTxt ?? null;
  const llmsTitle = llms?.replace(/^\uFEFF/, '').match(/^#\s+(.+)$/m)?.[1]?.split(/[:|–—]/)[0]?.trim();
  if (llmsTitle) names.push({ source: 'llms.txt title', name: llmsTitle });

  // Same name from several sources counts once; non-breaking spaces are normal spaces.
  const seenNames = new Set<string>();
  for (let i = names.length - 1; i >= 0; i--) {
    names[i].name = names[i].name.replace(/\s+/g, ' ').trim();
    const key = `${names[i].source}|${names[i].name.toLowerCase()}`;
    if (seenNames.has(key)) names.splice(i, 1); else seenNames.add(key);
  }
  const distinctNames = [...new Set(names.map((n) => n.name))];

  const nameConflicts: string[] = [];
  const declared = new Set(names.flatMap((n) => nameTokens(n.name)));
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const a = nameTokens(names[i].name), b = nameTokens(names[j].name);
      if (a.length && b.length && !a.some((t) => b.includes(t))) nameConflicts.push(`${names[i].source} "${names[i].name}" and ${names[j].source} "${names[j].name}" share no name`);
    }
  }
  // A second brand in llms.txt: the domain name used as a business name there, while every declared name differs.
  let host = '';
  try { host = new URL(sourceUrl).hostname.replace(/^www\./, ''); } catch { /* pasted HTML */ }
  const domainLabel = host.split('.')[0] || '';
  const domainTokens = nameTokens(domainLabel.replace(/-/g, ' '));
  if (llms && domainLabel.length >= 3 && declared.size > 0 && !domainTokens.some((t) => declared.has(t))) {
    const phrase = new RegExp(`\\b${domainLabel.split('-').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s-]+')}\\b`, 'i');
    // Text only: the domain inside URLs is expected.
    const llmsText = llms.replace(/\(?https?:\/\/[^\s)]+\)?/g, ' ');
    const m = llmsText.match(phrase);
    if (m) nameConflicts.push(`llms.txt also calls the business "${m[0]}" (like the domain), a name none of the declared names (${distinctNames.map((n) => `"${n}"`).join(', ')}) contain`);
  }

  // ---- llms.txt entries that share one description
  const llmsDuplicateDescriptions: string[] = [];
  if (llms) {
    const byDesc = new Map<string, string[]>();
    for (const m of llms.matchAll(/^\s*-\s*\[([^\]]+)\]\([^)]+\)\s*:\s*(.+)$/gm)) {
      const desc = m[2].trim().toLowerCase();
      if (desc.length < 20) continue;
      byDesc.set(desc, [...(byDesc.get(desc) ?? []), m[1].replace(/\\(.)/g, '$1')]);
    }
    byDesc.forEach((titles) => { if (titles.length > 1) llmsDuplicateDescriptions.push(titles.join(' / ')); });
  }

  // ---- structured data that describes a different page or language
  const schemaPageMismatches: string[] = [];
  const pageUrl = canonicalHref ? (() => { try { return new URL(canonicalHref, sourceUrl).href; } catch { return sourceUrl; } })() : sourceUrl;
  const samePage = (u: string) => { try { return normalizeUrlForComparison(new URL(u.split('#')[0], sourceUrl).href) === normalizeUrlForComparison(pageUrl.split('#')[0]); } catch { return true; } };
  // Top-level nodes only: nested WebPages are usually breadcrumb or isPartOf targets.
  allNodes.filter((x) => x.key === null).forEach(({ node: n }) => {
    const types = typesOf(n['@type']);
    if (!types.some((t) => /^(WebPage|Article|NewsArticle|BlogPosting|FAQPage|AboutPage|ContactPage|CollectionPage|ItemPage)$/.test(t))) return;
    const mainEntityOfPage = isNode(n.mainEntityOfPage) ? n.mainEntityOfPage['@id'] : n.mainEntityOfPage;
    const candidates = [types.includes('WebPage') ? n.url : null, mainEntityOfPage, types.includes('WebPage') ? n['@id'] : null].filter((v): v is string => typeof v === 'string' && /^https?:/i.test(v));
    const other = candidates.find((u) => !samePage(u));
    if (other) schemaPageMismatches.push(`${types.join('/')} describes ${other.split('#')[0]}, not this page`);
    const lang = typeof n.inLanguage === 'string' ? n.inLanguage : null;
    if (lang && pageLang && lang.slice(0, 2).toLowerCase() !== pageLang.slice(0, 2).toLowerCase()) schemaPageMismatches.push(`${types.join('/')} has inLanguage "${lang}" but the page is "${pageLang}"`);
  });

  return {
    aiCrawlers,
    robotsTxtChecked: !!robots,
    snippet: { nosnippet: snippet.nosnippet, maxSnippet: snippet.maxSnippet === Infinity ? null : snippet.maxSnippet, dataNosnippet },
    blockedTrustPages,
    authorArchivesBlocked,
    businessNames: names,
    nameConflicts,
    llmsDuplicateDescriptions,
    schemaPageMismatches: [...new Set(schemaPageMismatches)],
  };
}

