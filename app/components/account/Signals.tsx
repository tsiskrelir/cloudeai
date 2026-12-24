'use client';
// Ranking Signals and Search Opportunities (no combined score) and AI search
// visibility monitoring (provider checks of Google AI Overviews, manual
// observations of other answer engines).
import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { btn } from '../shell/Brand';
import { Url } from '../crawl/ui';
import { Kind, Tbl, None, h4, n, day, type SourceKind } from './Insights';

const R = 'text-right tabular-nums';
const inputCls = 'min-h-[44px] px-3 border border-line-button rounded-lg';

/* ------------------------------------------------------------ ranking signals */

interface Signal { id: string; group: string; label: string; value: string | null; detail: string; kind: SourceKind; source: string; observedAt: string | null; confidence: 'high' | 'medium' | 'low' | null; coverage: string; section: string; howTo?: string }
interface Opp { id: string; label: string; count: number; kind: SourceKind; source: string; section: string }
const WHERE: Record<string, string> = {
  'site-health': 'Crawl report › Site health', indexability: 'Crawl report › Indexability', 'internal-linking': 'Crawl report › Internal linking', duplicates: 'Crawl report › Duplicate content',
  'content-quality': 'Crawl report › Content quality', topics: 'Crawl report › Topics', 'link-distribution': 'Crawl report › Link distribution', 'trust-signals': 'Crawl report › Trust signals',
  'ai-readiness': 'Crawl report › AI search readiness', performance: 'Crawl report › Performance', integrations: 'Search Console and Bing sections', offpage: 'Backlinks and keywords',
  'ai-visibility': 'AI search visibility', 'server-logs': 'Server log analysis', opportunities: 'Content and linking opportunities', 'project-settings': 'Project settings',
};
const ONPAGE = new Set(['ai-visibility', 'server-logs', 'opportunities']);
const where = (s: string) => (ONPAGE.has(s) ? <a href={`#${s}`} className="underline">{WHERE[s]}</a> : WHERE[s] ?? s);

export function RankingSignals({ projectId, version }: { projectId: string; version: number }) {
  const [d, setD] = useState<{ signals: Signal[]; opportunities: Opp[]; note: string; generatedAt: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void api<typeof d>(`/api/projects/${projectId}/signals`).then((x) => { setD(x); setErr(null); }).catch((e) => setErr((e as Error).message)); }, [projectId, version]);
  if (err) return <p role="alert" className="m-0 text-bad">{err}</p>;
  if (!d) return <p className="m-0 text-ink-muted">Loading…</p>;
  const groups = [...new Set(d.signals.map((s) => s.group))];
  const avail = d.signals.filter((s) => s.kind !== 'unavailable').length;
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 max-w-[85ch]">{d.note}</p>
      <p className="m-0 text-[14px] text-ink-muted">{avail} of {d.signals.length} inputs have data. Confidence drops as evidence ages.</p>
      <Tbl caption="Signals" head={['Signal', 'Value', 'Evidence', 'Source', 'Observed', 'Confidence', 'Coverage']} min={920}>
        {groups.map((g) => (
          <tbody key={g}>
            <tr><th colSpan={7} scope="colgroup" className="text-left bg-surface-muted">{g}</th></tr>
            {d.signals.filter((s) => s.group === g).map((s) => (
              <tr key={s.id}>
                <td className="align-top w-[36%] min-w-[280px]">
                  <span className="font-semibold text-ink">{s.label}</span>
                  <div className="font-normal text-[13px] text-ink-muted mt-1">{s.kind === 'unavailable' ? <>To add: {s.howTo}</> : <>{s.detail} See {where(s.section)}.</>}</div>
                </td>
                <td className="align-top">{s.value ?? '—'}</td>
                <td className="align-top"><Kind k={s.kind} /></td>
                <td className="align-top">{s.source}</td>
                <td className="align-top whitespace-nowrap">{day(s.observedAt)}</td>
                <td className="align-top">{s.confidence ?? '—'}</td>
                <td className="align-top">{s.coverage}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </Tbl>
      <Tbl caption="Search opportunities" head={['Opportunity', 'Count', 'Evidence', 'Source', 'Where']} right={[1]}>
        {d.opportunities.length ? <tbody>{d.opportunities.map((o) => <tr key={o.id}><td>{o.label}</td><td className={R}>{n(o.count)}</td><td><Kind k={o.kind} /></td><td>{o.source}</td><td>{where(o.section)}</td></tr>)}</tbody>
          : <None cols={5} text="No opportunity found in the data available. Connect Search Console and save a crawl to find some." />}
      </Tbl>
    </div>
  );
}

/* ------------------------------------------------------------ AI visibility */

interface Obs { id: string; promptId: string; provider: string; surface: string; method: 'api' | 'manual'; language: string; location: string; observedAt: string; answerPresent: boolean | null; websiteMentioned: boolean | null; citationPresent: boolean | null; citedUrls: string[]; competitorMentions: { domain: string; mentioned: boolean; cited: boolean }[]; responseEvidence: string | null; limitations: string; cost: number | null; error: string | null }
interface Vis {
  prompts: { id: string; prompt: string; language: string; location: string; latest: Record<string, Obs>; history: Obs[] }[];
  surfaces: { surface: string; label: string; method: 'api' | 'manual'; prompts: number; withAnswer: number; mentioned: number; cited: number; lastObserved: string | null; changes: { prompt: string; change: string; from: string; to: string }[] }[];
  competitors: { domain: string; mentioned: number; cited: number; of: number }[];
  limitations: { api: string; manual: string };
}
const SURFACE_LABEL: Record<string, string> = { 'google-ai-overview': 'Google AI Overviews', 'google-ai-mode': 'Google AI Mode', 'chatgpt-search': 'ChatGPT Search', perplexity: 'Perplexity', 'bing-copilot': 'Microsoft Copilot', gemini: 'Gemini' };
const MANUAL = ['chatgpt-search', 'perplexity', 'bing-copilot', 'gemini', 'google-ai-mode'];
const state = (o: Obs | undefined) => (!o ? '—' : o.answerPresent === false ? 'No AI answer' : o.answerPresent === null ? 'Unknown' : o.citationPresent ? 'Cited' : o.websiteMentioned ? 'Mentioned' : 'Not mentioned');

export function AiVisibility({ projectId, edit, serpLinked, version }: { projectId: string; edit: boolean; serpLinked: boolean; version: number }) {
  const [v, setV] = useState<Vis | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [text, setText] = useState(''); const [lang, setLang] = useState(''); const [loc, setLoc] = useState('');
  const [country, setCountry] = useState('US'); const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const load = useCallback(async () => { try { setV(await api<Vis>(`/api/projects/${projectId}/ai-visibility`)); setErr(null); } catch (e) { setErr((e as Error).message); } }, [projectId]);
  useEffect(() => { void load(); }, [load, version]);
  const post = async (json: Record<string, unknown>) => {
    setBusy(true); setErr(null); setMsg(null);
    try { const r = await api<Record<string, unknown>>(`/api/projects/${projectId}/ai-visibility`, { method: 'POST', json }); await load(); return r; } catch (e) { setErr((e as Error).message); return null; } finally { setBusy(false); }
  };
  const check = async () => {
    const r = await post({ action: 'check', country, device }) as { state?: string; message?: string; data?: { checked: number; failed: number; remaining: number; cost: number; provider: string } } | null;
    if (r?.state && r.state !== 'success') setErr(r.message ?? r.state);
    else if (r?.data) setMsg(`${r.data.checked} prompts checked with ${r.data.provider}${r.data.failed ? `, ${r.data.failed} failed` : ''}${r.data.remaining ? `; ${r.data.remaining} left for the next run` : ''}${r.data.cost ? ` (cost ${r.data.cost} USD)` : ''}.`);
  };
  if (!v) return err ? <p role="alert" className="m-0 text-bad">{err}</p> : <p className="m-0 text-ink-muted">Loading…</p>;
  const shown = [...new Set(v.surfaces.map((s) => s.surface))];

  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 max-w-[85ch]">Whether answer engines mention or cite the site for the prompts you choose. Google AI Overviews are read through SerpApi or DataForSEO (what that provider saw in one request). ChatGPT Search, Perplexity, Copilot, Gemini and Google AI Mode offer no authorised API that returns what their users see, so those are recorded by hand. Answers from a general language-model API are not used: they are not observations of a search product.</p>
      {edit && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void post({ action: 'add', prompts: text.split('\n').map((p) => p.trim()).filter(Boolean).map((prompt) => ({ prompt, language: lang, location: loc })) }).then((r) => r && setText('')); }}>
          <label className="flex flex-col text-[14px] grow min-w-[260px]">Prompts, one per line<textarea className={`${inputCls} py-2`} rows={3} value={text} onChange={(e) => setText(e.target.value)} /></label>
          <label className="flex flex-col text-[14px]">Language<input className={`${inputCls} w-[90px]`} value={lang} onChange={(e) => setLang(e.target.value)} placeholder="en" /></label>
          <label className="flex flex-col text-[14px]">Location<input className={`${inputCls} w-[180px]`} value={loc} onChange={(e) => setLoc(e.target.value)} placeholder="optional" /></label>
          <button type="submit" className={btn.secondary} disabled={busy || !text.trim()}>Add prompts</button>
        </form>
      )}
      {edit && v.prompts.length > 0 && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col text-[14px]">Country<input className={`${inputCls} w-[80px]`} value={country} maxLength={2} onChange={(e) => setCountry(e.target.value.toUpperCase())} /></label>
          <label className="flex flex-col text-[14px]">Device<select className={inputCls} value={device} onChange={(e) => setDevice(e.target.value as 'desktop' | 'mobile')}><option value="desktop">Desktop</option><option value="mobile">Mobile</option></select></label>
          <button type="button" className={btn.primary} disabled={busy || !serpLinked} onClick={() => void check()}>Check Google AI Overviews</button>
          {!serpLinked && <span className="text-[14px] text-ink-muted">Link SerpApi or DataForSEO to the project first. Each prompt uses one or two searches.</span>}
        </div>
      )}
      {busy && <p role="status" className="m-0">Working…</p>}
      {msg && <p role="status" className="m-0">{msg}</p>}
      {err && <p role="alert" className="m-0 text-bad">{err}</p>}

      {v.surfaces.length > 0 && (
        <Tbl caption="By answer engine (latest observation per prompt)" head={['Answer engine', 'Method', 'Prompts', 'With an AI answer', 'Site mentioned', 'Site cited', 'Last observed']} right={[2, 3, 4, 5]} min={900}>
          <tbody>{v.surfaces.map((s) => <tr key={s.surface}><td>{s.label}</td><td><Kind k={s.method === 'api' ? 'third_party_reported' : 'directly_measured'} /> {s.method === 'api' ? 'provider' : 'manual'}</td><td className={R}>{s.prompts}</td><td className={R}>{s.withAnswer}</td><td className={R}>{s.mentioned}</td><td className={R}>{s.cited}</td><td>{day(s.lastObserved)}</td></tr>)}</tbody>
        </Tbl>
      )}
      {v.surfaces.some((s) => s.changes.length) && (
        <Tbl caption="Changes between the last two observations (same language and location)" head={['Answer engine', 'Prompt', 'Change', 'Between']}>
          <tbody>{v.surfaces.flatMap((s) => s.changes.map((c) => <tr key={s.surface + c.prompt}><td>{s.label}</td><td>{c.prompt}</td><td>{c.change}</td><td>{day(c.from)} – {day(c.to)}</td></tr>))}</tbody>
        </Tbl>
      )}
      <Tbl caption={`Prompts (${v.prompts.length})`} head={['Prompt', 'Language / location', ...shown.map((s) => SURFACE_LABEL[s] ?? s), '']} min={760 + shown.length * 140}>
        {v.prompts.length ? <tbody>{v.prompts.map((p) => (
          <tr key={p.id}>
            <td>{p.prompt}</td><td>{[p.language, p.location].filter(Boolean).join(' / ') || '—'}</td>
            {shown.map((s) => <td key={s}>{state(p.latest[s])}{p.latest[s] && <div className="text-[13px] text-ink-muted">{day(p.latest[s].observedAt)}</div>}</td>)}
            <td>
              {p.history.length > 0 && <details><summary className="cursor-pointer">Evidence ({p.history.length})</summary><ObsList list={p.history} edit={edit} onDelete={(id) => void post({ action: 'delete-observation', observation: id })} /></details>}
              {edit && <button type="button" className={btn.link} onClick={() => void post({ action: 'remove', ids: [p.id] })}>Remove</button>}
            </td>
          </tr>
        ))}</tbody> : <None cols={3 + shown.length} text="No prompts yet. Add the questions your customers ask, in their words." />}
      </Tbl>
      {edit && v.prompts.length > 0 && <ManualForm prompts={v.prompts} busy={busy} onSave={(b) => post({ action: 'observe', ...b })} />}
      {v.competitors.length > 0 && (
        <Tbl caption="Competitors in the same answers" head={['Domain', 'Mentioned', 'Cited', 'Of answers checked']} right={[1, 2, 3]}>
          <tbody>{v.competitors.map((c) => <tr key={c.domain}><td>{c.domain}</td><td className={R}>{c.mentioned}</td><td className={R}>{c.cited}</td><td className={R}>{c.of}</td></tr>)}</tbody>
        </Tbl>
      )}
      <h4 className={h4}>Method and limitations</h4>
      <p className="m-0 text-[14px] max-w-[85ch]"><b>Provider checks:</b> {v.limitations.api}</p>
      <p className="m-0 text-[14px] max-w-[85ch]"><b>Manual observations:</b> {v.limitations.manual}</p>
    </div>
  );
}

function ObsList({ list, edit, onDelete }: { list: Obs[]; edit: boolean; onDelete: (id: string) => void }) {
  return (
    <ul className="m-0 mt-2 p-0 list-none flex flex-col gap-3 text-[14px] max-w-[70ch]">
      {list.map((o) => (
        <li key={o.id} className="border-l-4 border-line pl-3">
          <b>{SURFACE_LABEL[o.surface] ?? o.surface}</b> · {day(o.observedAt)} · {o.method === 'api' ? `via ${o.provider}` : 'entered by hand'}{o.language || o.location ? ` · ${[o.language, o.location].filter(Boolean).join(' / ')}` : ''}
          {o.error ? <div className="text-bad">Check failed: {o.error}</div> : <div>{state(o)}</div>}
          {o.citedUrls.length > 0 && <div>Cited: {o.citedUrls.map((u) => <Url key={u} u={u} />)}</div>}
          {o.competitorMentions.filter((c) => c.mentioned || c.cited).length > 0 && <div>Competitors: {o.competitorMentions.filter((c) => c.mentioned || c.cited).map((c) => `${c.domain} (${c.cited ? 'cited' : 'mentioned'})`).join(', ')}</div>}
          {o.responseEvidence && <details><summary className="cursor-pointer">Answer text</summary><pre className="whitespace-pre-wrap text-[13px] m-0">{o.responseEvidence}</pre></details>}
          <div className="text-ink-muted text-[13px]">{o.limitations}</div>
          {edit && <button type="button" className={btn.link} onClick={() => onDelete(o.id)}>Delete</button>}
        </li>
      ))}
    </ul>
  );
}

function ManualForm({ prompts, busy, onSave }: { prompts: Vis['prompts']; busy: boolean; onSave: (b: Record<string, unknown>) => Promise<unknown> }) {
  const [f, setF] = useState({ promptId: prompts[0].id, surface: MANUAL[0], observedAt: new Date().toISOString().slice(0, 10), answerPresent: 'yes', websiteMentioned: 'no', citedUrls: '', mentioned: '', cited: '', responseEvidence: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const doms = (s: string) => s.split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const save = async () => {
    const m = doms(f.mentioned), c = doms(f.cited);
    const r = await onSave({ promptId: f.promptId, surface: f.surface, observedAt: f.observedAt, answerPresent: f.answerPresent, websiteMentioned: f.websiteMentioned, citedUrls: f.citedUrls, citationPresent: f.citedUrls.trim() ? 'yes' : 'no', responseEvidence: f.responseEvidence,
      competitorMentions: [...new Set([...m, ...c])].map((d) => ({ domain: d, mentioned: m.includes(d) || c.includes(d), cited: c.includes(d) })) });
    if (r) setF({ ...f, citedUrls: '', mentioned: '', cited: '', responseEvidence: '' });
  };
  return (
    <details className="mt-2">
      <summary className="cursor-pointer font-semibold">Record an observation by hand</summary>
      <form className="mt-2 grid gap-3 max-w-[900px] md:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label className="flex flex-col text-[14px] md:col-span-2">Prompt<select className={inputCls} value={f.promptId} onChange={set('promptId')}>{prompts.map((p) => <option key={p.id} value={p.id}>{p.prompt}</option>)}</select></label>
        <label className="flex flex-col text-[14px]">Answer engine<select className={inputCls} value={f.surface} onChange={set('surface')}>{MANUAL.map((s) => <option key={s} value={s}>{SURFACE_LABEL[s]}</option>)}</select></label>
        <label className="flex flex-col text-[14px]">Date<input type="date" className={inputCls} value={f.observedAt} onChange={set('observedAt')} /></label>
        <label className="flex flex-col text-[14px]">AI answer shown<select className={inputCls} value={f.answerPresent} onChange={set('answerPresent')}><option value="yes">Yes</option><option value="no">No</option></select></label>
        <label className="flex flex-col text-[14px]">Site mentioned by name<select className={inputCls} value={f.websiteMentioned} onChange={set('websiteMentioned')}><option value="yes">Yes</option><option value="no">No</option></select></label>
        <label className="flex flex-col text-[14px] md:col-span-3">Links to this site cited in the answer, one per line (leave empty if none)<textarea className={`${inputCls} py-2`} rows={2} value={f.citedUrls} onChange={set('citedUrls')} /></label>
        <label className="flex flex-col text-[14px]">Competitors mentioned (domains)<input className={inputCls} value={f.mentioned} onChange={set('mentioned')} /></label>
        <label className="flex flex-col text-[14px]">Competitors cited (domains)<input className={inputCls} value={f.cited} onChange={set('cited')} /></label>
        <label className="flex flex-col text-[14px] md:col-span-3">Answer text or notes (evidence)<textarea className={`${inputCls} py-2`} rows={3} value={f.responseEvidence} onChange={set('responseEvidence')} /></label>
        <div><button type="submit" className={btn.secondary} disabled={busy}>Save observation</button></div>
      </form>
    </details>
  );
}
