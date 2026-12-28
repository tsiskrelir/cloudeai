// lib/audit/linkCheck.ts
//
// The full link check of a single-page audit. The audit itself requests only a
// sample of the page's links (its outbound budget is shared with every other
// check). It also returns a signed manifest of all unique link targets; the
// browser then sends that manifest to /api/audit/links in batches, and each
// signed batch is attached to the audit like the PageSpeed and rendering
// results. This module turns the attached batches into the same issues,
// verification checks and counts everywhere: report, score, exports and
// comparisons. It runs in the browser and on the server.
import type { AuditIssue, LinkItem, VerificationCheck } from './types';

export type LinkState = 'ok' | 'redirect' | 'broken' | 'server-error' | 'unreachable' | 'unverified';
export type LinkKind = 'internal' | 'external';

export interface LinkHop { url: string; status: number }

/** The answer to one link target, following redirects to the final URL. */
export interface LinkStatus {
  href: string;
  kind: LinkKind;
  /** Status of the first response; 0 = no response. */
  status: number;
  /** Every response in order, the first one included. */
  chain: LinkHop[];
  finalUrl: string | null;
  /** Status of the last response; 0 = no response. */
  finalStatus: number;
  state: LinkState;
  error?: string;
}

/** Signed by the audit: the only URLs /api/audit/links will request. */
export interface LinkManifest {
  kind: 'link-manifest';
  url: string;
  issuedAt: string;
  internal: string[];
  external: string[];
  /** Unique targets on the page, when more than the manifest holds. */
  internalTotal: number;
  externalTotal: number;
  signature?: string;
}

/** One signed answer of /api/audit/links. */
export interface LinkBatch {
  kind: 'link-batch';
  url: string;
  from: number;
  to: number;
  fetchedAt: string;
  links: LinkStatus[];
  signature?: string;
}

/** The attachment on the audit result. */
export interface LinkCheckAttachment {
  url: string;
  total: number;
  batches: LinkBatch[];
}

export const LINK_BATCH_SIZE = 40;
export const MAX_MANIFEST_LINKS = 1000;
/** A manifest older than this is refused: the page may have changed. */
export const LINK_MANIFEST_TTL_MS = 30 * 60 * 1000;
/** Issues the audit derives from its sample, replaced by the full check. */
export const LINK_ISSUE_IDS = ['redirect-links', 'broken-internal-links', 'broken-pagination-links', 'broken-external-links', 'internal-link-server-errors', 'external-link-server-errors'];

export function manifestTargets(m: Pick<LinkManifest, 'internal' | 'external'>): { href: string; kind: LinkKind }[] {
  return [...m.internal.map((href) => ({ href, kind: 'internal' as const })), ...m.external.map((href) => ({ href, kind: 'external' as const }))];
}

/** Unique targets in page order, without fragments; pagination first so it is never cut. */
export function uniqueTargets(lists: ({ href: string } | string)[][], max = MAX_MANIFEST_LINKS): { list: string[]; total: number } {
  const seen = new Set<string>();
  for (const list of lists) for (const item of list) {
    const href = (typeof item === 'string' ? item : item.href).split('#')[0];
    if (href && /^https?:\/\//i.test(href)) seen.add(href);
  }
  const all = [...seen];
  return { list: all.slice(0, max), total: all.length };
}

type WithLinks = {
  url: string;
  links?: { internalUrls?: LinkItem[]; externalUrls?: LinkItem[]; paginationUrls?: LinkItem[] };
  linkManifest?: LinkManifest;
  linkCheck?: LinkCheckAttachment;
};

export interface LinkRow extends LinkStatus {
  text: string;
  anchors: string[];
  count: number;
  rel?: string;
  pagination: boolean;
}

export interface LinkCheckView {
  rows: LinkRow[];
  /** Unique targets in the manifest (what the check covers). */
  total: number;
  /** Unique targets on the page; more than total when the manifest was capped. */
  onPage: number;
  checked: number;
  complete: boolean;
  /** The audit's own sample, before the full check. */
  sample: boolean;
  fetchedAt: string | null;
  counts: Record<LinkState, number>;
}

/** Checked links joined with anchor text from the audit. */
export function buildLinkView(statuses: LinkStatus[], links: WithLinks['links'], opts: { total: number; onPage: number; fetchedAt: string | null; sample?: boolean }): LinkCheckView {
  const info = new Map<string, LinkItem>();
  for (const l of [...(links?.internalUrls ?? []), ...(links?.externalUrls ?? [])]) info.set(l.href.split('#')[0], l);
  const pagination = new Set((links?.paginationUrls ?? []).map((l) => l.href.split('#')[0]));
  const byHref = new Map<string, LinkRow>();
  for (const s of statuses) {
    if (!s) continue;
    const i = info.get(s.href);
    byHref.set(s.href, { ...s, text: i?.text ?? '', anchors: i?.anchors ?? (i?.text ? [i.text] : []), count: i?.count ?? 1, ...(i?.rel ? { rel: i.rel } : {}), pagination: pagination.has(s.href) });
  }
  const rows = [...byHref.values()];
  const counts = { ok: 0, redirect: 0, broken: 0, 'server-error': 0, unreachable: 0, unverified: 0 } as Record<LinkState, number>;
  for (const r of rows) counts[r.state]++;
  return { rows, total: opts.total, onPage: Math.max(opts.onPage, rows.length), checked: rows.length, complete: !opts.sample && rows.length >= opts.total, sample: !!opts.sample, fetchedAt: opts.fetchedAt, counts };
}

/** All checked links of the attachment, joined with anchor text from the audit. */
export function linkCheckView(result: WithLinks): LinkCheckView | null {
  const att = result.linkCheck;
  if (!att || !Array.isArray(att.batches) || !att.batches.length) return null;
  const m = result.linkManifest;
  const onPage = m ? (m.internalTotal ?? m.internal.length) + (m.externalTotal ?? m.external.length) : att.total;
  const fetched = att.batches.map((b) => b.fetchedAt).filter(Boolean).sort();
  return buildLinkView(att.batches.flatMap((b) => b.links ?? []), result.links, { total: att.total, onPage, fetchedAt: fetched[fetched.length - 1] ?? null });
}

const ORDER: Record<LinkState, number> = { broken: 0, unreachable: 1, 'server-error': 2, redirect: 3, unverified: 4, ok: 5 };
export const sortRows = (rows: LinkRow[]) => [...rows].sort((a, b) => ORDER[a.state] - ORDER[b.state] || (a.kind === b.kind ? 0 : a.kind === 'internal' ? -1 : 1) || a.href.localeCompare(b.href));

/** "301 → 404" */
export const chainText = (r: Pick<LinkStatus, 'chain' | 'error'>) => r.chain.length ? r.chain.map((h) => h.status || '—').join(' → ') : r.error ? 'no answer' : '—';

const EVIDENCE_LINES = 60;
function evidence(rows: LinkRow[], explain: (r: LinkRow) => string): string {
  const lines = rows.slice(0, EVIDENCE_LINES).map((r) => `• ${r.href}${r.text ? ` ("${r.text}")` : ''}: ${explain(r)}`);
  if (rows.length > EVIDENCE_LINES) lines.push(`… and ${rows.length - EVIDENCE_LINES} more in the link status table and its CSV.`);
  return lines.join('\n');
}
const reasonOf = (r: LinkRow) =>
  r.state === 'unreachable' ? `domain not found (${r.error ?? 'DNS'})`
    : r.chain.length > 1 ? `${chainText(r)} (redirects to ${r.finalUrl})`
      : r.finalStatus ? `HTTP ${r.finalStatus}` : r.error ?? 'no answer';

/** Issues from the full check, with the same ids and severities as the audit's sample. */
export function linkCheckIssues(view: LinkCheckView): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const of = (kind: LinkKind, ...states: LinkState[]) => sortRows(view.rows.filter((r) => r.kind === kind && states.includes(r.state)));
  const brokenInternal = of('internal', 'broken', 'unreachable');
  const brokenExternal = of('external', 'broken', 'unreachable');
  const internal5xx = of('internal', 'server-error');
  const external5xx = of('external', 'server-error');
  const redirects = of('internal', 'redirect');
  const scope = view.sample
    ? `Sample: ${view.checked} of ${view.onPage} unique link targets checked by the audit; the report checks all of them after it loads.`
    : `${view.checked} of ${view.onPage} unique link targets checked${view.complete ? '' : ' so far'}.`;
  if (brokenInternal.length) issues.push({ id: 'broken-internal-links', severity: 'high', category: 'Links', issue: `${brokenInternal.length} internal link(s) are broken`, location: '<a href>',
    fix: 'Point each link to the page that exists now, or remove it. Where the page moved, also add a 301 redirect from the old URL.',
    details: `High priority. Broken internal links lead visitors and crawlers to error pages. ${scope}\n${evidence(brokenInternal, reasonOf)}` });
  const brokenPagination = brokenInternal.filter((r) => r.pagination);
  if (brokenPagination.length) issues.push({ id: 'broken-pagination-links', severity: 'high', category: 'Links', issue: `${brokenPagination.length} pagination link(s) are broken`, location: 'Pagination navigation',
    fix: 'Update or remove broken pagination URLs', details: `High priority. Broken pagination stops crawlers from reaching deeper pages.\n${evidence(brokenPagination, reasonOf)}` });
  if (internal5xx.length) issues.push({ id: 'internal-link-server-errors', severity: 'high', category: 'Links', issue: `${internal5xx.length} internal link(s) answer with a server error`, location: '<a href>',
    fix: 'Check the server or application logs for these URLs; fix the error or remove the links',
    details: `Each answered 5xx twice in a row (503 counts as temporary and is not listed). ${scope}\n${evidence(internal5xx, reasonOf)}` });
  if (brokenExternal.length) issues.push({ id: 'broken-external-links', severity: 'medium', category: 'Links', issue: `${brokenExternal.length} external link(s) are broken`, location: '<a href>',
    fix: 'Replace each link with the current address of the page (or an archived copy), or remove it',
    details: `Medium priority. Links to missing pages or domains that no longer exist hurt visitors' trust. ${scope}\n${evidence(brokenExternal, reasonOf)}` });
  if (external5xx.length) issues.push({ id: 'external-link-server-errors', severity: 'low', status: 'warning', category: 'Links', issue: `${external5xx.length} external link(s) answer with a server error`, location: '<a href>',
    fix: 'Check these links again later; replace them if the error persists',
    details: `Each answered 5xx twice in a row. Other sites' server errors can be temporary. ${scope}\n${evidence(external5xx, reasonOf)}` });
  if (redirects.length) issues.push({ id: 'redirect-links', severity: 'low', category: 'Links', issue: `${redirects.length} internal link(s) point to a redirect`, location: '<a href>',
    fix: 'Link directly to the final URL',
    details: `Low priority. Each redirect costs the visitor a round trip and passes signals less directly. ${scope}\n${evidence(redirects, (r) => `${chainText(r)} → ${r.finalUrl}`)}` });
  return issues;
}

/** Replacements for the audit's "Internal/External link HTTP responses" checks. */
export function linkCheckChecks(view: LinkCheckView): VerificationCheck[] {
  return (['internal', 'external'] as const).map((kind) => {
    const rows = view.rows.filter((r) => r.kind === kind);
    const n = (...s: LinkState[]) => rows.filter((r) => s.includes(r.state)).length;
    const broken = n('broken', 'unreachable'), errors = n('server-error'), redirects = n('redirect'), open = n('unverified');
    const confirmed = rows.length - open;
    const status: VerificationCheck['status'] = broken || (kind === 'internal' && errors) ? 'failed' : !rows.length ? 'not-applicable' : redirects && kind === 'internal' || errors ? 'warning' : !view.sample && view.complete && !open ? 'passed' : 'not-tested';
    return { id: `${kind}-http`, label: `${kind === 'internal' ? 'Internal' : 'External'} link HTTP responses`, status,
      evidence: `${view.sample ? 'Sample of the audit' : view.complete ? 'All links checked' : 'Full check in progress'}: ${confirmed} of ${rows.length} ${kind} targets answered conclusively; ${broken} broken, ${errors} server error(s), ${redirects} redirecting, ${open} not verified (blocked, rate limited or timed out).${view.complete ? '' : ' Check still incomplete.'}` };
  });
}

/** Issues of the audit with the sampled link findings replaced by the full check. */
export function withLinkCheck(issues: AuditIssue[], result: WithLinks): AuditIssue[] {
  const view = linkCheckView(result);
  if (!view) return issues;
  return [...issues.filter((i) => !LINK_ISSUE_IDS.includes(i.id)), ...linkCheckIssues(view)];
}

/** Link counts for overview tiles and comparisons: the full check when attached, else the sample. */
export function linkCounts(result: WithLinks & { links: { brokenInternalList?: unknown[]; brokenExternalList?: unknown[]; redirectList?: unknown[] } }) {
  const view = linkCheckView(result);
  if (view) {
    const c = view.counts;
    return { broken: c.broken + c.unreachable, serverErrors: c['server-error'], redirects: view.rows.filter((r) => r.kind === 'internal' && r.state === 'redirect').length, checked: view.checked, total: view.onPage, full: true };
  }
  const l = result.links;
  return { broken: (l.brokenInternalList?.length ?? 0) + (l.brokenExternalList?.length ?? 0), serverErrors: 0, redirects: l.redirectList?.length ?? 0, checked: null as number | null, total: null as number | null, full: false };
}
