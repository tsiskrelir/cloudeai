// lib/checks/llmsTxt.ts
//
// llms.txt validation against the proposal at llmstxt.org:
//   # Title                      (required, the only required part)
//   > Short summary              (optional, recommended)
//   Free text                    (optional)
//   ## Section                   (zero or more)
//   - [Name](url): notes         (link lists)
//   ## Optional                  (links that can be skipped for a short context)
// No search engine is known to use llms.txt for ranking; AI tools and agents
// read it on request. Findings are recommendations, never scored.

export interface LlmsLink {
  text: string;
  url: string;
  /** Absolute URL, when it resolves. */
  resolved: string | null;
  notes: string;
  section: string;
}

export interface LlmsTxtValidation {
  title: string | null;
  summary: string | null;
  sections: { title: string; links: number }[];
  links: LlmsLink[];
  linkCount: number;
  /** Links that point to Markdown versions (.md), which the proposal suggests. */
  markdownLinks: number;
  otherHostLinks: number;
  bytes: number;
  /** Breaks the format: tools may not read the file as meant. */
  errors: string[];
  /** Allowed, but worth improving. */
  warnings: string[];
}

// "- [Name](url): notes"; tolerates a remark between link and colon ("- [eve](url) (beta): notes").
const LINK = /^\s*[-*+]\s*\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*([^:]*?)\s*(?::\s*(.*))?$/;

export function validateLlmsTxt(content: string, baseUrl: string): LlmsTxtValidation {
  const text = content.replace(/^\uFEFF/, '');
  const lines = text.split(/\r\n|\r|\n/);
  const errors: string[] = [];
  const warnings: string[] = [];
  const sections: { title: string; links: number }[] = [];
  const links: LlmsLink[] = [];
  let title: string | null = null;
  let summary: string | null = null;
  let h1Count = 0;
  let section = '';
  let seenContent = false;
  let inCode = false;
  let badItems = 0;
  let badItemExample = '';
  let host = '';
  try { host = new URL(baseUrl).host; } catch { /* keep empty */ }

  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    if (/^\s*```/.test(line)) { inCode = !inCode; return; }
    if (inCode || !line.trim()) return;
    const h = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (h) {
      if (h[1].length === 1) {
        h1Count += 1;
        if (h1Count === 1) {
          title = h[2].trim();
          if (seenContent) errors.push(`The H1 title is on line ${i + 1}; it must come first`);
        }
      } else if (h[1].length === 2) {
        section = h[2].trim();
        sections.push({ title: section, links: 0 });
      }
      seenContent = true;
      return;
    }
    if (!seenContent || (title && !sections.length && summary === null && /^>/.test(line) && links.length === 0)) {
      if (/^>/.test(line) && title && summary === null) { summary = line.replace(/^>\s?/, '').trim(); seenContent = true; return; }
    }
    seenContent = true;
    if (/^\s*[-*+]\s+/.test(line) && section) {
      const m = line.match(LINK);
      // Plain prose bullets are fine; only items that try to be links and fail are reported.
      if (!m && !/\]\(|https?:\/\//.test(line)) return;
      if (!m) {
        badItems += 1;
        if (!badItemExample) badItemExample = `line ${i + 1}: ${line.trim().slice(0, 80)}`;
        return;
      }
      const url = m[2].replace(/^<|>$/g, '');
      let resolved: string | null = null;
      try {
        const u = new URL(url, baseUrl);
        if (/^https?:$/.test(u.protocol)) resolved = u.href;
      } catch { /* invalid */ }
      links.push({ text: m[1].replace(/\\(.)/g, '$1').trim(), url, resolved, notes: [m[3], m[4]].filter(Boolean).join(' ').replace(/\\(.)/g, '$1').trim(), section });
      sections[sections.length - 1].links += 1;
    }
  });

  if (!title) errors.push('No H1 title ("# Name of the site"): it is the only required part');
  if (h1Count > 1) errors.push(`${h1Count} H1 headings; the format has one, the title`);
  if (title && summary === null) warnings.push('No summary after the title ("> One or two sentences about the site")');
  if (!sections.length) warnings.push('No "## Section" headings with link lists; tools find nothing to follow');
  const empty = sections.filter((s) => s.links === 0);
  if (empty.length) warnings.push(`${empty.length} section(s) without links: ${empty.slice(0, 3).map((s) => `"${s.title}"`).join(', ')}`);
  if (badItems) warnings.push(`${badItems} list item(s) look like links but are not in the "- [name](url): notes" form (${badItemExample})`);
  const invalid = links.filter((l) => !l.resolved);
  if (invalid.length) errors.push(`${invalid.length} link(s) with an invalid URL: ${invalid.slice(0, 3).map((l) => l.url).join(', ')}`);
  const relative = links.filter((l) => l.resolved && !/^https?:\/\//i.test(l.url));
  if (relative.length) warnings.push(`${relative.length} relative link(s) (${relative[0].url}); absolute URLs work wherever the file is read`);
  const noNotes = links.filter((l) => !l.notes).length;
  if (links.length >= 5 && noNotes / links.length > 0.5) warnings.push(`${noNotes} of ${links.length} links have no description after the colon; a short note tells a model what the page is for`);
  const bytes = Buffer.byteLength(text);
  if (bytes > 100 * 1024) warnings.push(`${Math.round(bytes / 1024)} KB is long for an index meant to fit a model's context; move details to llms-full.txt or linked pages`);

  return {
    title, summary, sections, links: links.slice(0, 500), linkCount: links.length,
    markdownLinks: links.filter((l) => /\.md($|[?#])/i.test(l.url)).length,
    otherHostLinks: links.filter((l) => { try { return !!l.resolved && new URL(l.resolved).host !== host; } catch { return false; } }).length,
    bytes, errors, warnings,
  };
}
