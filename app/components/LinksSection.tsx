'use client';

import React from 'react';
import { Icons } from './Icons';
import { COLORS, safeHref } from './constants';
import { Section } from './Section';
import type { AuditResult } from './types';
import type { LinkItem } from '@/lib/audit/types';
import { linkCheckView } from '@/lib/audit/linkCheck';

interface LinksSectionProps {
  results: AuditResult;
  expanded: Record<string, boolean>;
  setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}

export const LinksSection = ({ results, expanded, setExpanded }: LinksSectionProps) => {
  const emptyBroken = results.links.brokenList || [];
  // With the full link check attached, its results replace the audit's sample.
  const full = linkCheckView(results);
  const fromFull = (kind: 'internal' | 'external') => full!.rows.filter((r) => r.kind === kind && ['broken', 'unreachable', 'server-error'].includes(r.state)).map((r) => ({ href: r.href, text: r.text, status: r.finalStatus }));
  const brokenInternal = full ? fromFull('internal') : results.links.brokenInternalList || [];
  const brokenExternal = full ? fromFull('external') : results.links.brokenExternalList || [];
  const redirectedLinks = full ? full.rows.filter((r) => r.kind === 'internal' && r.state === 'redirect').map((r) => ({ href: r.href, text: r.text, status: r.status, location: r.chain[1]?.url ?? r.finalUrl ?? '' })) : results.links.redirectList || [];
  const totalBrokenCount = emptyBroken.length + brokenInternal.length + brokenExternal.length;

  return (
    <Section title="Links" icon={Icons.Link} id="links" expanded={expanded} setExpanded={setExpanded}>
      <div className="grid grid-cols-2 md:grid-cols-7 gap-4 mt-4">
        <div className="text-center p-4 rounded-lg" style={{ backgroundColor: `${COLORS.primary}10` }}><div className="text-2xl font-bold" style={{ color: COLORS.primary }}>{results.links.total}</div><div className="text-sm text-gray-600">Total</div></div>
        <div className="text-center p-4 bg-green-50 rounded-lg"><div className="text-2xl font-bold text-green-700">{results.links.internal}</div><div className="text-sm text-green-600">Internal</div></div>
        <div className="text-center p-4 rounded-lg" style={{ backgroundColor: `${COLORS.secondary}15` }}><div className="text-2xl font-bold" style={{ color: COLORS.primary }}>{results.links.external}</div><div className="text-sm text-gray-600">External</div></div>
        <div className={`text-center p-4 rounded-lg ${totalBrokenCount > 0 ? 'bg-red-50' : 'bg-gray-50'}`}><div className={`text-2xl font-bold ${totalBrokenCount > 0 ? 'text-red-700' : 'text-gray-700'}`}>{totalBrokenCount}</div><div className="text-sm text-gray-600">Broken</div></div>
        <div className={`text-center p-4 rounded-lg ${redirectedLinks.length > 0 ? 'bg-orange-50' : 'bg-gray-50'}`}><div className={`text-2xl font-bold ${redirectedLinks.length > 0 ? 'text-orange-700' : 'text-gray-700'}`}>{redirectedLinks.length}</div><div className="text-sm text-gray-600">Redirected</div></div>
        <div className={`text-center p-4 rounded-lg ${results.links.genericAnchors > 0 ? 'bg-yellow-50' : 'bg-gray-50'}`}><div className={`text-2xl font-bold ${results.links.genericAnchors > 0 ? 'text-yellow-700' : 'text-gray-700'}`}>{results.links.genericAnchors}</div><div className="text-sm text-gray-600">Generic</div></div>
        <div className="text-center p-4 bg-gray-50 rounded-lg"><div className="text-2xl font-bold text-gray-700">{results.links.nofollow}</div><div className="text-sm text-gray-600">Nofollow</div></div>
      </div>
      {(results.links.samePage > 0 || results.links.contact > 0 || results.links.other > 0) && (
        <p className="mt-2 text-xs text-gray-500">
          Total also counts {results.links.samePage} same-page anchors (#…), {results.links.contact} email/phone links and {results.links.other} other links (javascript:, empty).
        </p>
      )}

      {/* Internal Links */}
      {results.links.internalUrls && results.links.internalUrls.length > 0 && (
        <LinkList title="Internal links" tone="green" links={results.links.internalUrls} baseUrl={results.url} total={results.links.internalTargetCount} />
      )}

      {/* External Links */}
      {results.links.externalUrls && results.links.externalUrls.length > 0 && (
        <LinkList title="External links" tone="blue" links={results.links.externalUrls} baseUrl={results.url} total={results.links.externalTargetCount} />
      )}

      {/* Redirected Links (301/302) */}
      {redirectedLinks.length > 0 && (
        <div className="mt-4">
          <details className="group" open>
            <summary className="cursor-pointer font-medium text-orange-800 hover:text-orange-600">
              Redirected Links ({redirectedLinks.length}) <span className="text-gray-400 text-sm">click to expand/collapse</span>
            </summary>
            <div className="mt-2 p-4 bg-orange-50 border border-orange-200 rounded-lg max-h-64 overflow-auto">
              <div className="space-y-2">
                {redirectedLinks.map((link: { href: string; text?: string; status: number; location: string }, i: number) => (
                  <div key={`redirect-${i}`} className="p-2 bg-white rounded text-sm border border-orange-100">
                    <code className="text-orange-700 break-all">{link.href}</code>
                    {link.text && <span className="text-gray-500 ml-2">- {link.text}</span>}
                    <div className="text-xs text-orange-600 mt-1">HTTP {link.status} → {link.location}</div>
                  </div>
                ))}
              </div>
            </div>
          </details>
        </div>
      )}

      {/* Broken Links */}
      {totalBrokenCount > 0 && (
        <div className="mt-4">
          <details className="group" open>
            <summary className="cursor-pointer font-medium text-red-800 hover:text-red-600">
              Broken Links ({totalBrokenCount}) <span className="text-gray-400 text-sm">click to expand/collapse</span>
            </summary>
            <div className="mt-2 p-4 bg-red-50 border border-red-200 rounded-lg max-h-64 overflow-auto">
              <div className="space-y-2">
                {emptyBroken.map((link: { href: string; text?: string; reason?: string }, i: number) => (
                  <div key={`empty-${i}`} className="p-2 bg-white rounded text-sm border border-red-100">
                    <code className="text-red-700 break-all">{link.href || '(empty)'}</code>
                    {link.text && <span className="text-gray-500 ml-2">- {link.text}</span>}
                    {link.reason && <div className="text-xs text-red-600 mt-1">{link.reason}</div>}
                  </div>
                ))}
                {brokenInternal.map((link: { href: string; text?: string; status: number }, i: number) => (
                  <div key={`int-${i}`} className="p-2 bg-white rounded text-sm border border-red-100">
                    <code className="text-red-700 break-all">{link.href}</code>
                    {link.text && <span className="text-gray-500 ml-2">- {link.text}</span>}
                    <div className="text-xs text-red-600 mt-1">{link.status ? `HTTP ${link.status}` : 'No answer (domain not found)'} - Internal link broken</div>
                  </div>
                ))}
                {brokenExternal.map((link: { href: string; text?: string; status: number }, i: number) => (
                  <div key={`ext-${i}`} className="p-2 bg-white rounded text-sm border border-red-100">
                    <code className="text-red-700 break-all">{link.href}</code>
                    {link.text && <span className="text-gray-500 ml-2">- {link.text}</span>}
                    <div className="text-xs text-red-600 mt-1">{link.status ? `HTTP ${link.status}` : 'No answer (domain not found)'} - External link broken</div>
                  </div>
                ))}
              </div>
            </div>
          </details>
        </div>
      )}

      {/* Generic Anchors */}
      {results.links.genericAnchorsList && results.links.genericAnchorsList.length > 0 && (
        <div className="mt-4 p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
          <div className="font-medium text-yellow-800 mb-2">Generic Anchor Text (SEO Issue)</div>
          <div className="space-y-1 max-h-32 overflow-auto">
            {results.links.genericAnchorsList.map((link, i) => (
              <div key={i} className="text-sm text-yellow-700">
                &quot;{link.text}&quot; → <span className="text-gray-600 break-all">{link.href}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Section>
  );
};

const REL_STYLE: Record<string, string> = {
  nofollow: 'bg-gray-200 text-gray-800', sponsored: 'bg-purple-100 text-purple-800', ugc: 'bg-indigo-100 text-indigo-800',
  noopener: 'bg-gray-100 text-gray-600', noreferrer: 'bg-gray-100 text-gray-600', external: 'bg-gray-100 text-gray-600',
};

/** One row per target URL: how often it is linked, with which anchor texts and attributes. */
const LinkList = ({ title, tone, links, baseUrl, total }: { title: string; tone: 'green' | 'blue'; links: LinkItem[]; baseUrl: string; total?: number }) => {
  const nofollow = links.filter((l) => /\b(nofollow|sponsored|ugc)\b/.test(l.rel || '')).length;
  return (
    <div className="mt-4">
      <details className="group">
        <summary className={`cursor-pointer font-medium ${tone === 'green' ? 'text-green-800 hover:text-green-600' : 'text-blue-900 hover:text-blue-700'}`}>
          {title} ({links.length}{total && total > links.length ? ` of ${total}` : ''} URLs{nofollow ? `, ${nofollow} nofollow/sponsored/ugc` : ''}) <span className="text-gray-400 text-sm">click to expand</span>
        </summary>
        <div className={`mt-2 border rounded-lg max-h-96 overflow-auto ${tone === 'green' ? 'border-green-200' : 'border-blue-200'}`}>
          <table className="w-full text-sm">
            <thead className={`sticky top-0 text-left text-xs text-gray-600 ${tone === 'green' ? 'bg-green-50' : 'bg-blue-50'}`}>
              <tr><th className="p-2">URL</th><th className="p-2">Anchor text</th><th className="p-2">Attributes</th><th className="p-2 text-right">Links</th></tr>
            </thead>
            <tbody className="divide-y divide-gray-100 bg-white">
              {links.map((link) => (
                <tr key={link.href} className="align-top">
                  <td className="p-2 break-all max-w-md">
                    <a href={safeHref(link.href, baseUrl)} target="_blank" rel="noopener noreferrer" className={`hover:underline ${tone === 'green' ? 'text-green-700' : 'text-blue-700'}`}>{link.href}</a>
                    {link.otherHost && <span className="ml-1 text-xs text-gray-500">(other host, same site)</span>}
                  </td>
                  <td className="p-2 text-gray-700">{(link.anchors?.length ? link.anchors : [link.text]).filter(Boolean).map((a, i) => <div key={i} className={a.startsWith('[') ? 'italic text-gray-500' : ''}>{a}</div>)}{!link.text && !link.anchors?.length && <span className="italic text-red-600">no anchor text</span>}</td>
                  <td className="p-2">
                    <div className="flex flex-wrap gap-1">
                      {(link.rel || '').split(' ').filter(Boolean).map((r) => <span key={r} className={`px-1.5 py-0.5 rounded text-xs ${REL_STYLE[r] || 'bg-gray-100 text-gray-600'}`}>{r}</span>)}
                      {link.target && <span className="px-1.5 py-0.5 rounded text-xs bg-amber-50 text-amber-800">target={link.target}</span>}
                      {!link.rel && !link.target && <span className="text-xs text-gray-400">follow</span>}
                    </div>
                  </td>
                  <td className="p-2 text-right text-gray-600">{link.count ?? 1}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
};
