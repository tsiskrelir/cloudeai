'use client';

import React from 'react';
import { Icons } from './Icons';
import { Section } from './Section';
import type { AuditResult } from './types';

const Chip = ({ children, tone = 'gray', title }: { children: React.ReactNode; tone?: 'gray' | 'blue' | 'green' | 'purple' | 'orange' | 'red'; title?: string }) => {
  const c = { gray: 'bg-gray-100 text-gray-700', blue: 'bg-blue-100 text-blue-800', green: 'bg-green-100 text-green-800', purple: 'bg-purple-100 text-purple-800', orange: 'bg-orange-100 text-orange-800', red: 'bg-red-100 text-red-800' }[tone];
  return <span title={title} className={`px-2 py-0.5 rounded text-sm ${c}`}>{children}</span>;
};

const fmtBytes = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** Social profiles, share buttons, embeds and how they line up with the structured data. */
export const SocialSignalsBlock = ({ results }: { results: AuditResult }) => {
  const s = results.socialSignals;
  if (!s) return null;
  return (
    <div className="mt-4 space-y-3 text-sm">
      <div className="p-4 bg-gray-50 rounded-lg">
        <div className="font-medium text-gray-800 mb-2">Social profiles linked from this page ({s.profiles.length})</div>
        {s.profiles.length ? (
          <div className="space-y-1">
            {s.profiles.map((p) => (
              <div key={p.url} className="flex flex-wrap items-center gap-2">
                <Chip tone="blue">{p.platform}</Chip>
                <a href={p.url} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline break-all">{p.handle || p.url}</a>
                {s.notInSameAs.includes(p.url) && <span className="text-xs text-orange-700" title="Add it to sameAs of your Organization or Person markup so search engines and AI assistants tie the profile to you">not in schema sameAs</span>}
              </div>
            ))}
          </div>
        ) : <p className="text-gray-600">No links to the site&apos;s own social profiles. Linking them (usually in the footer) helps visitors and search engines confirm who runs the site.</p>}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="p-3 bg-gray-50 rounded-lg">
          <div className="font-medium text-gray-800 mb-1">Share buttons</div>
          {s.shareButtons.length || s.shareWidgets.length ? <div className="flex flex-wrap gap-1">{s.shareButtons.map((x) => <Chip key={x} tone="green">{x}</Chip>)}{s.shareWidgets.map((x) => <Chip key={x} tone="purple" title="Share widget script">{x}</Chip>)}</div> : <p className="text-gray-600">None found.</p>}
        </div>
        <div className="p-3 bg-gray-50 rounded-lg">
          <div className="font-medium text-gray-800 mb-1">Embedded social content</div>
          {s.embeds.length ? <div className="flex flex-wrap gap-1">{s.embeds.map((x) => <Chip key={x}>{x}</Chip>)}</div> : <p className="text-gray-600">None.</p>}
        </div>
        <div className="p-3 bg-gray-50 rounded-lg">
          <div className="font-medium text-gray-800 mb-1">Link previews</div>
          <p className={s.ogReady ? 'text-green-700' : 'text-orange-700'}>{s.ogReady ? 'Title, description and image set: shared links get a preview card.' : 'og:title, og:description or og:image missing: shared links get a poor preview.'}</p>
          {s.twitterSite && <p className="text-gray-600 mt-1">X account: {s.twitterSite}</p>}
        </div>
      </div>
      <div className="p-3 bg-gray-50 rounded-lg">
        <div className="font-medium text-gray-800 mb-1">Schema sameAs ({s.sameAs.length})</div>
        {s.sameAs.length ? <div className="space-y-0.5">{s.sameAs.map((u) => <div key={u} className="break-all text-gray-700">{u}</div>)}</div> : <p className="text-gray-600">No sameAs in the structured data. List your official profiles in the Organization (or Person) markup.</p>}
      </div>
      <p className="text-xs text-gray-500">Share and like counts are not shown: Facebook, X and LinkedIn no longer publish them without the page owner&apos;s login.</p>
    </div>
  );
};

/** Server language, CMS, plugins, themes and front-end libraries. */
export const TechStackBlock = ({ results }: { results: AuditResult }) => {
  const t = results.techStack;
  if (!t) return null;
  const kinds = ['plugin', 'app', 'module', 'theme', 'extension'] as const;
  return (
    <div className="mt-4 space-y-3 text-sm">
      <div className="p-4 bg-gray-50 rounded-lg">
        <div className="font-medium text-gray-800 mb-2">Server-side language</div>
        {t.languages.length ? (
          <div className="space-y-1">{t.languages.map((l) => <div key={l.name} className="flex flex-wrap gap-2 items-center"><Chip tone="purple">{l.name}</Chip><span className="text-gray-600">{l.evidence}</span></div>)}</div>
        ) : <p className="text-gray-600">{t.hostedPlatform ? `${t.hostedPlatform} is a hosted platform: the server language is not visible.` : 'Not visible: the server hides it (no X-Powered-By, no telltale cookies or file extensions).'}</p>}
        <div className="mt-2 text-gray-600 space-y-0.5">
          {t.server && <div>Server header: <code>{t.server}</code></div>}
          {t.poweredBy && !t.languages.some((l) => l.evidence.startsWith('X-Powered-By')) && <div>X-Powered-By: <code>{t.poweredBy}</code>{/PHP\/[57]\.|PHP\/8\.[0-1]\b/i.test(t.poweredBy) && <span className="ml-2 text-red-700">no longer gets security updates</span>}</div>}
          {t.generator && <div>Generator: <code>{t.generator}</code></div>}
        </div>
        {(t.poweredBy || /\d/.test(t.server || '')) && <p className="mt-2 text-xs text-orange-700">The server reveals software versions. Hiding them (expose_php = Off, server_tokens off) gives attackers less to go on.</p>}
      </div>
      {[...new Set(t.plugins.map((p) => `${p.platform}|${p.kind}`))].sort((a, b) => kinds.indexOf(a.split('|')[1] as typeof kinds[number]) - kinds.indexOf(b.split('|')[1] as typeof kinds[number])).map((group) => {
        const [platform, k] = group.split('|') as [string, typeof kinds[number]];
        const list = t.plugins.filter((p) => p.platform === platform && p.kind === k);
        const label = k === 'plugin' ? 'plugins' : k === 'theme' ? 'theme' : k === 'app' ? 'apps' : platform === 'Next.js' ? 'features and packages' : k === 'module' ? 'modules' : 'extensions';
        return (
          <div key={group} className="p-4 bg-gray-50 rounded-lg">
            <div className="font-medium text-gray-800 mb-2">{platform} {label} ({list.length})</div>
            <div className="flex flex-wrap gap-1.5">
              {list.map((p) => <Chip key={p.slug} tone={k === 'theme' ? 'orange' : 'blue'} title={[p.slug, p.version ? `version from asset URL (?ver=), usually the ${k} version` : '', p.evidence ?? ''].filter(Boolean).join(' · ')}>{p.name}{p.version ? ` ${p.version}` : ''}</Chip>)}
            </div>
          </div>
        );
      })}
      {t.plugins.some((p) => p.platform === 'WordPress') && <p className="text-xs text-gray-500">Only plugins that load files on this page are visible. Versions come from ?ver= in asset URLs and can be a theme or WordPress version instead.</p>}
      {t.plugins.some((p) => p.platform === 'Shopify' && p.kind === 'app') && <p className="text-xs text-gray-500">Only Shopify apps that load scripts or theme app extensions on this page are visible; back-office apps cannot be seen from outside.</p>}
      {t.plugins.some((p) => p.platform === 'Next.js') && <p className="text-xs text-gray-500">Next.js features and packages are recognised from the built page (paths, inline data, services it loads); server-only packages cannot be seen.</p>}
      {t.libraries.length > 0 && (
        <div className="p-4 bg-gray-50 rounded-lg">
          <div className="font-medium text-gray-800 mb-2">Front-end libraries and services ({t.libraries.length})</div>
          <div className="flex flex-wrap gap-1.5">
            {t.libraries.map((l) => <Chip key={l.name} tone={l.name === 'jQuery' && l.version && /^(1\.|2\.|3\.[0-4]\.)/.test(l.version) ? 'red' : 'gray'} title={l.name === 'jQuery' && l.version && /^(1\.|2\.|3\.[0-4]\.)/.test(l.version) ? 'jQuery before 3.5 has known XSS vulnerabilities' : undefined}>{l.name}{l.version ? ` ${l.version}` : ''}</Chip>)}
          </div>
        </div>
      )}
    </div>
  );
};

/** CSS validation of linked and inline stylesheets. */
export const CssSection = ({ results, expanded, setExpanded }: { results: AuditResult; expanded: Record<string, boolean>; setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>> }) => {
  const c = results.css;
  if (!c) return null;
  const t = c.totals;
  const real = t.parseErrors + t.unknownProperties + t.invalidValues;
  return (
    <Section title="CSS Validation" icon={Icons.Code} id="css" expanded={expanded} setExpanded={setExpanded} badge={<span className={`px-2 py-0.5 rounded-full text-sm ${real ? 'bg-orange-100 text-orange-800' : 'bg-green-100 text-green-800'}`}>{real ? `${real} error${real === 1 ? '' : 's'}` : 'valid'}</span>}>
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3 mt-4 text-center">
        <div className="p-3 bg-gray-50 rounded-lg"><div className="text-xl font-bold text-gray-800">{c.fetched}/{c.linked}</div><div className="text-xs text-gray-600">Stylesheets checked</div></div>
        <div className="p-3 bg-gray-50 rounded-lg"><div className="text-xl font-bold text-gray-800">{c.inlineBlocks}</div><div className="text-xs text-gray-600">&lt;style&gt; blocks</div></div>
        <div className="p-3 bg-gray-50 rounded-lg"><div className="text-xl font-bold text-gray-800">{fmtBytes(t.bytes)}</div><div className="text-xs text-gray-600">CSS size</div></div>
        <div className={`p-3 rounded-lg ${real ? 'bg-orange-50' : 'bg-green-50'}`}><div className={`text-xl font-bold ${real ? 'text-orange-700' : 'text-green-700'}`}>{real}</div><div className="text-xs text-gray-600">Errors</div></div>
        <div className="p-3 bg-gray-50 rounded-lg"><div className="text-xl font-bold text-gray-800">{t.important}</div><div className="text-xs text-gray-600">!important</div></div>
        <div className="p-3 bg-gray-50 rounded-lg"><div className="text-xl font-bold text-gray-800">{c.styleAttributes}</div><div className="text-xs text-gray-600">style=&quot;…&quot; attributes</div></div>
      </div>
      <p className="mt-3 text-sm text-gray-600">Checked against the CSS specifications&apos; grammar. Browsers silently drop invalid declarations, so errors show where intended styles are not applied. Vendor-prefixed properties, old IE hacks and values using var() are not counted as errors. CSS errors do not affect rankings by themselves.</p>
      {real > 0 && (
        <div className="mt-3 max-h-72 overflow-auto border border-orange-200 rounded-lg">
          <table className="w-full text-xs">
            <thead className="bg-orange-50 text-gray-700 sticky top-0 text-left"><tr><th className="p-2">Problem</th><th className="p-2">Code</th><th className="p-2">File</th><th className="p-2 text-right">Line</th></tr></thead>
            <tbody>
              {c.problems.map((p, i) => (
                <tr key={i} className="border-t border-orange-100 align-top">
                  <td className="p-2 text-orange-800">{p.message}</td>
                  <td className="p-2 font-mono text-gray-700 break-all">{p.snippet}</td>
                  <td className="p-2 text-gray-600 break-all max-w-[14rem]" title={p.source}>{p.source.replace(/^https?:\/\/[^/]+/, '').slice(-60)}</td>
                  <td className="p-2 text-right text-gray-500">{p.line ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {t.errors > c.problems.length && <div className="p-2 text-xs text-gray-500">Showing the first {c.problems.length} of {t.errors}.</div>}
        </div>
      )}
      <details className="mt-3">
        <summary className="cursor-pointer text-sm text-gray-700">Per file</summary>
        <table className="w-full text-xs mt-2">
          <thead className="text-gray-600 text-left"><tr><th className="p-1">File</th><th className="p-1 text-right">Size</th><th className="p-1 text-right">Rules</th><th className="p-1 text-right">Errors</th><th className="p-1 text-right">!important</th></tr></thead>
          <tbody>{c.files.map((f) => <tr key={f.source} className="border-t border-gray-100"><td className="p-1 break-all">{f.source}</td><td className="p-1 text-right">{fmtBytes(f.bytes)}</td><td className="p-1 text-right">{f.rules}</td><td className={`p-1 text-right ${f.errors ? 'text-orange-700 font-semibold' : ''}`}>{f.errors}</td><td className="p-1 text-right">{f.important}</td></tr>)}</tbody>
        </table>
        {c.failed?.length ? <div className="mt-2 text-xs text-red-700">{c.failed.map((f) => <div key={f.url} className="break-all">Not checked: {f.url} ({f.reason})</div>)}</div> : null}
        {c.linked > c.fetched + (c.failed?.length || 0) && <div className="mt-1 text-xs text-gray-500">Only the first 10 linked stylesheets are checked.</div>}
      </details>
    </Section>
  );
};
