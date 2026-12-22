'use client';

import React from 'react';
import { Icons } from './Icons';
import { COLORS } from './constants';
import { Section, CheckBadge } from './Section';
import { HorizontalBar } from './charts';
import type { AuditResult } from './types';

interface TechnicalSectionProps {
  results: AuditResult;
  expanded: Record<string, boolean>;
  setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}

export const TechnicalSection = ({ results, expanded, setExpanded }: TechnicalSectionProps) => (
  <Section title="Technical Details" icon={Icons.Shield} id="technical" expanded={expanded} setExpanded={setExpanded}>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
      <div className="p-4 bg-gray-50 rounded-lg">
        <div className="text-sm text-gray-500 mb-1">Title</div>
        <div className="font-medium text-sm">{results.technical.title.value || '—'}</div>
        <HorizontalBar value={results.technical.title.length} max={70} color={results.technical.title.isOptimal ? '#10b981' : '#f59e0b'} label={`${results.technical.title.length}/60 chars`} />
      </div>
      <div className="p-4 bg-gray-50 rounded-lg">
        <div className="text-sm text-gray-500 mb-1">Meta Description</div>
        <div className="font-medium text-sm truncate">{results.technical.metaDesc.value?.substring(0, 80) || '—'}</div>
        <HorizontalBar value={results.technical.metaDesc.length} max={170} color={results.technical.metaDesc.isOptimal ? '#10b981' : '#f59e0b'} label={`${results.technical.metaDesc.length}/160 chars`} />
      </div>
    </div>
    <div className="mt-4 p-4 bg-gray-50 rounded-lg">
      <div className="text-sm font-medium text-gray-700 mb-3">Technical Checks</div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <CheckBadge ok={!!results.technical.viewport.isMobileOptimized} label="Viewport" />
        <CheckBadge ok={!!results.technical.charset} label="Charset" />
        <CheckBadge ok={!!results.technical.language} label={`Lang: ${results.technical.language || '—'}`} />
        <CheckBadge ok={results.technical.favicon} label="Favicon" />
        <CheckBadge ok={results.security.isHttps} label="Source URL uses HTTPS" />
        <CheckBadge ok={!results.technical.robots.hasNoindex} label={results.technical.robots.hasNoindex ? 'NOINDEX!' : 'No noindex directive found'} />
        <CheckBadge ok={!results.platform.isCSR} label={results.platform.isCSR ? 'CSR' : 'SSR/SSG'} />
        <span className="text-sm text-gray-600">llms.txt: {results.technical.llmsTxt?.found ? 'Found' : 'Missing or unverified'}</span>
        <CheckBadge ok={results.accessibility.hasSkipLink} label="Skip Link" />
        <CheckBadge ok={results.technical.appleTouchIcon} label="Apple Icon" />
        <CheckBadge ok={results.technical.manifestJson || false} label="Manifest" />
        <CheckBadge ok={results.technical.canonical.valid ?? !!results.technical.canonical.href} label="Canonical" />
      </div>
    </div>

    <CanonicalPanel results={results} />

    {/* WWW Redirect Check */}
    {results.technical.wwwRedirect && (
      <div className="mt-4 p-4 bg-gray-50 rounded-lg">
        <div className="text-sm font-medium text-gray-700 mb-3">WWW Redirect</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <CheckBadge ok={results.technical.wwwRedirect.wwwRedirectsToNonWww || results.technical.wwwRedirect.nonWwwRedirectsToWww} label="Redirect configured" />
          <CheckBadge ok={results.technical.wwwRedirect.wwwRedirectsToNonWww || results.technical.wwwRedirect.nonWwwRedirectsToWww} label={results.technical.wwwRedirect.bothAccessible ? 'Both accessible (bad)' : 'Both versions not confirmed'} />
          <div className="text-sm text-gray-600">Preferred: <strong>{results.technical.wwwRedirect.preferredVersion}</strong></div>
        </div>
        {results.technical.wwwRedirect.issue && (
          <div className="mt-2 text-sm text-yellow-700 bg-yellow-50 p-2 rounded">{results.technical.wwwRedirect.issue}</div>
        )}
      </div>
    )}

    {/* HTTPS Redirect Check */}
    {results.technical.httpsRedirect && (
      <div className="mt-4 p-4 bg-gray-50 rounded-lg">
        <div className="text-sm font-medium text-gray-700 mb-3">HTTPS Redirect</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <CheckBadge ok={results.technical.httpsRedirect.httpRedirectsToHttps} label="HTTP redirects to HTTPS" />
          <CheckBadge ok={results.technical.httpsRedirect.httpsAccessible} label="HTTPS accessible" />
        </div>
        {results.technical.httpsRedirect.issue && (
          <div className="mt-2 text-sm text-red-700 bg-red-50 p-2 rounded">{results.technical.httpsRedirect.issue}</div>
        )}
      </div>
    )}

    <RobotsPanel results={results} />
    <LlmsPanel results={results} />
    {results.technical.hosting && <HostingPanel hosting={results.technical.hosting} />}
  </Section>
);


const TARGET_STATE: Record<string, string> = { ok: 'loads', redirect: 'redirects', broken: 'not found', unverified: 'could not be verified' };

/** What the page declares as canonical, and whether Google can use it. */
const CanonicalPanel = ({ results }: { results: AuditResult }) => {
  const c = results.technical.canonical;
  const t = c.target;
  const canonicalIssues = results.issues.filter((i) => /canonical|og-url-mismatch/.test(i.id));
  const failed = canonicalIssues.filter((i) => i.status !== 'warning');
  const relation = c.isSelf === true ? 'This page (self-referencing)' : c.isSelf === false ? (c.isCrossDomain ? 'Another domain' : 'Another URL') : 'Unknown: pasted HTML without a source URL';
  return (
    <div className="mt-4 p-4 bg-gray-50 rounded-lg">
      <div className="text-sm font-medium text-gray-700 mb-3 flex items-center gap-2">
        Canonical
        <span className={`px-2 py-0.5 rounded-full text-xs ${!c.href ? 'bg-yellow-100 text-yellow-700' : failed.length ? 'bg-red-100 text-red-700' : canonicalIssues.length ? 'bg-yellow-100 text-yellow-700' : 'bg-green-100 text-green-700'}`}>
          {!c.href ? 'Missing' : failed.length ? `${failed.length} problem${failed.length > 1 ? 's' : ''}` : canonicalIssues.length ? 'Check warnings' : 'OK'}
        </span>
      </div>
      {c.href ? (
        <dl className="grid grid-cols-1 md:grid-cols-[10rem_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-gray-500">URL</dt><dd className="break-all font-mono text-xs">{c.resolved || c.href}</dd>
          <dt className="text-gray-500">Points to</dt><dd>{relation}</dd>
          <dt className="text-gray-500">Declared in</dt><dd>{c.source === 'header' ? 'HTTP Link header' : '<head>'}{c.count > 1 ? ` (${c.count} tags)` : ''}{c.headerHref && c.source === 'html' ? ' and HTTP Link header' : ''}{c.bodyCount ? `; ${c.bodyCount} more in <body> (ignored)` : ''}</dd>
          {c.ogUrl && <><dt className="text-gray-500">og:url</dt><dd className="break-all font-mono text-xs">{c.ogUrl}</dd></>}
          {t && <><dt className="text-gray-500">Target check</dt><dd>{t.status ? `HTTP ${t.status}, ` : ''}{TARGET_STATE[t.state]}{t.location ? ` → ${t.location}` : ''}{t.state === 'ok' ? `${t.noindex ? ', noindex' : ', indexable'}${t.canonicalIsOther ? `, declares ${t.canonical} as canonical` : ', self-canonical'}${t.blockedByRobots ? ', blocked by robots.txt' : ''}` : ''}{t.error ? ` (${t.error})` : ''}</dd></>}
        </dl>
      ) : (
        <div className="text-sm text-gray-600">No canonical in &lt;head&gt; or the HTTP Link header{c.bodyCount ? ` (${c.bodyCount} found in <body>, which Google ignores)` : ''}.</div>
      )}
      {canonicalIssues.length > 0 && (
        <ul className="mt-3 space-y-1">
          {canonicalIssues.map((i) => (
            <li key={i.id} className={`text-sm p-2 rounded ${i.status === 'warning' ? 'bg-yellow-50 text-yellow-800' : 'bg-red-50 text-red-700'}`}>{i.issue}</li>
          ))}
        </ul>
      )}
    </div>
  );
};

const Badge = ({ tone, children }: { tone: 'green' | 'yellow' | 'red' | 'gray'; children: React.ReactNode }) => (
  <span className={`px-2 py-0.5 rounded-full text-xs ${{ green: 'bg-green-100 text-green-700', yellow: 'bg-yellow-100 text-yellow-700', red: 'bg-red-100 text-red-700', gray: 'bg-gray-100 text-gray-600' }[tone]}`}>{children}</span>
);

const Findings = ({ errors = [], warnings = [], notes = [] }: { errors?: string[]; warnings?: string[]; notes?: string[] }) =>
  errors.length + warnings.length + notes.length === 0 ? null : (
    <ul className="mt-3 space-y-1">
      {errors.map((e, i) => <li key={`e${i}`} className="text-sm p-2 rounded bg-red-50 text-red-700">{e}</li>)}
      {warnings.map((w, i) => <li key={`w${i}`} className="text-sm p-2 rounded bg-yellow-50 text-yellow-800">{w}</li>)}
      {notes.map((n, i) => <li key={`n${i}`} className="text-sm p-2 rounded bg-blue-50 text-blue-800">{n}</li>)}
    </ul>
  );

const ROBOTS_STATE: Record<string, { tone: 'green' | 'yellow' | 'red' | 'gray'; label: string; text: string }> = {
  found: { tone: 'green', label: 'Found', text: '' },
  missing: { tone: 'gray', label: 'Not published', text: 'No robots.txt (HTTP 404/410). Google then crawls everything; the file is optional.' },
  invalid: { tone: 'yellow', label: 'Not a robots.txt', text: 'The server answers with an HTML page instead of a text file (often a soft 404). Google reads it as an empty file: no rules.' },
  'server-error': { tone: 'red', label: 'Server error', text: 'robots.txt returns a server error. Google then stops crawling the whole site; after about 30 days it uses the last good copy, or crawls without rules if it has none.' },
  unverified: { tone: 'gray', label: 'Not verified', text: 'Could not be read (pasted HTML, a bot challenge, a timeout, or a 401/403/429 answer).' },
};

/** robots.txt: how the server answers, what Google reads from it, and syntax findings. */
const RobotsPanel = ({ results }: { results: AuditResult }) => {
  const r = results.technical.robotsTxt;
  const st = ROBOTS_STATE[r.state ?? (r.found ? 'found' : 'unverified')] ?? ROBOTS_STATE.unverified;
  return (
    <div className="mt-4 p-4 bg-gray-50 rounded-lg">
      <div className="text-sm font-medium text-gray-700 mb-3 flex items-center gap-2 flex-wrap">
        Robots.txt
        <Badge tone={st.tone}>{st.label}{r.status ? ` · HTTP ${r.status}` : ''}</Badge>
        {r.truncated && <Badge tone="yellow">Over 500 KiB: Google ignores the rest</Badge>}
        {(r.errors?.length || r.warnings?.length) ? <Badge tone="yellow">{(r.errors?.length ?? 0) + (r.warnings?.length ?? 0)} syntax finding(s)</Badge> : null}
      </div>
      {r.found ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <CheckBadge ok={!r.blocksAll} label={r.blocksAll ? 'Blocks Googlebot from the whole site' : 'No site-wide Googlebot block found'} />
            {!r.blocksAll && <CheckBadge ok={!r.blocksPage} label={r.blocksPage ? 'Blocks this page' : 'This page allowed'} />}
            <CheckBadge ok={r.hasSitemap} label="Has sitemap reference" />
          </div>
          <Findings errors={r.errors} warnings={r.warnings} notes={r.notes} />
          {r.content && (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm text-gray-600 hover:text-gray-800">View robots.txt content</summary>
              <pre className="mt-2 p-3 bg-gray-800 text-green-400 rounded text-xs overflow-auto max-h-48 whitespace-pre-wrap">{r.content}</pre>
            </details>
          )}
        </>
      ) : (
        <div className={`text-sm ${r.state === 'server-error' ? 'text-red-700' : 'text-gray-600'}`}>{st.text}</div>
      )}
    </div>
  );
};

/** llms.txt: presence, format per llmstxt.org, and whether its links still work. */
const LlmsPanel = ({ results }: { results: AuditResult }) => {
  const l = results.technical.llmsTxt;
  const v = l?.validation;
  const lc = l?.linkCheck;
  const problems = (v?.errors.length ?? 0) + (lc?.broken.length ?? 0);
  return (
    <div className="mt-4 p-4 bg-gray-50 rounded-lg">
      <div className="text-sm font-medium text-gray-700 mb-3 flex items-center gap-2 flex-wrap">
        LLMs.txt
        <Badge tone={l?.found ? (problems ? 'yellow' : 'green') : l?.softMissing ? 'yellow' : 'gray'}>{l?.found ? (problems ? 'Found, with problems' : 'Found') : l?.softMissing ? 'HTML page, not a text file' : 'Not published'}</Badge>
        {l?.fullTxt && <Badge tone="green">llms-full.txt too</Badge>}
      </div>
      {l?.found ? (
        <>
          <p className="text-xs text-gray-500 mb-3">A proposal (llmstxt.org) that some AI tools and agents read; no search engine is known to rank on it, so it does not affect the score.</p>
          {v && (
            <dl className="grid grid-cols-1 md:grid-cols-[10rem_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-gray-500">Title</dt><dd>{v.title || <span className="text-red-700">missing</span>}</dd>
              <dt className="text-gray-500">Summary</dt><dd>{v.summary || <span className="text-gray-400">none</span>}</dd>
              <dt className="text-gray-500">Sections</dt><dd>{v.sections.length ? v.sections.slice(0, 8).map((s) => `${s.title} (${s.links})`).join(', ') + (v.sections.length > 8 ? ', …' : '') : 'none'}</dd>
              <dt className="text-gray-500">Links</dt><dd>{v.linkCount}{v.markdownLinks ? `, ${v.markdownLinks} to Markdown versions` : ''}{v.otherHostLinks ? `, ${v.otherHostLinks} to other sites` : ''}</dd>
              {lc && <><dt className="text-gray-500">Link check</dt><dd>{lc.checked} checked: {lc.broken.length} dead, {lc.redirects.length} redirecting</dd></>}
              <dt className="text-gray-500">Size</dt><dd>{(v.bytes / 1024).toFixed(1)} KB{l.contentType ? ` · ${l.contentType}` : ''}</dd>
            </dl>
          )}
          <Findings errors={[...(v?.errors ?? []), ...(lc?.broken ?? []).slice(0, 5).map((b) => `Dead link: ${b.url} (HTTP ${b.status})`)]} warnings={v?.warnings} />
          {l.content && (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm text-gray-600 hover:text-gray-800">View llms.txt content</summary>
              <pre className="mt-2 p-3 bg-gray-800 text-green-400 rounded text-xs overflow-auto max-h-[500px] whitespace-pre-wrap">{l.content}</pre>
            </details>
          )}
        </>
      ) : (
        <div className="text-sm text-gray-600">
          {l?.softMissing ? 'The server answers /llms.txt with 200 and an HTML page. Serve plain text, or a 404 if there is no file. ' : 'llms.txt is optional; support varies and its absence is not a ranking defect. '}
          <a href="https://llmstxt.org/" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">Learn more</a>
        </div>
      )}
    </div>
  );
};

/** Where the site runs: provider, CDN, network owner, addresses, DNS. Informational. */
const HostingPanel = ({ hosting: h }: { hosting: NonNullable<AuditResult['technical']['hosting']> }) => (
  <div className="mt-4 p-4 bg-gray-50 rounded-lg">
    <div className="text-sm font-medium text-gray-700 mb-3 flex items-center gap-2 flex-wrap">
      Hosting
      {h.provider && <Badge tone="gray">{h.provider}</Badge>}
      {h.edge.map((e) => <Badge key={e.name} tone="gray">{e.name}</Badge>)}
    </div>
    <dl className="grid grid-cols-1 md:grid-cols-[10rem_1fr] gap-x-4 gap-y-1 text-sm">
      <dt className="text-gray-500">Hosting provider</dt><dd>{h.provider ?? (h.behindProxy ? 'Hidden behind the CDN' : 'Not recognised')}</dd>
      {h.edge.length > 0 && <><dt className="text-gray-500">CDN / platform</dt><dd>{h.edge.map((e) => `${e.name} (${e.evidence})`).join(', ')}</dd></>}
      {h.network && <><dt className="text-gray-500">Network owner</dt><dd>{[h.network.organization, h.network.name].filter(Boolean).join(' · ')}{h.network.country ? ` · ${h.network.country}` : ''}{h.network.registry ? ` (${h.network.registry})` : ''}</dd></>}
      <dt className="text-gray-500">IP addresses</dt><dd className="font-mono text-xs break-all">{[...h.ipv4, ...h.ipv6].join(', ') || '—'}</dd>
      {h.reverseDns && <><dt className="text-gray-500">Reverse DNS</dt><dd className="font-mono text-xs break-all">{h.reverseDns}</dd></>}
      {(h.server || h.poweredBy) && <><dt className="text-gray-500">Server software</dt><dd>{[h.server, h.poweredBy].filter(Boolean).join(' · ')}</dd></>}
      {h.nameServers.length > 0 && <><dt className="text-gray-500">Name servers</dt><dd className="font-mono text-xs break-all">{h.nameServers.join(', ')}{h.dnsProvider ? ` (${h.dnsProvider})` : ''}</dd></>}
    </dl>
    {h.notes.length > 0 && <ul className="mt-3 space-y-1">{h.notes.map((n, i) => <li key={i} className="text-xs text-gray-500">{n}</li>)}</ul>}
  </div>
);
