'use client';

import React, { useMemo, useState } from 'react';
import { DEFAULT_SETTINGS, LIMITS, type CrawlSettings } from '@/lib/crawl/engine';
import type { CrawlAuth, ResourceKind, UserAgentPreset } from '@/lib/crawl/types';
import { compilePattern } from '@/lib/crawl/url';
import { parseUrlList } from '../utils';
import { RuleEditor } from './RuleEditor';
import { btn } from '../shell/Brand';
import type { ExtractionRule } from '@/lib/crawl/extraction';

const SETTINGS_KEY = 'seo-crawl-settings';

/** Settings from the last crawl, without credentials (those are never stored). */
export function loadCrawlSettings(): CrawlSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<CrawlSettings>;
      return { ...DEFAULT_SETTINGS, ...saved, urlList: [], fetch: { ...DEFAULT_SETTINGS.fetch, ...(saved.fetch || {}), auth: undefined, authorised: false }, resources: { ...DEFAULT_SETTINGS.resources, ...(saved.resources || {}) } };
    }
  } catch { /* ignore */ }
  return DEFAULT_SETTINGS;
}

export function saveCrawlSettings(s: CrawlSettings) {
  try {
    const { urlList: _list, ...rest } = s;
    void _list;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...rest, fetch: { ...rest.fetch, auth: undefined, authorised: false } }));
  } catch { /* ignore */ }
}

const UA: [UserAgentPreset, string][] = [
  ['chrome-mobile', 'Chrome on a phone (default)'],
  ['chrome-desktop', 'Chrome on a desktop'],
  ['googlebot-smartphone', 'Googlebot Smartphone'],
  ['googlebot-desktop', 'Googlebot Desktop'],
  ['bingbot-desktop', 'Bingbot Desktop'],
  ['bingbot-smartphone', 'Bingbot Mobile'],
  ['custom', 'Custom user agent'],
];
const RESOURCE_LABEL: [Exclude<ResourceKind, 'page'>, string][] = [['image', 'Images'], ['pdf', 'PDFs'], ['css', 'CSS files'], ['js', 'JavaScript files'], ['media', 'Video and audio'], ['other', 'Other files (ZIP, DOCX …)']];

const input = 'w-full box-border h-12 px-3.5 border-[1.5px] border-line-field rounded-lg bg-white text-ink text-[15px]';
const mono = `${input} font-mono`;
const lab = 'font-semibold text-[15px]';
const help = 'm-0 text-[14px] text-ink-muted';

function Fieldset({ legend, children }: { legend: string; children: React.ReactNode }) {
  return (
    <fieldset className="m-0 p-0 border-0 min-w-0">
      <legend className="p-0 mb-3 font-display font-bold text-[18px]" style={{ fontStretch: '112%' }}>{legend}</legend>
      <div className="flex flex-col gap-3">{children}</div>
    </fieldset>
  );
}

function Radio<T extends string>({ name, value, options, onChange }: { name: string; value: T; options: [T, string, string?][]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      {options.map(([v, label, note]) => (
        <label key={v} className="flex items-start gap-2.5 min-h-[32px] cursor-pointer">
          <input type="radio" name={name} value={v} checked={value === v} onChange={() => onChange(v)} className="mt-1 w-4 h-4 accent-[#14215C]" />
          <span>{label}{note && <span className="block text-[14px] text-ink-muted">{note}</span>}</span>
        </label>
      ))}
    </div>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex items-start gap-2.5 min-h-[32px] cursor-pointer">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 w-4 h-4 accent-[#14215C]" />
      <span>{children}</span>
    </label>
  );
}

export function CrawlSetup({ settings, setSettings, rules, setRules, onStart, busy, saved, onRestore, onDiscard }: {
  settings: CrawlSettings;
  setSettings: React.Dispatch<React.SetStateAction<CrawlSettings>>;
  rules: ExtractionRule[];
  setRules: React.Dispatch<React.SetStateAction<ExtractionRule[]>>;
  onStart: () => void;
  busy: boolean;
  /** A crawl saved in this browser, which can be shown again after a reload. */
  saved?: { host: string; urls: number; at: string; hadCredentials: boolean } | null;
  onRestore?: () => void;
  onDiscard?: () => void;
}) {
  const [listText, setListText] = useState(settings.urlList.join('\n'));
  const set = (patch: Partial<CrawlSettings>) => setSettings((s) => ({ ...s, ...patch }));
  const setFetch = (patch: Partial<CrawlSettings['fetch']>) => setSettings((s) => ({ ...s, fetch: { ...s.fetch, ...patch } }));
  const auth = settings.fetch.auth;
  const setAuth = (patch: Partial<CrawlAuth>) => setFetch({ auth: { host: '', kind: 'basic', ...(auth || {}), ...patch } });
  const lines = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean);
  const badPatterns = useMemo(() => [...settings.include, ...settings.exclude].filter((p) => p.trim() && !compilePattern(p)), [settings.include, settings.exclude]);

  const startHost = (() => { try { return new URL(settings.startUrl).host; } catch { return ''; } })();
  const problem =
    !settings.startUrl.trim() && settings.mode !== 'list' ? 'Enter the site address.' :
    settings.mode === 'list' && !settings.urlList.length ? 'Add at least one URL to the list.' :
    badPatterns.length ? `This pattern is not valid: ${badPatterns[0]}` :
    settings.fetch.authorised && auth && !auth.host ? 'Enter the host the credentials are for.' : null;

  const readFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      // CSV or text: take anything that looks like a URL.
      const urls = [...new Set(text.match(/https?:\/\/[^\s,;"'<>]+/g) || [])];
      setListText(urls.join('\n'));
      set({ urlList: urls.slice(0, LIMITS.maxUrls) });
    };
    reader.readAsText(file);
  };

  return (
    <form className="flex flex-col gap-6" onSubmit={(e) => { e.preventDefault(); if (!problem) onStart(); }}>
      {saved && onRestore && (
        <div role="status" className="p-4 rounded-[12px] border border-line bg-[#EEF2FB] flex flex-wrap items-center gap-3">
          <span className="flex-[1_1_260px]">Saved crawl of <strong>{saved.host}</strong>: {saved.urls.toLocaleString('en')} URLs, {new Date(saved.at).toLocaleString('en')}. Kept in this browser only{saved.hadCredentials ? ', without its credentials' : ''}.</span>
          <button type="button" onClick={onRestore} className={btn.primary}>Show the saved crawl</button>
          {onDiscard && <button type="button" onClick={onDiscard} className={btn.secondary}>Delete it</button>}
        </div>
      )}
      <Fieldset legend="What to crawl">
        <Radio name="mode" value={settings.mode} onChange={(mode) => set({ mode })} options={[
          ['spider', 'Follow links from a start page', 'Like a search engine: finds pages through internal links. Gives click depth and orphan pages.'],
          ['sitemap', 'Sitemap only', 'Crawls exactly the URLs in the XML sitemaps.'],
          ['list', 'My URL list', 'Paste addresses or upload a .txt or .csv file.'],
        ]} />
        {settings.mode !== 'list' && (
          <div className="flex flex-col gap-2">
            <label htmlFor="c-start" className={lab}>{settings.mode === 'spider' ? 'Start page' : 'Site address'}</label>
            <input id="c-start" type="url" required value={settings.startUrl} onChange={(e) => set({ startUrl: e.target.value })} placeholder="https://www.georgia-tours.eu/" className={mono} />
          </div>
        )}
        {settings.mode === 'sitemap' && (
          <div className="flex flex-col gap-2">
            <label htmlFor="c-sm" className={lab}>Sitemap address (optional)</label>
            <input id="c-sm" type="url" value={settings.sitemapUrl} onChange={(e) => set({ sitemapUrl: e.target.value })} placeholder="Empty: from robots.txt or /sitemap.xml" className={mono} />
          </div>
        )}
        {settings.mode === 'list' && (
          <div className="flex flex-col gap-2">
            <label htmlFor="c-list" className={lab}>URLs, one per line</label>
            <textarea id="c-list" rows={5} value={listText} onChange={(e) => { setListText(e.target.value); const urls = parseUrlList(e.target.value).slice(0, LIMITS.maxUrls); set({ urlList: urls, startUrl: urls[0] ? new URL(urls[0]).origin + '/' : settings.startUrl }); }}
              placeholder={'https://example.com/\nhttps://example.com/tours/'} className="w-full box-border p-3.5 border-[1.5px] border-line-field rounded-lg font-mono text-[15px] resize-y" />
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center min-h-[44px] px-3.5 rounded-lg border border-line-button bg-white font-medium text-[15px] cursor-pointer hover:bg-[#F7F9FD]">
                Upload a file<input type="file" accept=".txt,.csv,text/plain,text/csv" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) readFile(f); }} />
              </label>
              <span className={help}>{settings.urlList.length} URL{settings.urlList.length === 1 ? '' : 's'}{settings.urlList.length >= LIMITS.maxUrls ? ` (the first ${LIMITS.maxUrls})` : ''}</span>
            </div>
          </div>
        )}
      </Fieldset>

      <details className="group border border-line rounded-[10px]">
        <summary className="cursor-pointer list-none px-4 min-h-[52px] flex items-center justify-between font-semibold">
          Crawl settings
          <span className="text-[14px] font-normal text-ink-muted">{settings.fetch.userAgent.startsWith('googlebot') ? 'Googlebot' : settings.fetch.userAgent === 'chrome-desktop' ? 'Desktop' : 'Mobile'} · {settings.fetch.render === 'js' ? 'JavaScript' : 'HTML'} · up to {settings.maxUrls} URLs</span>
        </summary>
        <div className="px-4 pb-5 pt-2 grid gap-x-10 gap-y-7 grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))]">
          <Fieldset legend="Crawler">
            <div className="flex flex-col gap-2">
              <label htmlFor="c-ua" className={lab}>User agent</label>
              <select id="c-ua" value={settings.fetch.userAgent} onChange={(e) => setFetch({ userAgent: e.target.value as UserAgentPreset })} className={input}>
                {UA.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              {settings.fetch.userAgent === 'custom' && <input aria-label="Custom user agent" value={settings.fetch.customUserAgent || ''} onChange={(e) => setFetch({ customUserAgent: e.target.value })} placeholder="Mozilla/5.0 (compatible; MyBot/1.0)" className={mono} />}
              <p className={help}>The phone and desktop presets also set the screen size when JavaScript is rendered. robots.txt rules for the chosen crawler apply.</p>
            </div>
            <div className="flex flex-col gap-1">
              <span className={lab}>Rendering</span>
              <Radio name="render" value={settings.fetch.render} onChange={(render) => setFetch({ render })} options={[
                ['html', 'HTML only', 'Fast. What the server sends.'],
                ['js', 'Render JavaScript', 'In headless Chrome, like Google’s second wave. About 5 times slower.'],
              ]} />
            </div>
          </Fieldset>

          <Fieldset legend="Limits and speed">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-2">
                <label htmlFor="c-max" className={lab}>Max URLs</label>
                <input id="c-max" type="number" min={1} max={LIMITS.maxUrls} value={settings.maxUrls} onChange={(e) => set({ maxUrls: Math.min(LIMITS.maxUrls, Math.max(1, Number(e.target.value) || 1)) })} className={input} />
              </div>
              <div className="flex flex-col gap-2">
                <label htmlFor="c-depth" className={lab}>Max depth</label>
                <input id="c-depth" type="number" min={0} max={LIMITS.maxDepth} value={settings.maxDepth} onChange={(e) => set({ maxDepth: Math.min(LIMITS.maxDepth, Math.max(0, Number(e.target.value) || 0)) })} disabled={settings.mode !== 'spider'} className={input} />
              </div>
            </div>
            <p className={help}>Up to {LIMITS.maxUrls.toLocaleString('en')} URLs per crawl. Depth counts clicks from the start page.</p>
            <div className="flex flex-col gap-1">
              <span className={lab}>Speed</span>
              <Radio name="speed" value={settings.speed} onChange={(speed) => set({ speed })} options={[
                ['gentle', 'Gentle', 'About 1 page a second. For small or slow servers.'],
                ['normal', 'Normal', 'About 5 to 10 pages a second.'],
                ['fast', 'Fast', 'Up to about 20 pages a second.'],
              ]} />
            </div>
          </Fieldset>

          <Fieldset legend="Scope">
            <Radio name="sub" value={settings.subdomains} onChange={(subdomains) => set({ subdomains })} options={[
              ['same-host', `Only ${startHost ? startHost.replace(/^www\./, '') : 'this host'} (with and without www)`],
              ['subdomains', 'Include subdomains', 'e.g. blog. or de. on the same domain'],
            ]} />
            <div className="flex flex-col gap-2">
              <label htmlFor="c-inc" className={lab}>Only crawl URLs containing</label>
              <textarea id="c-inc" rows={2} value={settings.include.join('\n')} onChange={(e) => set({ include: lines(e.target.value) })} placeholder="/tours/" className="w-full box-border p-3 border-[1.5px] border-line-field rounded-lg font-mono text-[14px]" />
              <label htmlFor="c-exc" className={lab}>Skip URLs containing</label>
              <textarea id="c-exc" rows={2} value={settings.exclude.join('\n')} onChange={(e) => set({ exclude: lines(e.target.value) })} placeholder={'/wp-admin/\n/cart/*\nre:\\?replytocom='} className="w-full box-border p-3 border-[1.5px] border-line-field rounded-lg font-mono text-[14px]" />
              <p className={help}>One pattern per line. * matches anything; start a line with re: for a regular expression. The start page is always crawled.</p>
            </div>
          </Fieldset>

          <Fieldset legend="URL parameters">
            <Radio name="params" value={settings.params} onChange={(params) => set({ params })} options={[
              ['strip-tracking', 'Remove tracking parameters', 'utm_*, gclid, fbclid and the like'],
              ['keep', 'Keep all parameters', 'Each variant is its own URL; shows parameter duplicates'],
              ['strip-all', 'Remove all parameters'],
              ['skip', 'Do not crawl URLs with parameters'],
            ]} />
            <div className="flex flex-col gap-2">
              <label htmlFor="c-strip" className={lab}>Also remove these parameters</label>
              <input id="c-strip" value={settings.stripParams.join(', ')} onChange={(e) => set({ stripParams: e.target.value.split(/[,\s]+/).filter(Boolean) })} placeholder="sessionid, sort, lang" className={mono} />
            </div>
          </Fieldset>

          <Fieldset legend="Rules and discovery">
            <Check checked={settings.respectRobots} onChange={(respectRobots) => set({ respectRobots })}>Respect robots.txt<span className="block text-[14px] text-ink-muted">Blocked URLs are listed but not fetched.</span></Check>
            <Check checked={settings.followNofollow} onChange={(followNofollow) => set({ followNofollow })}>Follow nofollow links</Check>
            {settings.mode === 'spider' && <Check checked={settings.useSitemaps} onChange={(useSitemaps) => set({ useSitemaps })}>Read the sitemaps too<span className="block text-[14px] text-ink-muted">Finds orphan pages: in the sitemap, but no link points to them.</span></Check>}
          </Fieldset>

          <Fieldset legend="Resources to check">
            <div className="grid grid-cols-2 gap-x-4">
              {RESOURCE_LABEL.map(([k, l]) => <Check key={k} checked={!!settings.resources[k]} onChange={(v) => set({ resources: { ...settings.resources, [k]: v } })}>{l}</Check>)}
            </div>
            <p className={help}>Linked and embedded files get a HEAD request: status, redirects and size (images over 500 KB are flagged).</p>
          </Fieldset>

          <Fieldset legend="Staging site behind a login">
            <Check checked={!!settings.fetch.authorised} onChange={(authorised) => setFetch({ authorised, auth: authorised ? (auth || { host: startHost, kind: 'basic' }) : undefined })}>
              I am authorised to crawl this site with these credentials
            </Check>
            {settings.fetch.authorised && (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-2">
                  <label htmlFor="c-ah" className={lab}>Host</label>
                  <input id="c-ah" value={auth?.host || ''} onChange={(e) => setAuth({ host: e.target.value.trim().toLowerCase() })} placeholder="staging.example.com" className={mono} />
                </div>
                <Radio name="ak" value={auth?.kind || 'basic'} onChange={(kind) => setAuth({ kind })} options={[['basic', 'User name and password (HTTP Basic)'], ['header', 'Request header (token)'], ['cookie', 'Cookie']]} />
                {(auth?.kind || 'basic') === 'basic' && (
                  <div className="grid grid-cols-2 gap-3">
                    <input aria-label="User name" autoComplete="off" value={auth?.user || ''} onChange={(e) => setAuth({ user: e.target.value })} placeholder="User name" className={input} />
                    <input aria-label="Password" type="password" autoComplete="new-password" value={auth?.password || ''} onChange={(e) => setAuth({ password: e.target.value })} placeholder="Password" className={input} />
                  </div>
                )}
                {auth?.kind === 'header' && (
                  <div className="grid grid-cols-[1fr_2fr] gap-3">
                    <input aria-label="Header name" value={auth?.name || ''} onChange={(e) => setAuth({ name: e.target.value })} placeholder="Authorization" className={mono} />
                    <input aria-label="Header value" type="password" autoComplete="off" value={auth?.value || ''} onChange={(e) => setAuth({ value: e.target.value })} placeholder="Bearer …" className={mono} />
                  </div>
                )}
                {auth?.kind === 'cookie' && <input aria-label="Cookie" type="password" autoComplete="off" value={auth?.value || ''} onChange={(e) => setAuth({ value: e.target.value })} placeholder="session=…" className={mono} />}
                <p className={help}>Sent only to this exact host and only over HTTPS. Never stored, not even in this browser, and not in shared or exported reports. The site must be reachable from the internet.</p>
              </div>
            )}
          </Fieldset>
        </div>
      </details>

      <details className="border border-line rounded-[10px]">
        <summary className="cursor-pointer list-none px-4 min-h-[52px] flex items-center justify-between font-semibold">
          Custom extraction
          <span className="text-[14px] font-normal text-ink-muted">{rules.length ? `${rules.length} rule${rules.length > 1 ? 's' : ''}` : 'CSS, XPath, regex or JavaScript'}</span>
        </summary>
        <div className="px-4 pb-5 pt-2"><RuleEditor rules={rules} setRules={setRules} /></div>
      </details>

      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" disabled={busy || !!problem} className="min-h-[56px] px-8 rounded-lg bg-lime text-ink-deep font-semibold text-[18px] border-0 cursor-pointer hover:brightness-95 disabled:opacity-50 disabled:cursor-not-allowed">Start crawl</button>
        <p className={help} role={problem ? 'alert' : undefined}>{problem || 'The crawl runs in this tab: keep it open until it finishes. You can stop it at any time and keep what was found.'}</p>
      </div>
    </form>
  );
}
