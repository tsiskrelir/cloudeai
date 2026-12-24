'use client';
// Project navigation in the groups of the platform plan: every entry opens the
// underlying report, either a section of this page or a section of the latest
// saved crawl report. Entries without data say why instead of linking nowhere.
import React from 'react';
import { card } from '../crawl/ui';

export interface NavCrawl { id: string; hasReport: boolean; completedAt: string | null; createdAt: string }

type Item = { label: string; page?: string; report?: string };
const GROUPS: { title: string; items: Item[] }[] = [
  { title: 'Project', items: [{ label: 'Overview', page: 'project-overview' }, { label: 'Site Health', page: 'site-health-history' }, { label: 'Crawl History', page: 'saved-crawls' }, { label: 'Project Settings', page: 'project-settings' }] },
  { title: 'Technical SEO', items: [
    { label: 'All URLs', report: 'urls' }, { label: 'Issues', report: 'findings' }, { label: 'Indexability', report: 'indexability' }, { label: 'Site Architecture', report: 'site-tree' },
    { label: 'Internal Links', report: 'linking' }, { label: 'Duplicate Content', report: 'duplicate-content' }, { label: 'Content Clusters', report: 'topics' }, { label: 'Canonicals', report: 'canonical-clusters' },
    { label: 'Redirects', report: 'redirects' }, { label: 'International SEO', report: 'hreflang' }, { label: 'Structured Data', report: 'structured-data' }, { label: 'Performance', report: 'sampled' },
    { label: 'Mobile and Rendering', report: 'sampled' }, { label: 'Images and Resources', report: 'resources' }, { label: 'Accessibility', report: 'sampled' }, { label: 'Sitemaps', report: 'segments' },
    { label: 'Server Logs', page: 'server-logs' }, { label: 'Custom Search and Extraction', report: 'extraction' },
  ] },
  { title: 'Search Performance', items: [{ label: 'Google Search Console', page: 'gsc' }, { label: 'Bing Webmaster Tools', page: 'bing' }, { label: 'Google Analytics 4', page: 'ga4' }, { label: 'Keyword Tracking', page: 'keywords' }, { label: 'Ranking Signals', page: 'ranking-signals' }] },
  { title: 'Off-page SEO', items: [{ label: 'Backlinks', page: 'backlinks' }, { label: 'Referring Domains', page: 'referring-domains' }, { label: 'Lost and Broken Backlinks', page: 'lost-backlinks' }, { label: 'Competitor Analysis', page: 'competitors' }, { label: 'Link Opportunities', page: 'link-opportunities' }] },
  { title: 'Content and AI Search', items: [{ label: 'Content Diagnostics', report: 'content-quality' }, { label: 'Content Opportunities', page: 'opportunities' }, { label: 'Trust and E-E-A-T', report: 'trust-signals' }, { label: 'AEO/GEO Readiness', report: 'ai-readiness' }, { label: 'AI Search Visibility', page: 'ai-visibility' }] },
  { title: 'Management', items: [{ label: 'Issues and Tasks', page: 'issues' }, { label: 'Reports', page: 'reports' }, { label: 'Integrations', page: 'connections' }] },
];

/** Section ids of the crawl report that the navigation links to (tests keep them in step with the report). */
export const REPORT_SECTIONS = [...new Set(GROUPS.flatMap((g) => g.items.map((i) => i.report).filter((x): x is string => !!x)))];
export const PAGE_SECTIONS = [...new Set(GROUPS.flatMap((g) => g.items.map((i) => i.page).filter((x): x is string => !!x)))];

const link = 'block py-1 text-[14px] text-ink underline decoration-[#8C93AD] underline-offset-2 hover:decoration-ink';

export function ProjectNav({ crawls }: { crawls: NavCrawl[] }) {
  const report = crawls.find((c) => c.hasReport) ?? null;
  const when = report ? new Date(report.completedAt ?? report.createdAt).toLocaleDateString('en-GB', { dateStyle: 'medium' }) : null;
  const goPage = (e: React.MouseEvent, id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    e.preventDefault();
    if (el instanceof HTMLDetailsElement) el.open = true;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${id}`);
  };
  return (
    <nav aria-label="Project sections" className={`mt-5 ${card} p-4`}>
      <p className="m-0 mb-3 text-[13px] text-ink-muted">{report ? `Technical and content entries open the latest saved crawl report (${when}).` : 'Technical and content entries open a saved crawl report: run a background crawl, or save a finished browser crawl to this project.'}</p>
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 min-[1200px]:grid-cols-3">
        {GROUPS.map((g) => (
          <div key={g.title}>
            <h3 className="m-0 mb-1 text-[13px] font-semibold uppercase tracking-[0.06em] text-ink-muted">{g.title}</h3>
            <ul className={`m-0 p-0 list-none ${g.items.length > 8 ? 'columns-2 gap-4' : ''}`}>
              {g.items.map((i) => (
                <li key={i.label} className="break-inside-avoid">
                  {i.page ? <a className={link} href={`#${i.page}`} onClick={(e) => goPage(e, i.page!)}>{i.label}</a>
                    : report ? <a className={link} href={`/?report=${report.id}&section=${i.report}`}>{i.label}</a>
                      : <span className="block py-1 text-[14px] text-ink-muted" aria-disabled="true" title="Needs a saved crawl report">{i.label}</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}
