// lib/integrations/aiVisibility.ts
//
// AI search visibility, measured on request for a list of prompts:
//   - Google AI Overviews through a SERP provider the user connected
//     (SerpApi or DataForSEO): what that provider saw for one request at one
//     moment, location and device;
//   - other answer engines (ChatGPT Search, Perplexity, Microsoft Copilot,
//     Gemini, Google AI Mode) as observations entered by hand, because no
//     authorised API returns what those products show to their users.
// Answers from a general language-model API are never presented as an
// observation of a search product. Each observation keeps its method and its
// limitations; comparisons are made only between observations of the same
// prompt, surface, language and location.
import type { Sql } from '../db/client';
import { getProject, InputError } from '../db/projects';
import { requireProject, isUuid } from '../db/authz';
import { connectionSecret } from './connections';
import { linked, isResult, guarded } from './service';
import { spend } from './quotas';
import { fail, ProviderError, type ProviderResult } from './providerTypes';
import type { Fetcher } from './google/http';
import { parseCredentials, dfsAiOverview, type SerpQuery } from './dataforseo/client';
import { serpapiAiOverview } from './serp/serpapi';
import { hostMatches } from './serp/rank';
import type { AiOverview } from './serp/aiOverview';

export const SURFACES: Record<string, { label: string; owner: string; api: boolean }> = {
  'google-ai-overview': { label: 'Google AI Overviews', owner: 'Google', api: true },
  'google-ai-mode': { label: 'Google AI Mode', owner: 'Google', api: false },
  'chatgpt-search': { label: 'ChatGPT Search', owner: 'OpenAI', api: false },
  perplexity: { label: 'Perplexity', owner: 'Perplexity', api: false },
  'bing-copilot': { label: 'Microsoft Copilot', owner: 'Microsoft', api: false },
  gemini: { label: 'Gemini', owner: 'Google', api: false },
};
export const API_LIMITATIONS = 'One request made by the provider for this prompt, location, language and device at the time shown. AI Overviews differ between requests, users and days and are not shown for every query; one check proves neither presence nor absence in general. Citations are the links the provider extracted; mentions are matched by domain and brand name in the overview text.';
export const MANUAL_LIMITATIONS = 'Entered by hand from one session. Answers depend on the account, history, location, model version and time; this is one observation, not a measurement of how often the site appears.';
export const MAX_PROMPTS = 100;
export const MAX_CHECK_BATCH = 10;

const siteDomain = (startUrl: string) => new URL(startUrl).hostname.replace(/^www\./, '').toLowerCase();
const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const host = (u: string) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };

export interface Prompt { id: string; prompt: string; language: string; location: string; createdAt: string }
export interface Observation {
  id: string; promptId: string; provider: string; surface: string; method: 'api' | 'manual'; language: string; location: string; observedAt: string;
  answerPresent: boolean | null; websiteMentioned: boolean | null; citationPresent: boolean | null; citedUrls: string[];
  competitorMentions: { domain: string; mentioned: boolean; cited: boolean }[]; responseEvidence: string | null; limitations: string; cost: number | null; error: string | null;
}

/* ------------------------------------------------------------ prompts */

export async function addPrompts(sql: Sql, userId: string, projectId: string, list: unknown): Promise<{ added: number }> {
  await requireProject(sql, userId, projectId, 'editor');
  if (!Array.isArray(list) || !list.length) throw new InputError('Add at least one prompt');
  const rows = list.slice(0, MAX_PROMPTS).map((p) => {
    const x = (typeof p === 'string' ? { prompt: p } : p) as { prompt?: unknown; language?: unknown; location?: unknown };
    const prompt = String(x.prompt ?? '').replace(/\s+/g, ' ').trim();
    if (!prompt || prompt.length > 300) throw new InputError('Prompts must be 1 to 300 characters');
    return { project_id: projectId, prompt, language: String(x.language ?? '').trim().toLowerCase().slice(0, 10), location: String(x.location ?? '').trim().slice(0, 100), created_by: userId };
  });
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM ai_prompts WHERE project_id = ${projectId}`;
  if ((n as number) + rows.length > MAX_PROMPTS) throw new InputError(`Up to ${MAX_PROMPTS} prompts per project`);
  const r = await sql`INSERT INTO ai_prompts ${sql(rows, 'project_id', 'prompt', 'language', 'location', 'created_by')} ON CONFLICT DO NOTHING RETURNING id`;
  return { added: r.length };
}

export async function removePrompts(sql: Sql, userId: string, projectId: string, ids: string[]): Promise<void> {
  await requireProject(sql, userId, projectId, 'editor');
  const valid = ids.filter(isUuid);
  if (valid.length) await sql`DELETE FROM ai_prompts WHERE project_id = ${projectId} AND id = ANY(${valid}::uuid[])`;
}

/* ------------------------------------------------------------ observations */

/** Mentions and citations of the site and its competitors in one AI Overview. */
export function judgeOverview(ai: AiOverview, domain: string, brand: string[], competitors: string[]): Pick<Observation, 'answerPresent' | 'websiteMentioned' | 'citationPresent' | 'citedUrls' | 'competitorMentions'> {
  const text = ai.text.toLowerCase();
  const names = (d: string, extra: string[] = []) => [d, d.split('.')[0], ...extra].map((s) => s.toLowerCase()).filter((s) => s.length >= 3);
  const mentioned = (d: string, extra: string[] = []) => names(d, extra).some((nm) => new RegExp(`(^|[^\\p{L}\\p{N}])${nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'iu').test(text));
  const cited = ai.references.filter((r) => hostMatches(r.domain || host(r.url), domain)).map((r) => r.url);
  if (ai.present === false) return { answerPresent: false, websiteMentioned: false, citationPresent: false, citedUrls: [], competitorMentions: competitors.map((c) => ({ domain: c, mentioned: false, cited: false })) };
  if (ai.present === null) return { answerPresent: null, websiteMentioned: null, citationPresent: null, citedUrls: [], competitorMentions: [] };
  return {
    answerPresent: true, websiteMentioned: mentioned(domain, brand), citationPresent: cited.length > 0, citedUrls: [...new Set(cited)].slice(0, 20),
    competitorMentions: competitors.map((c) => ({ domain: c, mentioned: mentioned(c), cited: ai.references.some((r) => hostMatches(r.domain || host(r.url), c)) })),
  };
}

export async function checkAiOverviews(sql: Sql, userId: string, projectId: string, opts: { ids?: string[]; provider?: 'serpapi' | 'dataforseo'; country?: string; device?: 'desktop' | 'mobile' }, fetcher: Fetcher = fetch): Promise<ProviderResult<{ checked: number; failed: number; remaining: number; cost: number; provider: string }>> {
  await requireProject(sql, userId, projectId, 'editor');
  const project = await getProject(sql, userId, projectId);
  const domain = siteDomain(project.startUrl);
  const order: ('serpapi' | 'dataforseo')[] = opts.provider ? [opts.provider] : ['serpapi', 'dataforseo'];
  let l: Awaited<ReturnType<typeof linked>> | null = null, provider: 'serpapi' | 'dataforseo' = order[0];
  for (const p of order) { const x = await linked(sql, userId, projectId, p); if (!isResult(x)) { l = x; provider = p; break; } l = l ?? x; }
  if (!l || isResult(l)) return fail('serpapi', 'not_connected', 'No SERP provider is linked to this project. AI Overviews are read through SerpApi or DataForSEO; add one under Connections, or enter observations by hand.');
  const link = l;
  const competitors = (await sql`SELECT domain FROM competitors WHERE project_id = ${projectId} ORDER BY domain`).map((c) => c.domain as string);
  const all = await sql`SELECT id, prompt, language, location FROM ai_prompts WHERE project_id = ${projectId} ${opts.ids?.length ? sql`AND id = ANY(${opts.ids.filter(isUuid)}::uuid[])` : sql``} ORDER BY prompt`;
  const batch = all.slice(0, MAX_CHECK_BATCH);
  const country = (opts.country ?? '').toUpperCase().slice(0, 2);
  const device = opts.device === 'mobile' ? 'mobile' : 'desktop';
  return guarded(sql, provider, link, async () => {
    const secret = (await connectionSecret(sql, link.connectionId)).secret;
    let checked = 0, failed = 0, cost = 0;
    for (const p of batch) {
      const q: SerpQuery = { keyword: p.prompt as string, country: country || 'US', language: (p.language as string) || 'en', location: p.location as string, device };
      const observedAt = new Date();
      try {
        let ai: AiOverview, c = 0;
        if (provider === 'dataforseo') { await spend('dataforseo', link.connectionId); const r = await dfsAiOverview(fetcher, parseCredentials(secret), q); ai = r.ai; c = r.cost; }
        else ai = (await serpapiAiOverview(fetcher, secret, q, () => spend('serpapi', link.connectionId))).ai;
        const j = judgeOverview(ai, domain, project.settings.brandedTerms ?? [], competitors);
        const evidence = ai.present ? `${ai.text.slice(0, 1500)}${ai.references.length ? `\n\nReferences:\n${ai.references.slice(0, 20).map((r) => `- ${r.title} ${r.url}`).join('\n')}` : ''}` : ai.present === null ? 'The provider reported an AI Overview that Google loads separately and did not return its content.' : 'No AI Overview in the result page.';
        await sql`INSERT INTO ai_observations (project_id, prompt_id, provider, search_surface, method, language, location, observed_at, answer_present, website_mentioned, citation_present, cited_urls, competitor_mentions, response_evidence, limitations, cost, created_by)
          VALUES (${projectId}, ${p.id}, ${provider}, 'google-ai-overview', 'api', ${q.language}, ${p.location || country}, ${observedAt}, ${j.answerPresent}, ${j.websiteMentioned}, ${j.citationPresent}, ${j.citedUrls}, ${sql.json(j.competitorMentions as never)}, ${evidence}, ${`${API_LIMITATIONS} Device: ${device}.`}, ${c || null}, ${userId})`;
        cost += c; checked++;
      } catch (e) {
        if (e instanceof ProviderError && ['not_authorised', 'quota_exhausted'].includes(e.state)) throw e;
        failed++;
        await sql`INSERT INTO ai_observations (project_id, prompt_id, provider, search_surface, method, language, location, observed_at, limitations, error, created_by)
          VALUES (${projectId}, ${p.id}, ${provider}, 'google-ai-overview', 'api', ${q.language}, ${p.location || country}, ${observedAt}, ${API_LIMITATIONS}, ${e instanceof Error ? e.message.slice(0, 300) : 'failed'}, ${userId})`;
      }
    }
    return { checked, failed, remaining: all.length - batch.length, cost: Math.round(cost * 1e6) / 1e6, provider };
  });
}

export async function addManualObservation(sql: Sql, userId: string, projectId: string, b: Record<string, unknown>): Promise<{ id: string }> {
  await requireProject(sql, userId, projectId, 'editor');
  const promptId = String(b.promptId ?? '');
  if (!isUuid(promptId)) throw new InputError('Choose a prompt');
  const [p] = await sql`SELECT id, language, location FROM ai_prompts WHERE id = ${promptId} AND project_id = ${projectId}`;
  if (!p) throw new InputError('Unknown prompt');
  const surface = String(b.surface ?? '');
  if (!SURFACES[surface] || SURFACES[surface].api) throw new InputError('Choose an answer engine that is observed by hand');
  const at = new Date(String(b.observedAt ?? ''));
  if (Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 86_400_000 || at.getTime() < Date.now() - 365 * 86_400_000) throw new InputError('Enter the date of the observation (within the last year)');
  const bool = (v: unknown) => (v === true || v === 'yes' ? true : v === false || v === 'no' ? false : null);
  const domain = siteDomain((await getProject(sql, userId, projectId)).startUrl);
  const urls = (Array.isArray(b.citedUrls) ? b.citedUrls : String(b.citedUrls ?? '').split(/\s+/)).map((u) => String(u).trim()).filter(Boolean).slice(0, 20);
  for (const u of urls) {
    if (!/^https?:\/\/\S+$/i.test(u) || u.length > 500) throw new InputError(`Not a link: ${u.slice(0, 80)}`);
    if (!hostMatches(host(u), domain)) throw new InputError(`Cited links must be on ${domain}. Record competitors under competitors cited.`);
  }
  const comps = Array.isArray(b.competitorMentions) ? b.competitorMentions.slice(0, 20).map((c) => { const x = c as { domain?: unknown; mentioned?: unknown; cited?: unknown }; return { domain: String(x.domain ?? '').toLowerCase().slice(0, 253), mentioned: !!x.mentioned, cited: !!x.cited }; }).filter((c) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(c.domain)) : [];
  const evidence = String(b.responseEvidence ?? '').slice(0, 4000) || null;
  const [r] = await sql`INSERT INTO ai_observations (project_id, prompt_id, provider, search_surface, method, language, location, observed_at, answer_present, website_mentioned, citation_present, cited_urls, competitor_mentions, response_evidence, limitations, created_by)
    VALUES (${projectId}, ${promptId}, ${SURFACES[surface].owner}, ${surface}, 'manual', ${String(b.language ?? p.language ?? '').slice(0, 10)}, ${String(b.location ?? p.location ?? '').slice(0, 100)}, ${at}, ${bool(b.answerPresent) ?? true}, ${bool(b.websiteMentioned)}, ${urls.length ? true : bool(b.citationPresent) ?? (bool(b.answerPresent) === false ? false : null)}, ${urls}, ${sql.json(comps as never)}, ${evidence}, ${MANUAL_LIMITATIONS}, ${userId})
    RETURNING id`;
  return { id: r.id as string };
}

export async function deleteObservation(sql: Sql, userId: string, projectId: string, id: string): Promise<void> {
  await requireProject(sql, userId, projectId, 'editor');
  if (isUuid(id)) await sql`DELETE FROM ai_observations WHERE id = ${id} AND project_id = ${projectId}`;
}

/* ------------------------------------------------------------ view */

export interface VisibilityView {
  prompts: (Prompt & { latest: Record<string, Observation>; history: Observation[] })[];
  surfaces: { surface: string; label: string; method: 'api' | 'manual'; prompts: number; withAnswer: number; mentioned: number; cited: number; lastObserved: string | null; changes: { prompt: string; change: string; from: string; to: string }[] }[];
  competitors: { domain: string; mentioned: number; cited: number; of: number }[];
  limitations: { api: string; manual: string };
}

const toObs = (o: Record<string, unknown>): Observation => ({
  id: o.id as string, promptId: o.prompt_id as string, provider: o.provider as string, surface: o.search_surface as string, method: o.method as 'api' | 'manual', language: o.language as string, location: o.location as string,
  observedAt: iso(o.observed_at)!, answerPresent: (o.answer_present as boolean) ?? null, websiteMentioned: (o.website_mentioned as boolean) ?? null, citationPresent: (o.citation_present as boolean) ?? null,
  citedUrls: (o.cited_urls as string[]) ?? [], competitorMentions: (o.competitor_mentions as Observation['competitorMentions']) ?? [], responseEvidence: (o.response_evidence as string) ?? null, limitations: o.limitations as string, cost: (o.cost as number) ?? null, error: (o.error as string) ?? null,
});

export async function aiVisibility(sql: Sql, userId: string, projectId: string): Promise<VisibilityView> {
  await requireProject(sql, userId, projectId);
  const prompts = await sql`SELECT * FROM ai_prompts WHERE project_id = ${projectId} ORDER BY prompt`;
  const obs = (await sql`SELECT * FROM ai_observations WHERE project_id = ${projectId} ORDER BY observed_at DESC LIMIT 5000`).map(toObs);
  const out: VisibilityView['prompts'] = prompts.map((p) => {
    const mine = obs.filter((o) => o.promptId === p.id);
    const latest: Record<string, Observation> = {};
    for (const o of mine) if (!o.error && !latest[o.surface]) latest[o.surface] = o;
    return { id: p.id as string, prompt: p.prompt as string, language: p.language as string, location: p.location as string, createdAt: iso(p.created_at)!, latest, history: mine.slice(0, 30) };
  });
  const describe = (o: Observation) => (o.answerPresent === false ? 'no answer' : o.answerPresent === null ? 'unknown' : o.citationPresent ? 'cited' : o.websiteMentioned ? 'mentioned' : 'not mentioned');
  const surfaces: VisibilityView['surfaces'] = [];
  for (const [surface, s] of Object.entries(SURFACES)) {
    const latest = out.map((p) => p.latest[surface]).filter(Boolean);
    if (!latest.length) continue;
    const changes: VisibilityView['surfaces'][number]['changes'] = [];
    for (const p of out) {
      // Compare the two latest observations with the same language and location.
      const series = p.history.filter((o) => o.surface === surface && !o.error);
      const [a, b] = [series[0], series.find((o, i) => i > 0 && o.language === series[0]?.language && o.location === series[0]?.location)];
      if (a && b && describe(a) !== describe(b)) changes.push({ prompt: p.prompt, change: `${describe(b)} → ${describe(a)}`, from: b.observedAt, to: a.observedAt });
    }
    surfaces.push({ surface, label: s.label, method: s.api ? 'api' : 'manual', prompts: latest.length, withAnswer: latest.filter((o) => o.answerPresent).length, mentioned: latest.filter((o) => o.websiteMentioned).length, cited: latest.filter((o) => o.citationPresent).length, lastObserved: latest.map((o) => o.observedAt).sort().pop() ?? null, changes });
  }
  const comp = new Map<string, { mentioned: number; cited: number; of: number }>();
  for (const p of out) for (const o of Object.values(p.latest)) for (const c of o.competitorMentions) { const e = comp.get(c.domain) ?? { mentioned: 0, cited: 0, of: 0 }; e.of++; if (c.mentioned) e.mentioned++; if (c.cited) e.cited++; comp.set(c.domain, e); }
  return { prompts: out, surfaces, competitors: [...comp].map(([domain, e]) => ({ domain, ...e })).sort((a, b) => b.cited - a.cited || b.mentioned - a.mentioned), limitations: { api: API_LIMITATIONS, manual: MANUAL_LIMITATIONS } };
}
