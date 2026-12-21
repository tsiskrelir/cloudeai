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

/** The error text an API route sent, if any. */
export function apiError(data: Record<string, unknown> | null): string {
  const msg = data?.error ?? data?.details ?? data?.message;
  return typeof msg === 'string' && msg ? msg : 'No error details from API';
}
