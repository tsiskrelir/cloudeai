// lib/logs/parse.ts
//
// Server access log lines: Apache and Nginx (common and combined, with an
// optional response time at the end), Cloudflare Logpush (NDJSON) and W3C
// extended (IIS). Runs in the browser on a stream, one line at a time, so a
// large file never sits in memory. Crawlers are identified by user agent here
// and verified separately by IP: a user-agent string alone proves nothing.
// What leaves the browser is aggregated per day, crawler, path and status;
// query values are removed (parameter names kept) and no IP address or user
// agent is stored.

export type LogFormat = 'combined' | 'cloudflare' | 'w3c';
export interface LogEntry { ip: string; time: number; method: string; path: string; status: number; bytes: number; ua: string; ms: number | null; host: string | null }

export interface BotDef { id: string; name: string; owner: string; kind: 'search' | 'ai-search' | 'ai-user' | 'ai-training' | 'seo-tool' | 'other'; re: RegExp; verify: 'google' | 'bing' | null }
/** Order matters: the first match wins (more specific names first). */
export const BOTS: BotDef[] = [
  { id: 'googlebot-image', name: 'Googlebot-Image', owner: 'Google', kind: 'search', re: /Googlebot-Image/i, verify: 'google' },
  { id: 'googlebot-video', name: 'Googlebot-Video', owner: 'Google', kind: 'search', re: /Googlebot-Video/i, verify: 'google' },
  { id: 'googlebot-news', name: 'Googlebot-News', owner: 'Google', kind: 'search', re: /Googlebot-News/i, verify: 'google' },
  { id: 'google-inspection', name: 'Google-InspectionTool', owner: 'Google', kind: 'search', re: /Google-InspectionTool/i, verify: 'google' },
  { id: 'storebot-google', name: 'Storebot-Google', owner: 'Google', kind: 'search', re: /Storebot-Google/i, verify: 'google' },
  { id: 'googleother', name: 'GoogleOther', owner: 'Google', kind: 'other', re: /GoogleOther/i, verify: 'google' },
  { id: 'adsbot-google', name: 'AdsBot-Google', owner: 'Google', kind: 'other', re: /AdsBot-Google|Mediapartners-Google/i, verify: 'google' },
  { id: 'googlebot-smartphone', name: 'Googlebot Smartphone', owner: 'Google', kind: 'search', re: /Googlebot\/[\d.]+.*Mobile|Mobile.*Googlebot\/[\d.]+/i, verify: 'google' },
  { id: 'googlebot-desktop', name: 'Googlebot Desktop', owner: 'Google', kind: 'search', re: /Googlebot\/[\d.]+|\bGooglebot\b/i, verify: 'google' },
  { id: 'bingbot', name: 'bingbot', owner: 'Microsoft', kind: 'search', re: /bingbot|BingPreview|msnbot|AdIdxBot/i, verify: 'bing' },
  { id: 'oai-searchbot', name: 'OAI-SearchBot', owner: 'OpenAI', kind: 'ai-search', re: /OAI-SearchBot/i, verify: null },
  { id: 'chatgpt-user', name: 'ChatGPT-User', owner: 'OpenAI', kind: 'ai-user', re: /ChatGPT-User/i, verify: null },
  { id: 'gptbot', name: 'GPTBot', owner: 'OpenAI', kind: 'ai-training', re: /GPTBot/i, verify: null },
  { id: 'claude-searchbot', name: 'Claude-SearchBot', owner: 'Anthropic', kind: 'ai-search', re: /Claude-SearchBot/i, verify: null },
  { id: 'claude-user', name: 'Claude-User', owner: 'Anthropic', kind: 'ai-user', re: /Claude-User/i, verify: null },
  { id: 'claudebot', name: 'ClaudeBot', owner: 'Anthropic', kind: 'ai-training', re: /ClaudeBot/i, verify: null },
  { id: 'perplexity-user', name: 'Perplexity-User', owner: 'Perplexity', kind: 'ai-user', re: /Perplexity-User/i, verify: null },
  { id: 'perplexitybot', name: 'PerplexityBot', owner: 'Perplexity', kind: 'ai-search', re: /PerplexityBot/i, verify: null },
  { id: 'applebot', name: 'Applebot', owner: 'Apple', kind: 'search', re: /Applebot/i, verify: null },
  { id: 'duckduckbot', name: 'DuckDuckBot', owner: 'DuckDuckGo', kind: 'search', re: /DuckDuck(?:Go-Favicons-)?Bot/i, verify: null },
  { id: 'yandexbot', name: 'YandexBot', owner: 'Yandex', kind: 'search', re: /YandexBot|YandexImages|YandexMobileBot/i, verify: null },
  { id: 'baiduspider', name: 'Baiduspider', owner: 'Baidu', kind: 'search', re: /Baiduspider/i, verify: null },
  { id: 'petalbot', name: 'PetalBot', owner: 'Huawei', kind: 'search', re: /PetalBot/i, verify: null },
  { id: 'amazonbot', name: 'Amazonbot', owner: 'Amazon', kind: 'other', re: /Amazonbot/i, verify: null },
  { id: 'meta-externalagent', name: 'meta-externalagent', owner: 'Meta', kind: 'ai-training', re: /meta-external(?:agent|fetcher)|facebookexternalhit/i, verify: null },
  { id: 'bytespider', name: 'Bytespider', owner: 'ByteDance', kind: 'ai-training', re: /Bytespider/i, verify: null },
  { id: 'ccbot', name: 'CCBot', owner: 'Common Crawl', kind: 'ai-training', re: /CCBot/i, verify: null },
  { id: 'ahrefsbot', name: 'AhrefsBot', owner: 'Ahrefs', kind: 'seo-tool', re: /AhrefsBot|AhrefsSiteAudit/i, verify: null },
  { id: 'semrushbot', name: 'SemrushBot', owner: 'Semrush', kind: 'seo-tool', re: /SemrushBot|SiteAuditBot/i, verify: null },
  { id: 'mj12bot', name: 'MJ12bot', owner: 'Majestic', kind: 'seo-tool', re: /MJ12bot/i, verify: null },
  { id: 'dotbot', name: 'DotBot', owner: 'Moz', kind: 'seo-tool', re: /DotBot|rogerbot/i, verify: null },
  { id: 'screaming-frog', name: 'Screaming Frog', owner: 'Screaming Frog', kind: 'seo-tool', re: /Screaming Frog/i, verify: null },
  { id: 'other-bot', name: 'Other bots', owner: '—', kind: 'other', re: /bot\b|crawler|spider|crawl|slurp|fetch(?:er)?\b|python-requests|curl\/|wget\/|Go-http-client|HeadlessChrome/i, verify: null },
];
export const botById = new Map(BOTS.map((b) => [b.id, b]));
export function identifyBot(ua: string): BotDef | null {
  for (const b of BOTS) if (b.re.test(ua)) return b;
  return null;
}

/* ------------------------------------------------------------ formats */

const MONTH: Record<string, number> = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
/** "10/Oct/2026:13:55:36 +0200" -> epoch ms. */
export function clfTime(s: string): number {
  const m = /^(\d{2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})(?:\s*([+-])(\d{2}):?(\d{2}))?/.exec(s);
  if (!m || MONTH[m[2]] === undefined) return NaN;
  const utc = Date.UTC(+m[3], MONTH[m[2]], +m[1], +m[4], +m[5], +m[6]);
  const off = m[7] ? (m[7] === '-' ? -1 : 1) * (+m[8] * 60 + +m[9]) * 60_000 : 0;
  return utc - off;
}

// ip ident user [time] "request" status bytes ["referer" "ua"] [rest]
const COMBINED = /^(\S+) \S+ \S+ \[([^\]]+)\] "([^"]*)" (\d{3}) (\d+|-)(?: "(?:[^"\\]|\\.)*" "((?:[^"\\]|\\.)*)")?(.*)$/;

function trailingMs(rest: string): number | null {
  const kv = /\b(?:rt|request_time|rtime|duration)=([\d.]+)/.exec(rest);
  if (kv) return Math.round(parseFloat(kv[1]) * 1000);
  const last = rest.trim().split(/\s+/).pop() ?? '';
  // Nginx $request_time: seconds with milliseconds ("0.123"); Apache %D: microseconds (an integer).
  if (/^\d+\.\d+$/.test(last)) return Math.round(parseFloat(last) * 1000);
  if (/^\d{1,9}$/.test(last) && rest.trim().length) return Math.round(parseInt(last, 10) / 1000);
  return null;
}

export function parseCombined(line: string): LogEntry | null {
  const m = COMBINED.exec(line);
  if (!m) return null;
  const req = m[3].split(' ');
  if (req.length < 2) return null;
  const time = clfTime(m[2]);
  if (Number.isNaN(time)) return null;
  return { ip: m[1], time, method: req[0], path: req[1], status: +m[4], bytes: m[5] === '-' ? 0 : +m[5], ua: (m[6] ?? '').replace(/\\"/g, '"'), ms: trailingMs(m[7] ?? ''), host: null };
}

function cfTime(v: unknown): number {
  if (typeof v === 'number') return v > 1e17 ? Math.round(v / 1e6) : v > 1e14 ? Math.round(v / 1e3) : v > 1e11 ? v : v * 1000; // ns, µs, ms, s
  if (typeof v === 'string') return /^\d+$/.test(v) ? cfTime(Number(v)) : Date.parse(v);
  return NaN;
}
export function parseCloudflare(line: string): LogEntry | null {
  if (!line.startsWith('{')) return null;
  let o: Record<string, unknown>;
  try { o = JSON.parse(line); } catch { return null; }
  const path = (o.ClientRequestURI ?? o.ClientRequestPath) as string | undefined;
  const status = Number(o.EdgeResponseStatus ?? o.OriginResponseStatus);
  const time = cfTime(o.EdgeStartTimestamp ?? o.EdgeEndTimestamp);
  if (typeof path !== 'string' || !status || Number.isNaN(time)) return null;
  const ms = o.OriginResponseDurationMs ?? o.EdgeTimeToFirstByteMs;
  return { ip: String(o.ClientIP ?? ''), time, method: String(o.ClientRequestMethod ?? 'GET'), path, status, bytes: Number(o.EdgeResponseBytes ?? 0) || 0, ua: String(o.ClientRequestUserAgent ?? ''), ms: typeof ms === 'number' ? Math.round(ms) : null, host: typeof o.ClientRequestHost === 'string' ? o.ClientRequestHost : null };
}

export function w3cFields(line: string): string[] | null {
  return line.startsWith('#Fields:') ? line.slice(8).trim().split(/\s+/) : null;
}
export function parseW3c(line: string, fields: string[]): LogEntry | null {
  if (line.startsWith('#')) return null;
  const v = line.split(' ');
  const f = (n: string) => { const i = fields.indexOf(n); return i >= 0 ? v[i] : undefined; };
  const date = f('date'), t = f('time'), stem = f('cs-uri-stem'), status = Number(f('sc-status'));
  if (!date || !t || !stem || !status) return null;
  const q = f('cs-uri-query');
  const taken = f('time-taken');
  return { ip: f('c-ip') ?? '', time: Date.parse(`${date}T${t}Z`), method: f('cs-method') ?? 'GET', path: stem + (q && q !== '-' ? `?${q}` : ''), status, bytes: Number(f('sc-bytes')) || 0, ua: (f('cs(User-Agent)') ?? '').replace(/\+/g, ' '), ms: taken ? Number(taken) : null, host: f('cs-host') ?? null };
}

export function detectFormat(lines: string[]): LogFormat | null {
  for (const l of lines) {
    if (!l.trim()) continue;
    if (w3cFields(l) || l.startsWith('#Software') || l.startsWith('#Version')) return 'w3c';
    if (parseCloudflare(l)) return 'cloudflare';
    if (parseCombined(l)) return 'combined';
  }
  return null;
}

/* ------------------------------------------------------------ privacy */

/** Path with query values removed: "/a?id=5&q=x" -> "/a?id=&q=". Fragment dropped, length capped. */
export function redactPath(raw: string): string {
  let p = raw;
  try { if (/^https?:\/\//i.test(p)) { const u = new URL(p); p = u.pathname + u.search; } } catch { /* keep */ }
  const hash = p.indexOf('#');
  if (hash >= 0) p = p.slice(0, hash);
  const q = p.indexOf('?');
  if (q >= 0) {
    const names = p.slice(q + 1).split('&').filter(Boolean).map((kv) => kv.split('=')[0].slice(0, 40)).sort();
    p = p.slice(0, q) + (names.length ? '?' + names.map((n) => `${n}=`).join('&') : '');
  }
  return p.slice(0, 500) || '/';
}

/* ------------------------------------------------------------ aggregation */

export type Verified = 'verified' | 'failed' | 'unverified';
export interface LogHit { day: string; bot: string; verified: Verified; path: string; status: number; hits: number; bytes: number; msTotal: number; msCount: number }
export interface LogSummary {
  lines: number; parsed: number; skipped: number; outOfRange: number; firstAt: string | null; lastAt: string | null;
  humans: number; bots: Record<string, number>; hosts: Record<string, number>; truncatedPaths: number;
}

export const MAX_HIT_ROWS = 100_000;

export class LogAggregator {
  private rows = new Map<string, LogHit>();
  summary: LogSummary = { lines: 0, parsed: 0, skipped: 0, outOfRange: 0, firstAt: null, lastAt: null, humans: 0, bots: {}, hosts: {}, truncatedPaths: 0 };
  private first = Infinity; private last = -Infinity;
  constructor(private verdict: (bot: BotDef, ip: string) => Verified, private range: { from: number | null; to: number | null } = { from: null, to: null }) {}

  add(e: LogEntry | null): void {
    this.summary.lines++;
    if (!e) { this.summary.skipped++; return; }
    if ((this.range.from != null && e.time < this.range.from) || (this.range.to != null && e.time >= this.range.to)) { this.summary.outOfRange++; return; }
    this.summary.parsed++;
    if (e.time < this.first) this.first = e.time;
    if (e.time > this.last) this.last = e.time;
    if (e.host) { const h = e.host.toLowerCase(); if (Object.keys(this.summary.hosts).length < 50 || this.summary.hosts[h]) this.summary.hosts[h] = (this.summary.hosts[h] ?? 0) + 1; }
    const bot = identifyBot(e.ua);
    if (!bot) { this.summary.humans++; return; }
    this.summary.bots[bot.id] = (this.summary.bots[bot.id] ?? 0) + 1;
    const verified = this.verdict(bot, e.ip);
    const day = new Date(e.time).toISOString().slice(0, 10);
    const path = redactPath(e.path);
    const k = `${day}\u0000${bot.id}\u0000${verified}\u0000${path}\u0000${e.status}`;
    const r = this.rows.get(k);
    if (r) { r.hits++; r.bytes += e.bytes; if (e.ms != null) { r.msTotal += e.ms; r.msCount++; } }
    else this.rows.set(k, { day, bot: bot.id, verified, path, status: e.status, hits: 1, bytes: e.bytes, msTotal: e.ms ?? 0, msCount: e.ms != null ? 1 : 0 });
  }

  /** Rows to upload: at most MAX_HIT_ROWS; the rarest paths are folded into "(other paths)" per day, crawler and status. */
  result(): { hits: LogHit[]; summary: LogSummary } {
    this.summary.firstAt = Number.isFinite(this.first) ? new Date(this.first).toISOString() : null;
    this.summary.lastAt = Number.isFinite(this.last) ? new Date(this.last).toISOString() : null;
    let hits = [...this.rows.values()];
    if (hits.length > MAX_HIT_ROWS) {
      const byPath = new Map<string, number>();
      for (const h of hits) byPath.set(h.path, (byPath.get(h.path) ?? 0) + h.hits);
      const keep = new Set([...byPath].sort((a, b) => b[1] - a[1]).map(([p]) => p).slice(0, Math.floor(MAX_HIT_ROWS / 4)));
      const folded = new Map<string, LogHit>();
      const out: LogHit[] = [];
      for (const h of hits) {
        if (keep.has(h.path)) { out.push(h); continue; }
        const k = `${h.day}\u0000${h.bot}\u0000${h.verified}\u0000${h.status}`;
        const f = folded.get(k);
        if (f) { f.hits += h.hits; f.bytes += h.bytes; f.msTotal += h.msTotal; f.msCount += h.msCount; } else folded.set(k, { ...h, path: '(other paths)' });
      }
      this.summary.truncatedPaths = byPath.size - keep.size;
      hits = [...out, ...folded.values()].slice(0, MAX_HIT_ROWS);
    }
    return { hits, summary: this.summary };
  }
}

/** Lines of a stream of text chunks (handles CRLF and a last line without newline). */
export async function* linesOf(chunks: AsyncIterable<string>): AsyncGenerator<string> {
  let rest = '';
  for await (const c of chunks) {
    rest += c;
    let i: number;
    while ((i = rest.indexOf('\n')) >= 0) { yield rest.slice(0, i).replace(/\r$/, ''); rest = rest.slice(i + 1); }
    if (rest.length > 1_000_000) { yield rest; rest = ''; } // a "line" over 1 MB is not a log line
  }
  if (rest) yield rest.replace(/\r$/, '');
}

/** A parser for one file; 'meta' marks header lines (W3C directives) that are not requests. */
export function lineParser(format: LogFormat): (line: string) => LogEntry | null | 'meta' {
  let fields: string[] | null = null;
  return (line: string) => {
    if (!line.trim()) return 'meta';
    if (format === 'combined') return parseCombined(line);
    if (format === 'cloudflare') return parseCloudflare(line);
    if (line.startsWith('#')) { const f = w3cFields(line); if (f) fields = f; return 'meta'; }
    return fields ? parseW3c(line, fields) : null;
  };
}
