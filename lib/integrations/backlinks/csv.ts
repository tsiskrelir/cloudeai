// lib/integrations/backlinks/csv.ts
//
// Backlink exports from any tool, read into one row shape. Columns are found
// by name (Ahrefs, Semrush, Majestic, Moz, Search Console "Latest links",
// DataForSEO, or any file with a source URL column); comma, semicolon and tab
// separated files work, with quoted fields across lines. The metric a tool
// gives a linking page or domain (Domain Rating, Authority Score, Trust Flow …)
// is kept with its name and never converted between tools.

export interface BacklinkRow {
  sourceUrl: string;
  targetUrl: string;
  anchor: string;
  /** nofollow, ugc, sponsored (space separated) or '' for followed links. */
  rel: string;
  linkType: 'text' | 'image' | 'redirect' | 'canonical' | 'other';
  firstSeen: string | null;
  lastSeen: string | null;
  lost: boolean;
  /** The tool's own metric for the linking page or domain. */
  sourceMetric: number | null;
}

export interface ParsedBacklinks { rows: BacklinkRow[]; metricName: string | null; skipped: number; truncated: boolean; columns: string[] }

export const MAX_IMPORT_ROWS = 100_000;

/** Splits delimited text into records, honouring quotes (also across lines). */
export function parseDelimited(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.slice(0, src.search(/\r?\n/) === -1 ? src.length : src.search(/\r?\n/));
  const count = (c: string) => firstLine.split(c).length - 1;
  const delim = [['\t', count('\t')], [';', count(';')], [',', count(',')]].sort((a, b) => (b[1] as number) - (a[1] as number))[0][0] as string;
  const out: string[][] = [];
  let row: string[] = [], cur = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"' && cur === '') q = true;
    else if (c === delim) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some((v) => v.trim())) out.push(row);
      row = [];
      if (out.length > MAX_IMPORT_ROWS + 1) return out;
    } else cur += c;
  }
  row.push(cur);
  if (row.some((v) => v.trim())) out.push(row);
  return out;
}

/** Header names compared without case, spaces and punctuation: "Source URL", "source_url" and "SourceURL" are one column. */
const norm = (h: string) => h.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const ALIASES = {
  source: ['referring page url', 'source url', 'source', 'url from', 'linking page', 'from url', 'referring url', 'backlink url', 'referring page', 'page url', 'source page'],
  target: ['target url', 'targeturl', 'url to', 'target', 'link url', 'to url', 'destination url', 'target page', 'linked page'],
  anchor: ['anchor', 'anchor text', 'anchortext', 'anchortext', 'link anchor', 'link text'],
  nofollow: ['nofollow', 'flag no follow', 'no follow', 'is nofollow'],
  dofollow: ['dofollow', 'do follow', 'follow'],
  rel: ['rel', 'link rel', 'attributes', 'link attributes'],
  type: ['type', 'link type', 'item type'],
  ugc: ['ugc', 'flag ugc'],
  sponsored: ['sponsored', 'flag sponsored'],
  image: ['image', 'flag image link', 'image url', 'image link'],
  redirect: ['flag redirect', 'redirect'],
  firstSeen: ['first seen', 'first indexed date', 'first found', 'first seen date', 'discovered'],
  lastSeen: ['last seen', 'last seen date', 'last check', 'last crawled', 'last checked'],
  lost: ['lost', 'lost status', 'link status', 'is lost', 'lost date'],
  metric: ['domain rating', 'dr', 'page ascore', 'authority score', 'source trust flow', 'trust flow', 'source citation flow', 'citation flow', 'domain from rank', 'page from rank', 'ur', 'url rating', 'domain authority', 'page authority', 'da', 'pa', 'spam score'],
} as const;

const truthy = (v: string) => /^(true|yes|1|y|x|\+|nofollow|ja|oui|sí)$/i.test(v.trim());
const dateOf = (v: string): string | null => {
  const s = v.trim();
  if (!s || s === '-') return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
};
const isUrl = (v: string) => /^https?:\/\//i.test(v.trim()) || /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(v.trim());
const asUrl = (v: string) => { const t = v.trim(); return /^https?:\/\//i.test(t) ? t : t ? `http://${t}` : ''; };

export function parseBacklinkCsv(text: string): ParsedBacklinks {
  const records = parseDelimited(text);
  if (records.length < 2) throw new Error('The file has no rows.');
  const head = records[0].map(norm);
  const col = (names: readonly string[]) => { for (const n of names) { const i = head.indexOf(norm(n)); if (i >= 0) return i; } return -1; };
  let src = col(ALIASES.source);
  // Files without a known header: the first column whose values look like URLs.
  if (src < 0) src = records[1].findIndex(isUrl);
  if (src < 0) throw new Error('No column with the linking page URL was found (for example "Source URL" or "Referring page URL").');
  const tgt = col(ALIASES.target), anc = col(ALIASES.anchor), nof = col(ALIASES.nofollow), dof = col(ALIASES.dofollow), rel = col(ALIASES.rel), typ = col(ALIASES.type),
    ugc = col(ALIASES.ugc), spo = col(ALIASES.sponsored), img = col(ALIASES.image), red = col(ALIASES.redirect), fs = col(ALIASES.firstSeen), ls = col(ALIASES.lastSeen), lost = col(ALIASES.lost);
  let met = -1, metricName: string | null = null;
  for (const n of ALIASES.metric) { const i = head.indexOf(norm(n)); if (i >= 0) { met = i; metricName = records[0][i].trim(); break; } }
  const rows: BacklinkRow[] = [];
  let skipped = 0;
  for (const r of records.slice(1, MAX_IMPORT_ROWS + 1)) {
    const s = (r[src] ?? '').trim();
    if (!isUrl(s)) { skipped++; continue; }
    const v = (i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
    const rels = new Set<string>();
    if (nof >= 0 && truthy(v(nof))) rels.add('nofollow');
    if (dof >= 0 && /^(false|no|0|nofollow)$/i.test(v(dof))) rels.add('nofollow');
    if (ugc >= 0 && truthy(v(ugc))) rels.add('ugc');
    if (spo >= 0 && truthy(v(spo))) rels.add('sponsored');
    for (const t of `${v(rel)} ${v(typ)}`.toLowerCase().split(/[\s,;|]+/)) if (['nofollow', 'ugc', 'sponsored'].includes(t)) rels.add(t);
    const typeText = `${v(typ)} ${v(rel)}`.toLowerCase();
    const linkType: BacklinkRow['linkType'] = (img >= 0 && (truthy(v(img)) || /^https?:/.test(v(img)))) || /\bimage\b/.test(typeText) ? 'image'
      : (red >= 0 && truthy(v(red))) || /redirect/.test(typeText) ? 'redirect' : /canonical/.test(typeText) ? 'canonical' : /\b(anchor|text|href|link)\b/.test(typeText) || !typeText.trim() ? 'text' : 'other';
    const lostVal = v(lost);
    const metric = met >= 0 ? Number(v(met).replace(',', '.')) : NaN;
    rows.push({
      sourceUrl: asUrl(s).slice(0, 2000), targetUrl: tgt >= 0 ? asUrl(v(tgt)).slice(0, 2000) : '', anchor: v(anc).slice(0, 500), rel: [...rels].join(' '), linkType,
      firstSeen: dateOf(v(fs)), lastSeen: dateOf(v(ls)), lost: !!lostVal && (truthy(lostVal) || /lost|removed|deleted|broken/i.test(lostVal) || !!dateOf(lostVal) && head[lost] === 'lostdate'),
      sourceMetric: Number.isFinite(metric) ? metric : null,
    });
  }
  return { rows, metricName, skipped, truncated: records.length - 1 > MAX_IMPORT_ROWS, columns: records[0].map((c) => c.trim()) };
}
