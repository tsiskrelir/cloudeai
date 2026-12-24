'use client';

import React, { useRef, useState } from 'react';
import { RULE_PRESETS, newRuleId, validateRule, extractFromPage, JsSandbox, type ExtractionRule, type ExtractionValues, type RuleType, type RuleOutput } from '@/lib/crawl/extraction';

const RULES_KEY = 'seo-extraction-rules';
export function loadRules(): ExtractionRule[] {
  try {
    const raw = localStorage.getItem(RULES_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((r) => r && typeof r.expr === 'string' && typeof r.id === 'string') : [];
  } catch { return []; }
}
export function saveRules(rules: ExtractionRule[]) {
  try { localStorage.setItem(RULES_KEY, JSON.stringify(rules)); } catch { /* ignore */ }
}

const TYPES: [RuleType, string][] = [['search', 'Text search (contains)'], ['css', 'CSS selector'], ['xpath', 'XPath'], ['regex', 'Regular expression'], ['js', 'JavaScript']];
const OUTPUTS: [RuleOutput, string][] = [['text', 'Text'], ['attr', 'Attribute'], ['inner', 'Inner HTML'], ['html', 'Element HTML']];
const PLACEHOLDER: Record<RuleType, string> = {
  css: '.price, [itemprop="price"]',
  xpath: '//div[@class="price"]/span',
  regex: 'Duration:\\s*(\\d+ days?)',
  search: 'gtag(\'config\'',
  js: "// document, html, url, jsonLd(path) and jsonLdAll() are available\nreturn document.querySelectorAll('.elementor-widget').length;",
};
const small = 'h-11 px-3 border-[1.5px] border-line-field rounded-lg bg-white text-ink text-[15px]';

export function RuleEditor({ rules, setRules }: { rules: ExtractionRule[]; setRules: React.Dispatch<React.SetStateAction<ExtractionRule[]>> }) {
  const [testUrl, setTestUrl] = useState('');
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ values?: ExtractionValues; error?: string } | null>(null);
  const sandbox = useRef<JsSandbox | null>(null);
  const update = (id: string, patch: Partial<ExtractionRule>) => setRules((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const add = (base?: Omit<ExtractionRule, 'id'>) => setRules((rs) => [...rs, { id: newRuleId(), ...(base ?? { name: `Rule ${rs.length + 1}`, type: 'css', expr: '', output: 'text', all: false }) }]);

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    try {
      const res = await fetch('/api/crawl/pages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ urls: [testUrl.trim()], config: { userAgent: 'chrome-mobile', render: 'html', includeHtml: true } }) });
      const data = await res.json().catch(() => null);
      const page = data?.pages?.[0];
      if (!res.ok || !page) throw new Error(data?.error || `HTTP ${res.status}`);
      if (!page.html) throw new Error(page.error || `No HTML (HTTP ${page.status})`);
      sandbox.current ??= new JsSandbox();
      setTest({ values: await extractFromPage(rules, page.html, page.finalUrl, sandbox.current) });
    } catch (e) {
      setTest({ error: e instanceof Error ? e.message : 'Test failed' });
    } finally {
      setTesting(false);
    }
  };

  const exportRules = () => {
    const blob = new Blob([JSON.stringify(rules.map(({ id: _id, ...r }) => { void _id; return r; }), null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'extraction-rules.json'; a.click();
  };
  const importRules = (file: File) => {
    file.text().then((t) => {
      const list = JSON.parse(t);
      if (!Array.isArray(list)) return;
      setRules((rs) => [...rs, ...list.filter((r) => r && typeof r.expr === 'string').slice(0, 30).map((r) => ({
        id: newRuleId(), name: String(r.name || 'Rule').slice(0, 60), type: (['css', 'xpath', 'regex', 'js', 'search'].includes(r.type) ? r.type : 'css') as RuleType,
        expr: String(r.expr).slice(0, 5000), output: (['text', 'attr', 'inner', 'html'].includes(r.output) ? r.output : 'text') as RuleOutput, attr: r.attr ? String(r.attr).slice(0, 60) : undefined, all: !!r.all,
      }))]);
    }).catch(() => {});
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-[15px] text-ink-muted">Pull any value out of every crawled page, without code changes: author names, dates, prices, a CTA, Elementor widgets, delivery times, disclaimers or schema properties. JavaScript rules run in a sandbox in your browser with no network access and no access to this site.</p>
      {rules.map((r) => {
        const err = r.expr.trim() ? validateRule(r, typeof document !== 'undefined' ? document : undefined) : null;
        return (
          <div key={r.id} className="border border-line rounded-[10px] p-3.5 flex flex-col gap-2.5 bg-white">
            <div className="flex flex-wrap gap-2">
              <input aria-label="Rule name" value={r.name} onChange={(e) => update(r.id, { name: e.target.value })} className={`${small} flex-[1_1_160px] min-w-0 font-semibold`} />
              <select aria-label="Rule type" value={r.type} onChange={(e) => update(r.id, { type: e.target.value as RuleType })} className={small}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              {(r.type === 'css' || r.type === 'xpath') && (
                <select aria-label="Extract" value={r.output} onChange={(e) => update(r.id, { output: e.target.value as RuleOutput })} className={small}>{OUTPUTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              )}
              {r.output === 'attr' && (r.type === 'css' || r.type === 'xpath') && <input aria-label="Attribute name" value={r.attr || ''} onChange={(e) => update(r.id, { attr: e.target.value })} placeholder="href" className={`${small} w-32 font-mono`} />}
              <label className="flex items-center gap-2 text-[15px] px-1"><input type="checkbox" checked={r.all} onChange={(e) => update(r.id, { all: e.target.checked })} className="w-4 h-4 accent-[#14215C]" />All matches</label>
              <button type="button" onClick={() => setRules((rs) => rs.filter((x) => x.id !== r.id))} className="ml-auto min-h-[44px] px-3 border-0 bg-transparent text-bad underline underline-offset-2 cursor-pointer">Remove</button>
            </div>
            <textarea aria-label="Expression" value={r.expr} onChange={(e) => update(r.id, { expr: e.target.value })} rows={r.type === 'js' ? 4 : 1} placeholder={PLACEHOLDER[r.type]} spellCheck={false}
              className="w-full box-border p-3 border-[1.5px] border-line-field rounded-lg font-mono text-[14px] resize-y" />
            {err && <p role="alert" className="m-0 text-[14px] text-bad">{err}</p>}
            {r.type === 'regex' && <p className="m-0 text-[14px] text-ink-muted">Runs on the page source (first 1 MB), case-insensitive. The first group is extracted if there is one. Patterns that can backtrack catastrophically, like (a+)+, are refused.</p>}
            {r.type === 'search' && <p className="m-0 text-[14px] text-ink-muted">Counts how often this text occurs in the page source (case-insensitive, no regular expression). Pages with 0 do not contain it: sort or filter the column to find them.</p>}
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2 items-center">
        <button type="button" onClick={() => add()} className="min-h-[44px] px-3.5 rounded-lg border border-line-button bg-white font-medium text-[15px] cursor-pointer hover:bg-[#F7F9FD]">Add rule</button>
        <select aria-label="Add a preset" value="" onChange={(e) => { const p = RULE_PRESETS[Number(e.target.value)]; if (p) add(p); }} className={small}>
          <option value="">Add a ready-made rule…</option>
          {RULE_PRESETS.map((p, i) => <option key={p.name} value={i}>{p.name} ({TYPES.find((t) => t[0] === p.type)?.[1]})</option>)}
        </select>
        {rules.length > 0 && <button type="button" onClick={exportRules} className="min-h-[44px] px-2 border-0 bg-transparent text-ink-muted underline underline-offset-2 cursor-pointer">Export rules</button>}
        <label className="min-h-[44px] px-2 flex items-center text-ink-muted underline underline-offset-2 cursor-pointer">Import rules<input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) importRules(f); }} /></label>
      </div>
      {rules.length > 0 && (
        <div className="border-t border-line-row pt-4 flex flex-col gap-2">
          <label htmlFor="rule-test" className="font-semibold text-[15px]">Try the rules on one page</label>
          <div className="flex flex-wrap gap-2">
            <input id="rule-test" type="url" value={testUrl} onChange={(e) => setTestUrl(e.target.value)} placeholder="https://example.com/page/" className={`${small} flex-[1_1_280px] min-w-0 font-mono`} />
            <button type="button" disabled={testing || !/^https?:\/\//.test(testUrl.trim())} onClick={runTest} className="min-h-[44px] px-4 rounded-lg bg-ink text-white font-semibold border-0 cursor-pointer disabled:opacity-50">{testing ? 'Testing…' : 'Test'}</button>
          </div>
          {test?.error && <p role="alert" className="m-0 text-bad">{test.error}</p>}
          {test?.values && (
            <dl className="m-0 grid grid-cols-[minmax(120px,auto)_1fr] gap-x-4 gap-y-1.5 text-[14px]">
              {rules.map((r) => <React.Fragment key={r.id}><dt className="font-semibold">{r.name}</dt><dd className="m-0 font-mono [overflow-wrap:anywhere]">{test.values![r.id]?.length ? test.values![r.id].join(' | ') : <span className="text-ink-muted">no match</span>}</dd></React.Fragment>)}
            </dl>
          )}
        </div>
      )}
    </div>
  );
}
