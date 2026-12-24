// lib/integrations/serp/aiOverview.ts
//
// Google AI Overviews as reported by SERP providers. DataForSEO: an item of
// type "ai_overview" whose elements carry references (source, domain, url,
// title); "asynchronous_ai_overview" marks an overview Google loads later,
// which the live result may not contain. SerpApi: "ai_overview" with
// text_blocks and references (title, link, source), or a page_token that
// needs a follow-up request (engine=google_ai_overview) within a minute.
export interface AiReference { url: string; domain: string; title: string }
export interface AiOverview {
  /** true: an overview was returned; false: none for this request; null: Google loads it later and the provider did not return it. */
  present: boolean | null;
  text: string;
  references: AiReference[];
}

const host = (u: string) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
const clip = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 2000);

type DfsRef = { url?: string; domain?: string; title?: string; source?: string };
type DfsItem = { type?: string; asynchronous_ai_overview?: boolean; text?: string; markdown?: string; items?: DfsItem[]; references?: DfsRef[] | null };

export function aiFromDfs(items: DfsItem[] | null | undefined): AiOverview {
  const ai = (items ?? []).find((i) => i.type === 'ai_overview');
  if (!ai) return { present: false, text: '', references: [] };
  const refs: AiReference[] = [];
  const texts: string[] = [];
  const walk = (x: DfsItem, depth = 0) => {
    if (depth > 4) return;
    if (x.text || x.markdown) texts.push(x.text ?? x.markdown ?? '');
    for (const r of x.references ?? []) if (r.url && !refs.some((y) => y.url === r.url)) refs.push({ url: r.url, domain: (r.domain ?? host(r.url)).replace(/^www\./, ''), title: r.title ?? r.source ?? '' });
    for (const c of x.items ?? []) walk(c, depth + 1);
  };
  walk(ai);
  if (!texts.length && !refs.length && ai.asynchronous_ai_overview) return { present: null, text: '', references: [] };
  return { present: true, text: clip(texts.join(' ')), references: refs.slice(0, 50) };
}

type SerpapiAi = { text_blocks?: { snippet?: string; list?: { snippet?: string; title?: string }[] }[]; references?: { title?: string; link?: string; source?: string }[]; page_token?: string; error?: string };

export function aiFromSerpapi(ai: SerpapiAi | null | undefined): AiOverview & { pageToken: string | null } {
  if (!ai) return { present: false, text: '', references: [], pageToken: null };
  const blocks = ai.text_blocks ?? [];
  if (!blocks.length && ai.page_token) return { present: null, text: '', references: [], pageToken: ai.page_token };
  if (ai.error && !blocks.length) return { present: null, text: '', references: [], pageToken: null };
  const text = clip(blocks.map((b) => [b.snippet ?? '', ...(b.list ?? []).map((l) => `${l.title ?? ''} ${l.snippet ?? ''}`)].join(' ')).join(' '));
  const references = (ai.references ?? []).filter((r) => r.link).map((r) => ({ url: r.link!, domain: host(r.link!), title: r.title ?? r.source ?? '' })).slice(0, 50);
  return { present: true, text, references, pageToken: null };
}
