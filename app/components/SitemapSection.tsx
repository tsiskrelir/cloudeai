'use client';

import React from 'react';
import { Icons } from './Icons';
import { COLORS } from './constants';
import { Section } from './Section';
import { SiteTreeView } from './SiteTreeView';
import type { AuditResult } from './types';

interface SitemapSectionProps {
  results: AuditResult;
  expanded: Record<string, boolean>;
  setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}

export const SitemapSection = ({ results, expanded, setExpanded }: SitemapSectionProps) => (
  <Section title="Sitemap & Site Structure" icon={Icons.Sitemap} id="sitemap" expanded={expanded} setExpanded={setExpanded} badge={results.technical.siteTree ? <span className="px-2 py-0.5 rounded-full text-sm" style={{ backgroundColor: `${COLORS.secondary}20`, color: COLORS.primary }}>{results.technical.siteTree.totalUrls} URLs</span> : null}>
    <div className="mt-4 space-y-4">
      {/* Sitemap Status */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className={`p-4 rounded-lg text-center ${results.technical.sitemap?.found ? 'bg-green-50' : 'bg-red-50'}`}>
          <div className={`text-2xl font-bold ${results.technical.sitemap?.found ? 'text-green-700' : 'text-red-700'}`}>{results.technical.sitemap?.found ? '✓' : '✗'}</div>
          <div className="text-sm text-gray-500">Sitemap Found</div>
        </div>
        <div className="p-4 bg-gray-50 rounded-lg text-center">
          <div className="text-2xl font-bold" style={{ color: COLORS.primary }}>{results.technical.sitemap?.urlCount || 0}</div>
          <div className="text-sm text-gray-500">URLs in Sitemap</div>
        </div>
        <div className={`p-4 rounded-lg text-center ${results.technical.sitemap?.pageInSitemap ? 'bg-green-50' : 'bg-yellow-50'}`}>
          <div className={`text-2xl font-bold ${results.technical.sitemap?.pageInSitemap ? 'text-green-700' : 'text-yellow-700'}`}>{results.technical.sitemap?.pageInSitemap === undefined ? '?' : results.technical.sitemap.pageInSitemap ? '✓' : '✗'}</div>
          <div className="text-sm text-gray-500">Page in Sitemap</div>
        </div>
        <div className={`p-4 rounded-lg text-center ${results.technical.robotsTxt?.found ? 'bg-green-50' : 'bg-yellow-50'}`}>
          <div className={`text-2xl font-bold ${results.technical.robotsTxt?.found ? 'text-green-700' : 'text-yellow-700'}`}>{results.technical.robotsTxt?.found ? '✓' : '✗'}</div>
          <div className="text-sm text-gray-500">Robots.txt</div>
        </div>
      </div>

      {/* Sitemap URL */}
      {results.technical.sitemap?.url && (
        <div className="p-3 rounded-lg" style={{ backgroundColor: `${COLORS.secondary}10` }}>
          <span className="text-sm text-gray-600">Sitemap URL: </span>
          <code className="text-sm" style={{ color: COLORS.primary }}>{results.technical.sitemap.url}</code>
        </div>
      )}

      <SitemapValidation results={results} />

      {/* Site Tree if available */}
      {results.technical.siteTree && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="p-4 rounded-lg text-center" style={{ backgroundColor: `${COLORS.primary}10` }}>
              <div className="text-2xl font-bold" style={{ color: COLORS.primary }}>{results.technical.siteTree.totalUrls}</div>
              <div className="text-sm text-gray-500">Total in Sitemap</div>
            </div>
            <div className="p-4 rounded-lg text-center" style={{ backgroundColor: `${COLORS.accent}15` }}>
              <div className="text-2xl font-bold" style={{ color: COLORS.primary }}>{results.technical.siteTree.displayedUrls || results.technical.siteTree.sitemapUrls.length}</div>
              <div className="text-sm text-gray-500">Displayed</div>
            </div>
            <div className="p-4 rounded-lg text-center bg-gray-50">
              <div className="text-2xl font-bold text-gray-700">{results.technical.siteTree.sitemapUrls.length}</div>
              <div className="text-sm text-gray-500">Tree URLs</div>
            </div>
            <div className={`p-4 rounded-lg text-center ${results.technical.siteTree.issues.length > 0 ? 'bg-red-50' : 'bg-green-50'}`}>
              <div className={`text-2xl font-bold ${results.technical.siteTree.issues.length > 0 ? 'text-red-700' : 'text-green-700'}`}>{results.technical.siteTree.issues.length}</div>
              <div className="text-sm text-gray-500">Issues</div>
            </div>
          </div>

          {results.technical.siteTree.totalUrls > (results.technical.siteTree.displayedUrls || results.technical.siteTree.sitemapUrls.length) && (
            <div className="p-3 rounded-lg bg-blue-50 text-sm text-blue-700">
              Showing {results.technical.siteTree.displayedUrls || results.technical.siteTree.sitemapUrls.length} of {results.technical.siteTree.totalUrls} total URLs in sitemap for performance.
            </div>
          )}

          {results.technical.siteTree.currentPagePath.length > 0 && (
            <div className="p-4 rounded-lg" style={{ backgroundColor: `${COLORS.accent}15` }}>
              <div className="text-sm font-medium mb-2" style={{ color: COLORS.primary }}>Current Page Location:</div>
              <div className="flex items-center gap-2 flex-wrap font-mono text-sm">
                {results.technical.siteTree.currentPagePath.map((segment, i) => (
                  <React.Fragment key={i}>
                    {i > 0 && <Icons.ChevronRight />}
                    <span className={i === results.technical.siteTree!.currentPagePath.length - 1 ? 'font-bold' : ''} style={{ color: i === results.technical.siteTree!.currentPagePath.length - 1 ? COLORS.primary : '#6b7280' }}>{segment || '/'}</span>
                  </React.Fragment>
                ))}
              </div>
            </div>
          )}

          <div className="p-4 bg-gray-50 rounded-lg max-h-96 overflow-auto border" style={{ borderColor: `${COLORS.primary}20` }}>
            <div className="text-sm font-medium mb-3" style={{ color: COLORS.primary }}>Site Structure Tree:</div>
            <SiteTreeView node={results.technical.siteTree.tree} />
          </div>

          {results.technical.siteTree.issues.length > 0 && (
            <div className="p-4 bg-red-50 rounded-lg border border-red-200">
              <div className="text-sm font-medium text-red-800 mb-2">Sitemap Issues Found:</div>
              <div className="space-y-2">
                {results.technical.siteTree.issues.map((issue, i) => (
                  <div key={i} className="flex items-center gap-2 text-sm">
                    <span className={issue.status === 404 ? 'text-red-600' : 'text-yellow-600'}>•</span>
                    <code className="bg-white/50 px-2 py-1 rounded truncate max-w-md">{issue.url}</code>
                    <span className="text-gray-600">— {issue.issue}</span>
                    {issue.status && <span className={`px-2 py-0.5 rounded text-xs ${issue.status === 404 ? 'bg-red-200 text-red-700' : 'bg-yellow-200 text-yellow-700'}`}>{issue.status}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {!results.technical.siteTree && results.fetchMethod === 'html' && (
        <div className="p-4 rounded-lg" style={{ backgroundColor: `${COLORS.secondary}10` }}>
          <div className="text-sm" style={{ color: COLORS.primary }}>
            <strong>Note:</strong> Site tree visualization requires URL mode. Use &quot;By URL&quot; input to see the full site structure.
          </div>
        </div>
      )}
    </div>
  </Section>
);


const FINDING_LABELS: [keyof NonNullable<AuditResult['technical']['sitemap']['findings']>, string, 'red' | 'yellow'][] = [
  ['malformed', 'Invalid XML', 'red'], ['oversized', 'Over 50,000 URLs or 50 MB', 'red'], ['invalidUrls', 'Not absolute http(s) URLs', 'red'],
  ['otherHost', 'URLs on another host', 'red'], ['insecure', 'http:// URLs in an https sitemap', 'yellow'], ['duplicates', 'Duplicate URLs', 'yellow'],
  ['badLastmod', 'Invalid or future <lastmod>', 'yellow'], ['wrongNamespace', 'Missing sitemaps.org namespace', 'yellow'], ['empty', 'Empty files', 'yellow'],
];

/** What was read, and what is wrong in the files and in a sample of the listed pages. */
const SitemapValidation = ({ results }: { results: AuditResult }) => {
  const sm = results.technical.sitemap;
  const sample = results.technical.sitemapValidation;
  if (!sm?.found) return null;
  const rows: { label: string; count: number; examples: string[]; tone: 'red' | 'yellow' }[] = [];
  for (const [key, label, tone] of FINDING_LABELS) {
    const f = sm.findings?.[key];
    if (f?.count) rows.push({ label, count: f.count, examples: f.examples, tone });
  }
  if (sm.blockedByRobots?.count) rows.push({ label: 'Blocked by robots.txt', count: sm.blockedByRobots.count, examples: sm.blockedByRobots.examples, tone: 'red' });
  if (sample) {
    if (sample.notFound.length) rows.push({ label: `Sample: 404/410 (of ${sample.checked})`, count: sample.notFound.length, examples: sample.notFound.map((x) => `${x.url} → ${x.status}`), tone: 'red' });
    if (sample.noindex?.length) rows.push({ label: `Sample: noindex (of ${sample.checked})`, count: sample.noindex.length, examples: sample.noindex.map((x) => `${x.url}: ${x.source}`), tone: 'red' });
    if (sample.canonicalElsewhere?.length) rows.push({ label: `Sample: canonical to another URL (of ${sample.checked})`, count: sample.canonicalElsewhere.length, examples: sample.canonicalElsewhere.map((x) => `${x.url} → ${x.canonical}`), tone: 'yellow' });
    if (sample.redirects.length) rows.push({ label: `Sample: redirects (of ${sample.checked})`, count: sample.redirects.length, examples: sample.redirects.map((x) => `${x.url} → ${x.location}`), tone: 'yellow' });
  }
  return (
    <div className="p-4 bg-gray-50 rounded-lg">
      <div className="text-sm font-medium text-gray-700 mb-2">Sitemap validation</div>
      <div className="text-sm text-gray-600">
        Read {sm.sitemapCount ?? 0} file(s){sm.discoveredBy === 'common-location' ? ', found at a usual location (robots.txt names no sitemap)' : sm.discoveredBy === 'robots' ? ', listed in robots.txt' : ''}
        {sm.truncated ? '. Stopped early (time, file or URL limit, or a file failed to load): counts cover what was read.' : '.'}
        {sample ? ` Checked ${sample.checked} listed pages for status, noindex and canonical.` : ''}
      </div>
      {rows.length === 0 ? (
        <div className="mt-2 text-sm text-green-700">No problems found in the files{sample ? ' or the sampled pages' : ''}.</div>
      ) : (
        <ul className="mt-3 space-y-2">
          {rows.map((r) => (
            <li key={r.label} className={`text-sm p-2 rounded ${r.tone === 'red' ? 'bg-red-50 text-red-800' : 'bg-yellow-50 text-yellow-800'}`}>
              <strong>{r.label}: {r.count}</strong>
              {r.examples.length > 0 && <ul className="mt-1 font-mono text-xs break-all">{r.examples.slice(0, 3).map((e) => <li key={e}>{e}</li>)}</ul>}
            </li>
          ))}
        </ul>
      )}
      {sm.errors && sm.errors.length > 0 && (
        <details className="mt-2"><summary className="cursor-pointer text-xs text-gray-500">Files that could not be read ({sm.errors.length})</summary>
          <ul className="mt-1 text-xs text-gray-500 font-mono break-all">{sm.errors.map((e) => <li key={e}>{e}</li>)}</ul>
        </details>
      )}
    </div>
  );
};
