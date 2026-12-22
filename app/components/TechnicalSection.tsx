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

    {/* Robots.txt Validation */}
    <div className="mt-4 p-4 bg-gray-50 rounded-lg">
      <div className="text-sm font-medium text-gray-700 mb-3 flex items-center gap-2">
        Robots.txt
        <span className={`px-2 py-0.5 rounded-full text-xs ${results.technical.robotsTxt.found ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-700'}`}>
          {results.technical.robotsTxt.found ? 'Found' : 'Missing or unverified'}
        </span>
      </div>
      {results.technical.robotsTxt.found ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <CheckBadge ok={!results.technical.robotsTxt.blocksAll} label={results.technical.robotsTxt.blocksAll ? 'Blocks Googlebot from the whole site' : 'No site-wide Googlebot block found'} />
            {!results.technical.robotsTxt.blocksAll && <CheckBadge ok={!results.technical.robotsTxt.blocksPage} label={results.technical.robotsTxt.blocksPage ? 'Blocks this page' : 'This page allowed'} />}
            <CheckBadge ok={results.technical.robotsTxt.hasSitemap} label="Has sitemap reference" />
            <span className="text-sm text-gray-600">Sitemap: {results.technical.sitemap.found ? 'Found' : 'Missing or unverified'}</span>
          </div>
          {results.technical.robotsTxt.content && (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm text-gray-600 hover:text-gray-800">View robots.txt content</summary>
              <pre className="mt-2 p-3 bg-gray-800 text-green-400 rounded text-xs overflow-auto max-h-48 whitespace-pre-wrap">{results.technical.robotsTxt.content}</pre>
            </details>
          )}
        </>
      ) : (
        <div className="text-sm text-gray-500">
          {results.technical.robotsTxt.state === 'missing' ? 'robots.txt returned 404/410. Optional file.' : 'robots.txt not verified (pasted HTML or unavailable).'}
        </div>
      )}
    </div>

    {/* LLMs.txt */}
    <div className="mt-4 p-4 bg-gray-50 rounded-lg">
      <div className="text-sm font-medium text-gray-700 mb-3 flex items-center gap-2">
        LLMs.txt
        <span className={`px-2 py-0.5 rounded-full text-xs ${results.technical.llmsTxt?.found ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
          {results.technical.llmsTxt?.found ? 'Found' : 'Missing or unverified'}
        </span>
      </div>
      {results.technical.llmsTxt?.found ? (
        <>
          <p className="text-xs text-gray-500 mb-3">Informational: Google does not use llms.txt and other AI engines give it little weight, so it does not affect the score. Its consistency with the rest of the site is checked under AI Search (GEO).</p>
          {results.technical.llmsTxt.content && (
            <details>
              <summary className="cursor-pointer text-sm text-gray-600 hover:text-gray-800">View llms.txt content</summary>
              <pre className="mt-2 p-3 bg-gray-800 text-green-400 rounded text-xs overflow-auto max-h-[500px] whitespace-pre-wrap">{results.technical.llmsTxt.content}</pre>
            </details>
          )}
        </>
      ) : (
        <div className="text-sm text-gray-500">
          llms.txt is optional; support varies and its absence is not a ranking defect. <a href="https://llmstxt.org/" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">Learn more</a>
        </div>
      )}
    </div>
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
