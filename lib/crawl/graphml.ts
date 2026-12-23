// lib/crawl/graphml.ts
// The internal link graph as GraphML (opens in Gephi, yEd and Cytoscape).
// Nodes are crawled URLs, edges are internal links, collapsed per page pair.
import type { CrawlRecord } from './engine';
import type { UrlRow } from './analyze';

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]!)).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

export function toGraphML(records: Iterable<CrawlRecord>, rows: UrlRow[], key: (u: string) => string | null, isInternal: (u: string) => boolean): string {
  const rowOf = new Map(rows.map((r) => [r.url, r]));
  const ids = new Map<string, string>();
  const id = (u: string) => { let v = ids.get(u); if (!v) { v = `n${ids.size}`; ids.set(u, v); } return v; };
  for (const r of rows) id(r.url);
  const edges = new Map<string, { from: string; to: string; links: number; follow: boolean; anchor: string; position: string }>();
  for (const rec of records) {
    if (!rowOf.has(rec.key)) continue;
    for (const l of rec.links) {
      if (!isInternal(l.url)) continue;
      const to = key(l.url);
      if (!to || to === rec.key || !rowOf.has(to)) continue;
      const k = `${rec.key}\u0000${to}`;
      const e = edges.get(k);
      if (e) { e.links++; e.follow ||= l.follow; if (!e.anchor && l.anchor) e.anchor = l.anchor; if (l.position === 'content') e.position = 'content'; }
      else edges.set(k, { from: rec.key, to, links: 1, follow: l.follow, anchor: l.anchor, position: l.position });
    }
  }
  const node = (r: UrlRow) => `    <node id="${id(r.url)}"><data key="url">${esc(r.url)}</data><data key="status">${r.status}</data><data key="indexable">${r.indexable}</data><data key="depth">${r.depth ?? -1}</data><data key="score">${r.linkScore}</data><data key="inlinks">${r.uniqueInlinks}</data><data key="title">${esc(r.title ?? '')}</data></node>`;
  const edge = (e: { from: string; to: string; links: number; follow: boolean; anchor: string; position: string }, i: number) => `    <edge id="e${i}" source="${id(e.from)}" target="${id(e.to)}"><data key="weight">${e.links}</data><data key="follow">${e.follow}</data><data key="anchor">${esc(e.anchor)}</data><data key="position">${e.position}</data></edge>`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<graphml xmlns="http://graphml.graphdrawing.org/xmlns" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://graphml.graphdrawing.org/xmlns http://graphml.graphdrawing.org/xmlns/1.0/graphml.xsd">',
    '  <key id="url" for="node" attr.name="url" attr.type="string"/>',
    '  <key id="status" for="node" attr.name="status" attr.type="int"/>',
    '  <key id="indexable" for="node" attr.name="indexable" attr.type="boolean"/>',
    '  <key id="depth" for="node" attr.name="click_depth" attr.type="int"/>',
    '  <key id="score" for="node" attr.name="link_score" attr.type="int"/>',
    '  <key id="inlinks" for="node" attr.name="linking_pages" attr.type="int"/>',
    '  <key id="title" for="node" attr.name="title" attr.type="string"/>',
    '  <key id="weight" for="edge" attr.name="weight" attr.type="double"/>',
    '  <key id="follow" for="edge" attr.name="follow" attr.type="boolean"/>',
    '  <key id="anchor" for="edge" attr.name="anchor" attr.type="string"/>',
    '  <key id="position" for="edge" attr.name="position" attr.type="string"/>',
    '  <graph id="site" edgedefault="directed">',
    ...rows.map(node),
    ...[...edges.values()].map(edge),
    '  </graph>',
    '</graphml>',
    '',
  ].join('\n');
}
