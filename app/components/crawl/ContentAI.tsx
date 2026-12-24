'use client';
// Content and AI sections of the crawl report: content quality by page kind,
// topics and internal link opportunities, link distribution, trust signals
// (often discussed as E-E-A-T) and readiness for answer engines and AI search.
// None of these sections changes the site health score.
import React, { useMemo, useState } from 'react';
import type { CrawlRecord } from '@/lib/crawl/engine';
import type { UrlRow } from '@/lib/crawl/analyze';
import type { ContentReport, LinkingReport, PageKind } from '@/lib/crawl/content';
import { analyseTrust, TRUST_PROFILES, type TrustReport, type ReadinessReport, type SignalRow, type CheckStatus, type TrustProfile } from '@/lib/crawl/trust';
import type { AiAccessResult } from '@/lib/crawl/aiAccess';
import { btn, H2 } from '../shell/Brand';
import { card, Url, Paged } from './ui';

const KIND: Record<PageKind, string> = { home: 'Home pages', article: 'Articles', product: 'Products', category: 'Categories and listings', service: 'Service and other pages', about: 'About pages', contact: 'Contact pages', utility: 'Legal and utility pages' };
const STATUS: Record<CheckStatus, [string, string]> = { ok: ['#DDF5C8', 'Present'], partial: ['#FFEDBD', 'Partly'], missing: ['#FFE0D6', 'Not found'], info: ['#E6EAF4', 'For information'], untested: ['#E6EAF4', 'Not tested'] };

function Status({ s }: { s: CheckStatus }) {
  const [bg, label] = STATUS[s];
  return <span className="inline-block px-2 py-0.5 rounded-md text-[13px] font-semibold text-ink whitespace-nowrap" style={{ background: bg }}>{label}</span>;
}
function Note({ children }: { children: React.ReactNode }) {
  return <p className="mt-1 mb-0 text-ink-muted max-w-[85ch]">{children}</p>;
}
function Table({ caption, head, children, min = 720 }: { caption: string; head: string[]; children: React.ReactNode; min?: number }) {
  return (
    <div className={`mt-4 ${card} overflow-x-auto`}>
      <table className="data-table w-full" style={{ minWidth: min }}>
        <caption className="text-left px-4 pt-3 font-semibold">{caption}</caption>
        <thead><tr>{head.map((h, i) => <th key={h} scope="col" className={i > 0 && /^(Pages|Words|Share|Links|Depth|Similarity|Avg|Outlinks|Inlinks|Link score|Threshold|Thin|Median)/.test(h) ? 'text-right' : undefined}>{h}</th>)}</tr></thead>
        {children}
      </table>
    </div>
  );
}
const Empty = ({ cols, text }: { cols: number; text: string }) => <tbody><tr><td colSpan={cols} className="text-ink-muted">{text}</td></tr></tbody>;
const pc = (x: number) => `${Math.round(x * 100)}%`;
const n = (x: number) => <span className="tabular-nums">{x}</span>;

/* ------------------------------------------------------------ content quality */

export function ContentQuality({ c }: { c: ContentReport }) {
  return (
    <section id="content-quality" className="scroll-mt-4">
      <H2>Content by page kind</H2>
      <Note>Page kinds come from URLs and structured data. Word counts are the main content without navigation, header and footer. The thresholds for thin content are rules of thumb per kind, not limits used by search engines: a short page that fully answers its question is fine.</Note>
      <Table caption="Indexable pages by kind" head={['Kind', 'Pages', 'Median words', 'Thin threshold', 'Thin pages']}>
        {c.kinds.length ? <tbody>{c.kinds.map((k) => <tr key={k.kind}><td>{KIND[k.kind]}</td><td className="text-right">{n(k.pages)}</td><td className="text-right">{n(k.medianWords)}</td><td className="text-right">{k.threshold == null ? 'not checked' : `${k.threshold} words`}</td><td className="text-right">{n(k.thin)}</td></tr>)}</tbody> : <Empty cols={5} text="No indexable HTML page yet." />}
      </Table>
      <Table caption={`Thin pages (${c.thin.length})`} head={['URL', 'Kind', 'Words', 'Threshold']}>
        {c.thin.length ? <Paged items={c.thin} size={50} render={(s) => <tbody>{s.map((t) => <tr key={t.url}><td><Url u={t.url} /></td><td>{KIND[t.kind]}</td><td className="text-right">{n(t.words)}</td><td className="text-right">{n(t.threshold)}</td></tr>)}</tbody>} /> : <Empty cols={4} text="No indexable page is below the threshold of its kind." />}
      </Table>
      <h3 className="mt-6 mb-0 text-[18px] font-semibold">Main content versus template</h3>
      <Note>Share of each page’s text that is main content{c.medianMainShare != null ? `; median across the site: ${pc(c.medianMainShare)}` : ''}. Pages listed below have under 20% main content among at least 200 words of text, so navigation, footers and widgets dominate. Repeated paragraphs inside the main content are listed as template text.</Note>
      <Table caption={`Pages dominated by template text (${c.boilerplate.length})`} head={['URL', 'Main words', 'All words', 'Share']}>
        {c.boilerplate.length ? <Paged items={c.boilerplate} size={50} render={(s) => <tbody>{s.map((b) => <tr key={b.url}><td><Url u={b.url} /></td><td className="text-right">{n(b.words)}</td><td className="text-right">{n(b.textWords)}</td><td className="text-right">{pc(b.share)}</td></tr>)}</tbody>} /> : <Empty cols={4} text="No page found." />}
      </Table>
      <Table caption={`Text repeated in the main content of many pages (${c.template.length})`} head={['Text', 'Pages', 'Share', 'Examples']} min={860}>
        {c.template.length ? <tbody>{c.template.map((t, i) => <tr key={i}><td className="max-w-[420px]">{t.text.slice(0, 220)}{t.text.length > 220 ? '…' : ''}</td><td className="text-right">{n(t.pages)}</td><td className="text-right">{pc(t.share)}</td><td><ul className="m-0 p-0 list-none">{t.examples.slice(0, 3).map((u) => <li key={u}><Url u={u} /></li>)}</ul></td></tr>)}</tbody> : <Empty cols={4} text="No paragraph repeats on 20% or more of the pages." />}
      </Table>
      <h3 className="mt-6 mb-0 text-[18px] font-semibold">Freshness</h3>
      <Note>Dates from structured data, meta tags and &lt;time&gt; elements (update date first). {c.freshness.dated} pages are dated, {c.freshness.undated} are not. Age alone is no problem; it matters where facts, prices or laws change.</Note>
      <ul className="mt-3 p-0 list-none flex flex-wrap gap-x-6 gap-y-1 text-[15px]">{c.freshness.buckets.map((b) => <li key={b.label}><strong className="tabular-nums">{b.pages}</strong> {b.label.toLowerCase()}</li>)}</ul>
      <Table caption={`Possibly outdated (${c.freshness.stale.length})`} head={['URL', 'Title', 'Why']}>
        {c.freshness.stale.length ? <Paged items={c.freshness.stale} size={50} render={(s) => <tbody>{s.map((x) => <tr key={x.url}><td><Url u={x.url} /></td><td>{x.title}</td><td>{x.why}</td></tr>)}</tbody>} /> : <Empty cols={3} text="No article older than two years and no title naming a past year." />}
      </Table>
      <h3 className="mt-6 mb-0 text-[18px] font-semibold">Search intent (hypothesis)</h3>
      <Note>Inferred from title, H1, URL and markup; to be confirmed with the queries the pages receive in Search Console.</Note>
      <ul className="mt-3 p-0 list-none flex flex-wrap gap-x-6 gap-y-1 text-[15px]">{c.intents.map((i) => <li key={i.intent}><strong className="tabular-nums">{i.pages}</strong> {i.intent}</li>)}{!c.intents.length && <li className="text-ink-muted">No page classified.</li>}</ul>
    </section>
  );
}

/* ------------------------------------------------------------ topics */

export function Topics({ c, l }: { c: ContentReport; l: LinkingReport }) {
  return (
    <section id="topics" className="scroll-mt-4">
      <H2>Topics and internal link opportunities</H2>
      <Note>{c.method} Clusters have at least three pages; the hub is the page the others link to most. Suggestions pair pages with a similar topic in the same language that do not link yet, preferring targets with few links from page content. Check each one: a shared term is evidence of a related topic, not proof.</Note>
      <Table caption={`Topic clusters (${c.clusters.length})`} head={['Topic terms', 'Language', 'Pages', 'Hub', 'Hub does not link to', 'Not linking to hub']} min={980}>
        {c.clusters.length ? <Paged items={c.clusters} size={30} render={(s) => <tbody>{s.map((k) => <tr key={k.id}><td>{k.label.join(', ')}</td><td>{k.lang}</td><td className="text-right">{n(k.pages.length)}</td><td>{k.hub ? <Url u={k.hub} /> : '—'}</td><td>{k.notLinkedFromHub.length ? <details><summary>{k.notLinkedFromHub.length} pages</summary><ul className="m-0 p-0 list-none">{k.notLinkedFromHub.map((u) => <li key={u}><Url u={u} /></li>)}</ul></details> : 'none'}</td><td>{k.notLinkingToHub.length ? <details><summary>{k.notLinkingToHub.length} pages</summary><ul className="m-0 p-0 list-none">{k.notLinkingToHub.map((u) => <li key={u}><Url u={u} /></li>)}</ul></details> : 'none'}</td></tr>)}</tbody>} /> : <Empty cols={6} text="No group of three or more pages with a shared topic was found." />}
      </Table>
      <Table caption={`Suggested internal links (${l.opportunities.length})`} head={['Link from', 'Link to', 'Suggested anchor', 'Similarity', 'Shared terms', 'Why']} min={1040}>
        {l.opportunities.length ? <Paged items={l.opportunities} size={50} render={(s) => <tbody>{s.map((o) => <tr key={o.from + o.to}><td><Url u={o.from} /></td><td><Url u={o.to} /></td><td>{o.anchor}</td><td className="text-right tabular-nums">{o.similarity.toFixed(2)}</td><td>{o.shared.join(', ')}</td><td>{o.reason}</td></tr>)}</tbody>} /> : <Empty cols={6} text="No unlinked pair of related pages found." />}
      </Table>
    </section>
  );
}

/* ------------------------------------------------------------ link distribution */

export function LinkDistribution({ l }: { l: LinkingReport }) {
  return (
    <section id="link-distribution" className="scroll-mt-4">
      <H2>Link distribution</H2>
      <Note>Links from page content pass context; links only from navigation reach every page alike. Averages over indexable pages of each kind.</Note>
      <Table caption="By page kind" head={['Kind', 'Pages', 'Avg linking pages', 'Avg from content', 'Avg outlinks', 'Avg link score', 'Navigation only']}>
        {l.byKind.length ? <tbody>{l.byKind.map((k) => <tr key={k.kind}><td>{KIND[k.kind]}</td><td className="text-right">{n(k.pages)}</td><td className="text-right">{n(k.avgInlinks)}</td><td className="text-right">{n(k.avgContentInlinks)}</td><td className="text-right">{n(k.avgOutlinks)}</td><td className="text-right">{n(k.avgLinkScore)}</td><td className="text-right">{n(k.navOnly)}</td></tr>)}</tbody> : <Empty cols={7} text="No indexable page." />}
      </Table>
      <Table caption={`Pages linked only from navigation, header or footer (${l.navOnly.length})`} head={['URL', 'Linking pages', 'Link score']}>
        {l.navOnly.length ? <Paged items={l.navOnly} size={50} render={(s) => <tbody>{s.map((x) => <tr key={x.url}><td><Url u={x.url} /></td><td className="text-right">{n(x.inlinks)}</td><td className="text-right">{n(x.linkScore)}</td></tr>)}</tbody>} /> : <Empty cols={3} text="Every linked page also has a link from page content." />}
      </Table>
      <Table caption={`Important pages four or more clicks deep (${l.buried.length})`} head={['URL', 'Depth', 'Why important']}>
        {l.buried.length ? <Paged items={l.buried} size={50} render={(s) => <tbody>{s.map((x) => <tr key={x.url}><td><Url u={x.url} /></td><td className="text-right">{n(x.depth)}</td><td>{x.why}</td></tr>)}</tbody>} /> : <Empty cols={3} text="No important page is buried." />}
      </Table>
      <Table caption={`Pages with 250 or more internal links (${l.excessive.length})`} head={['URL', 'Outlinks']}>
        {l.excessive.length ? <tbody>{l.excessive.map((x) => <tr key={x.url}><td><Url u={x.url} /></td><td className="text-right">{n(x.outlinks)}</td></tr>)}</tbody> : <Empty cols={2} text="No page links to 250 or more internal URLs." />}
      </Table>
      <Table caption="Anchor text per target (pages with five or more links)" head={['URL', 'Links', 'Distinct anchors', 'Most used anchor', 'Share', 'Generic or empty']} min={920}>
        {l.anchors.length ? <Paged items={l.anchors} size={50} render={(s) => <tbody>{s.map((a) => <tr key={a.url}><td><Url u={a.url} /></td><td className="text-right">{n(a.links)}</td><td className="text-right">{n(a.distinct)}</td><td>{a.top || <em>empty</em>}</td><td className="text-right">{pc(a.topShare)}</td><td className="text-right">{pc(a.genericShare)}</td></tr>)}</tbody>} /> : <Empty cols={6} text="No page has five or more internal links." />}
      </Table>
      <Table caption={`Broken #fragment links (${l.fragments.length})`} head={['On page', 'Links to', 'Fragment']}>
        {l.fragments.length ? <Paged items={l.fragments} size={50} render={(s) => <tbody>{s.map((f, i) => <tr key={i}><td><Url u={f.from} /></td><td><Url u={f.to} /></td><td className="font-mono">#{f.frag}</td></tr>)}</tbody>} /> : <Empty cols={3} text="No broken fragment found." />}
      </Table>
      <Note>{l.fragmentsChecked} fragment links checked against the element ids of crawled pages; {l.fragmentsUnverifiable} could not be verified (target rendered incompletely or with too many ids). Fragments set by JavaScript at run time cannot be seen in the HTML.</Note>
    </section>
  );
}

/* ------------------------------------------------------------ trust */

function SignalTable({ caption, rows }: { caption: string; rows: SignalRow[] }) {
  return (
    <Table caption={caption} head={['Signal', 'Status', 'What was found', 'Examples without it']} min={960}>
      <tbody>{rows.map((r) => <tr key={r.id}><td className="font-medium">{r.label}</td><td><Status s={r.status} /></td><td>{r.detail}</td><td>{r.examples.length ? <details><summary>{r.examples.length} URLs</summary><ul className="m-0 p-0 list-none">{r.examples.map((u) => <li key={u}><Url u={u} /></li>)}</ul></details> : '—'}</td></tr>)}</tbody>
    </Table>
  );
}

export function TrustSignals({ trust, records, rows, startUrl }: { trust: TrustReport; records: Map<string, CrawlRecord>; rows: UrlRow[]; startUrl: string }) {
  const [profile, setProfile] = useState<TrustProfile | ''>('');
  const t = useMemo(() => (profile && profile !== trust.profile ? analyseTrust({ records: [...records.values()], rows, startUrl, profile }) : trust), [profile, trust, records, rows, startUrl]);
  const o = t.organisation;
  return (
    <section id="trust-signals" className="scroll-mt-4">
      <H2>Trust signals (E-E-A-T)</H2>
      <Note>{t.note}</Note>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label htmlFor="trust-profile" className="font-medium">Kind of site</label>
        <select id="trust-profile" value={profile || t.profile} onChange={(e) => setProfile(e.target.value as TrustProfile)} className="min-h-[44px] px-3 border border-line-strong rounded-lg bg-white">
          {(Object.keys(TRUST_PROFILES) as TrustProfile[]).map((p) => <option key={p} value={p}>{TRUST_PROFILES[p]}</option>)}
        </select>
        <span className="text-ink-muted text-[14px]">Detected: {TRUST_PROFILES[t.detected.profile]} ({t.detected.reason})</span>
      </div>
      <SignalTable caption="Observed signals" rows={t.signals} />
      {o.pages > 0 && (o.names.length > 1 || o.telephones.length > 1 || o.addresses.length > 1) && (
        <Table caption="Business details that differ between pages" head={['Detail', 'Value', 'Pages']}>
          <tbody>{([['Name', o.names], ['Telephone', o.telephones], ['Address', o.addresses]] as const).flatMap(([label, list]) => list.length > 1 ? list.map((v) => <tr key={label + v.value}><td>{label}</td><td>{v.value}</td><td className="text-right">{n(v.pages)}</td></tr>) : [])}</tbody>
        </Table>
      )}
      <Table caption={`Recommendations for ${TRUST_PROFILES[t.profile].toLowerCase()}`} head={['Recommendation', 'Status', 'Evidence']} min={900}>
        <tbody>{t.recommendations.map((r, i) => <tr key={i}><td>{r.text}</td><td><Status s={r.status} /></td><td>{r.evidence}</td></tr>)}</tbody>
      </Table>
    </section>
  );
}

/* ------------------------------------------------------------ AI search readiness */

const VERDICT: Record<string, string> = { same: 'Same as a browser', blocked: 'Blocked', challenge: 'Challenge page', different: 'Different answer', failed: 'No answer' };

export function AiReadiness({ r, access, onCheck, checking, error, disabled }: { r: ReadinessReport; access: AiAccessResult | null; onCheck: () => void; checking: boolean; error: string | null; disabled: boolean }) {
  return (
    <section id="ai-readiness" className="scroll-mt-4">
      <H2>Answer engines and AI search readiness</H2>
      <Note>{r.note}</Note>
      <SignalTable caption="1. Established technical requirements" rows={r.established} />
      <SignalTable caption="2. Content signals answer engines can quote" rows={r.content} />
      <SignalTable caption="3. Experimental (never counted against the site)" rows={r.experimental} />
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" className={btn.secondary} onClick={onCheck} disabled={disabled || checking}>{checking ? 'Checking…' : access ? 'Check crawler answers again' : 'Check crawler answers and llms.txt'}</button>
        <span className="text-ink-muted text-[14px]">Fetches the start page once per user agent and /llms.txt.</span>
      </div>
      {error && <p role="alert" className="mt-2 text-bad">{error}</p>}
      {access && (
        <Table caption={`Answers by user agent · ${access.url} · ${access.checkedAt.slice(0, 16).replace('T', ' ')} UTC`} head={['User agent', 'Operator', 'Purpose', 'HTTP', 'Words', 'Result']}>
          <tbody>{access.agents.map((a) => <tr key={a.agent}><td>{a.agent}</td><td>{a.owner}</td><td>{a.purpose}</td><td className="tabular-nums">{a.status || '—'}</td><td className="text-right">{n(a.words)}</td><td>{VERDICT[a.verdict]}{a.error ? ` (${a.error})` : ''}</td></tr>)}</tbody>
        </Table>
      )}
      {access && <Note>The check sends the user-agent string from this server. Real crawlers come from their operators’ IP addresses, which firewalls and CDNs may treat differently; verify in your server logs (log analysis) or the operator’s tools.</Note>}
    </section>
  );
}
