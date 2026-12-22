// Small client-side helpers, kept free of React so they can be unit-tested.

/**
 * RFC 4180 CSV. Every cell is quoted and inner quotes are doubled. Cells that a
 * spreadsheet would run as a formula (=, +, -, @, tab, CR) get a leading
 * apostrophe: issue locations hold text copied from the audited page.
 */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          let text = cell == null ? '' : String(cell);
          if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
          return `"${text.replace(/"/g, '""')}"`;
        })
        .join(',')
    )
    .join('\r\n');
}

/** One URL per line; keeps http(s) URLs only, drops duplicates. */
export function parseUrlList(text: string): string[] {
  const seen = new Set<string>();
  for (const line of text.split('\n')) {
    const u = line.trim();
    if (/^https?:\/\//i.test(u)) seen.add(u);
  }
  return [...seen];
}

/** Host without "www.", or '' for pasted HTML without a usable URL. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Response body as an object, or null when it is not JSON. */
export async function readJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const data: unknown = await res.json();
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The error an API route sent: its message plus details and hint, when present. */
export function apiError(data: Record<string, unknown> | null): string {
  const parts = [data?.error ?? data?.message, data?.details, data?.hint].filter(
    (p, i, all): p is string => typeof p === 'string' && p.trim() !== '' && all.indexOf(p) === i
  );
  return parts.length ? parts.join(' — ') : 'The server sent no details (it may have crashed: check the server logs).';
}

// Use the audited URL and audit date, rather than the date the file was downloaded.
// Query strings and fragments are intentionally excluded: they may contain credentials.
export function reportFilename(
  result: { url: string; timestamp: string },
  format: 'json' | 'csv' | 'html' | 'pdf'
): string {
  let site = 'pasted-html';
  try {
    const url = new URL(result.url);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      let pathname = url.pathname;
      try { pathname = decodeURIComponent(pathname); } catch { /* keep encoded path */ }
      site = (url.host + pathname)
        .normalize('NFC')
        .replace(/[^\p{L}\p{N}._-]+/gu, '-')
        .replace(/[-.]+$/g, '');
      // Keep filenames comfortably within filesystem byte limits, even for Unicode paths.
      site = Array.from(site).slice(0, 100).join('');
      while (new TextEncoder().encode(site).length > 160) {
        site = Array.from(site).slice(0, -1).join('');
      }
      site = site.replace(/[-.]+$/g, '') || 'pasted-html';
    }
  } catch { /* no usable URL for pasted HTML */ }
  const auditDate = new Date(result.timestamp);
  const date = (Number.isNaN(auditDate.getTime()) ? new Date() : auditDate).toISOString().slice(0, 10);
  return `${site} - SEO report-${date}.${format}`;
}
