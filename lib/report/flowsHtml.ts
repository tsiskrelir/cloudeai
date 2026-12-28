// lib/report/flowsHtml.ts
//
// Redirect paths and canonical clusters as static HTML diagrams for the project
// report (HTML and PDF): boxes and arrows in CSS, no script, no images, so the
// report's strict Content-Security-Policy and print layout keep working.
import { CANONICAL_STATE_LABEL, REDIRECT_PROBLEM_LABEL, statusTone, statusWord, type CanonicalFlow, type RedirectGroup, type RedirectProblem } from '../crawl/flows';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const short = (u: string) => u.replace(/^https?:\/\//, '');
const BAD: RedirectProblem[] = ['loop', 'broken-target', 'downgrade'];

export const FLOW_CSS = `
.flow{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:10px 0;break-inside:avoid}
.flow h3{margin:0 0 6px;font-size:15px;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.path{display:flex;flex-wrap:wrap;align-items:center;row-gap:6px;margin:8px 0;font-size:12.5px}
.node{border:1.5px solid var(--line);border-radius:6px;padding:3px 7px;font-family:ui-monospace,monospace;max-width:340px;overflow-wrap:anywhere;background:#fff;line-height:1.35}
.node small{display:block;font-family:system-ui,sans-serif;font-size:11px;color:var(--muted)}
.node.ok{border-color:#2E7D4F}.node.bad{border-color:#B42318;background:#FDF0EF}.node.none{border-style:dashed}.node.hub{border-width:2.5px}
.arrow{display:inline-flex;flex-direction:column;align-items:center;padding:0 6px;font-size:11px;color:var(--muted);line-height:1.15;min-width:64px}
.arrow b{color:var(--ink);font-size:12px;white-space:nowrap}.arrow.temp b{color:#8A5300}.arrow.bad b{color:#B42318}
.tag{display:inline-block;border-radius:999px;padding:1px 8px;font-size:11.5px;font-weight:500;background:#EEF1F8;color:var(--ink)}
.tag.bad{background:#FDE8E6;color:#8A1C12}.tag.warn{background:#FFF1D6;color:#6B4200}.tag.ok{background:#E3F4EA;color:#1F5C38}
.cluster{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1.1fr);gap:8px;align-items:center;margin-top:6px;font-size:12.5px}
.members{border-right:3px solid var(--line);padding-right:10px;display:flex;flex-direction:column;gap:4px}
.target{display:flex;flex-wrap:wrap;align-items:center;row-gap:6px}
`;

const node = (url: string, status: number | null, extra = '', bad = false) => {
  const tone = bad ? 'bad' : status == null ? '' : statusTone(status);
  return `<span class="node ${tone === 'ok' ? 'ok' : tone === 'bad' ? 'bad' : tone === 'none' && status != null ? 'none' : ''} ${extra}">${esc(short(url))}${status != null ? `<small>${status ? `${status} ${esc(statusWord(status))}` : 'not checked'}</small>` : ''}</span>`;
};
const arrow = (label: string, sub: string, tone = '') => `<span class="arrow ${tone}"><b>${esc(label)} →</b><span>${esc(sub)}</span></span>`;
const tag = (p: RedirectProblem) => `<span class="tag ${BAD.includes(p) ? 'bad' : 'warn'}">${esc(REDIRECT_PROBLEM_LABEL[p])}</span>`;

export function redirectGroupsHtml(groups: RedirectGroup[], maxGroups: number, maxPaths: number): string {
  return groups.slice(0, maxGroups).map((g) => {
    const head = g.loop
      ? `Redirect loop starting at <span class="node bad">${esc(short(g.target))}</span>`
      : `${g.paths.length === 1 ? '1 URL redirects' : `${g.paths.length} URLs redirect`} to ${node(g.target, g.targetStatus, 'hub')}`;
    const paths = g.paths.slice(0, maxPaths).map((p) => {
      const parts: string[] = [];
      p.nodes.forEach((n, i) => {
        const last = i === p.nodes.length - 1;
        if (last && !g.loop) { parts.push(node(n.url, n.status)); return; }
        parts.push(node(n.url, null));
        const tone = statusTone(n.status);
        parts.push(arrow(String(n.status), statusWord(n.status), tone === 'temp' ? 'temp' : tone === 'bad' ? 'bad' : ''));
        if (last && g.loop) parts.push(`<span class="node bad">${esc(short(p.nodes[0].url))}<small>back to the start</small></span>`);
      });
      return `<div class="path">${parts.join('')}${p.problems.length ? `&nbsp;${p.problems.map(tag).join(' ')}` : ''}</div>`;
    }).join('');
    const more = g.paths.length > maxPaths ? `<p class="muted">and ${g.paths.length - maxPaths} more URLs on the same path.</p>` : '';
    return `<div class="flow"><h3>${head} ${g.problems.map(tag).join(' ')}</h3>${paths}${more}</div>`;
  }).join('') + (groups.length > maxGroups ? `<p class="muted">${groups.length - maxGroups} more destinations are listed in the app's Redirects section.</p>` : '');
}

export function canonicalFlowsHtml(flows: CanonicalFlow[], maxFlows: number, maxMembers: number): string {
  return flows.slice(0, maxFlows).map((c) => {
    const ok = c.targetState === 'indexable';
    const members = c.members.slice(0, maxMembers).map((m) => `<span class="node">${esc(short(m))}</span>`).join('')
      + (c.members.length > maxMembers ? `<span class="muted">and ${c.members.length - maxMembers} more pages</span>` : '');
    const next = c.next ? arrow(c.next.via === 'redirect' ? 'redirects' : 'canonical', c.next.via === 'redirect' ? 'to' : 'names', 'bad') + node(c.next.url, c.next.status) : '';
    return `<div class="flow"><h3>${c.members.length} page${c.members.length === 1 ? '' : 's'} name${c.members.length === 1 ? 's' : ''} this URL as canonical <span class="tag ${ok ? 'ok' : c.targetState === 'not-crawled' ? '' : 'bad'}">Target: ${esc(CANONICAL_STATE_LABEL[c.targetState])}</span></h3>
      <div class="cluster"><div class="members">${members}</div>${arrow('rel=canonical', c.members.length > 1 ? 'all point to' : 'points to')}<div class="target">${node(c.target, c.targetStatus, 'hub', !ok && c.targetState !== 'not-crawled')}${next}</div></div></div>`;
  }).join('') + (flows.length > maxFlows ? `<p class="muted">${flows.length - maxFlows} more clusters are listed in the app's Canonical clusters section.</p>` : '');
}
