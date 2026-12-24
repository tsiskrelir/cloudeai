// lib/crawl/aiAccess.ts
//
// How a site answers AI and search crawlers, checked on request: /llms.txt
// (validated), and one page fetched with the user-agent string of each
// crawler next to a normal browser. A different answer (403, 429, a challenge
// page, much less text) points to a user-agent rule in the server, CDN or
// firewall. Real crawlers come from their operators' IP addresses, which some
// CDNs treat differently, so a normal answer here does not prove that the real
// crawler gets the page, and a block here shows a rule worth checking.
import { crawlPage } from './fetchPage';
import { checkLlmsTxt } from '../fetch/fetchHtml';
import { validateLlmsTxt } from '../checks/llmsTxt';
import type { FetchConfig } from './types';

export interface AgentProbe { agent: string; owner: string; purpose: 'browser' | 'search' | 'user' | 'training'; status: number; words: number; title: string | null; ms: number; error?: string; verdict: 'same' | 'blocked' | 'challenge' | 'different' | 'failed' }
export interface AiAccessResult {
  url: string; checkedAt: string;
  llms: { state: 'found' | 'missing' | 'unverified'; softMissing: boolean; fullTxt: boolean | null; errors: string[]; warnings: string[]; links: number } ;
  agents: AgentProbe[];
}

/** User-agent strings as the operators publish them (search and user-triggered fetchers first). */
export const PROBE_AGENTS: { agent: string; owner: string; purpose: AgentProbe['purpose']; ua: FetchConfig }[] = [
  { agent: 'Browser (Chrome)', owner: '—', purpose: 'browser', ua: { userAgent: 'chrome-desktop', render: 'html' } },
  { agent: 'Googlebot', owner: 'Google', purpose: 'search', ua: { userAgent: 'googlebot-smartphone', render: 'html' } },
  { agent: 'bingbot', owner: 'Microsoft', purpose: 'search', ua: { userAgent: 'bingbot-desktop', render: 'html' } },
  { agent: 'OAI-SearchBot', owner: 'OpenAI', purpose: 'search', ua: { userAgent: 'custom', customUserAgent: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot', render: 'html' } },
  { agent: 'ChatGPT-User', owner: 'OpenAI', purpose: 'user', ua: { userAgent: 'custom', customUserAgent: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot', render: 'html' } },
  { agent: 'PerplexityBot', owner: 'Perplexity', purpose: 'search', ua: { userAgent: 'custom', customUserAgent: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)', render: 'html' } },
  { agent: 'Claude-SearchBot', owner: 'Anthropic', purpose: 'search', ua: { userAgent: 'custom', customUserAgent: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +https://www.anthropic.com)', render: 'html' } },
  { agent: 'GPTBot', owner: 'OpenAI', purpose: 'training', ua: { userAgent: 'custom', customUserAgent: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot', render: 'html' } },
  { agent: 'ClaudeBot', owner: 'Anthropic', purpose: 'training', ua: { userAgent: 'custom', customUserAgent: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)', render: 'html' } },
];

const CHALLENGE = /just a moment|attention required|checking your browser|access denied|verify you are (?:a )?human|captcha|ddos protection|request blocked|forbidden/i;

export function verdictOf(p: { status: number; words: number; title: string | null; error?: string }, base: { status: number; words: number } | null): AgentProbe['verdict'] {
  if (p.error && !p.status) return 'failed';
  if (p.status === 401 || p.status === 403 || p.status === 429 || p.status === 451) return 'blocked';
  if (CHALLENGE.test(p.title ?? '')) return 'challenge';
  if (base && base.status >= 200 && base.status < 300 && (p.status !== base.status || (base.words >= 100 && p.words < base.words * 0.5))) return 'different';
  return 'same';
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

export async function checkAiAccess(url: string): Promise<AiAccessResult> {
  const [llmsRaw, probes] = await Promise.all([
    checkLlmsTxt(url),
    pool(PROBE_AGENTS, 3, async (a) => {
      const p = await crawlPage(url, a.ua);
      return { agent: a.agent, owner: a.owner, purpose: a.purpose, status: p.status, words: p.wordCount, title: p.title, ms: p.ms, ...(p.error ? { error: p.error } : {}) };
    }),
  ]);
  const base = probes[0];
  const agents = probes.map((p, i) => ({ ...p, verdict: i === 0 ? (p.error && !p.status ? 'failed' as const : 'same' as const) : verdictOf(p, base) }));
  const v = llmsRaw.found && llmsRaw.content ? validateLlmsTxt(llmsRaw.content, url) : null;
  return {
    url, checkedAt: new Date().toISOString(),
    llms: { state: llmsRaw.state, softMissing: !!llmsRaw.softMissing, fullTxt: llmsRaw.fullTxt ?? null, errors: v ? v.errors.slice(0, 10) : [], warnings: v ? v.warnings.slice(0, 10) : [], links: v ? v.linkCount : 0 },
    agents,
  };
}
