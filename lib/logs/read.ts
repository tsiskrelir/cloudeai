// lib/logs/read.ts — browser only: reads a log file as a stream of lines
// (gzip is unpacked on the fly) and runs the two passes: collect the IP
// addresses that claim to be Googlebot or bingbot, verify them on the server,
// then aggregate. The file is never held in memory as a whole.
import { detectFormat, identifyBot, lineParser, linesOf, LogAggregator, type LogFormat, type LogHit, type LogSummary, type Verified } from './parse';

export const MAX_CLAIMED_IPS = 20_000;

async function* textChunks(file: Blob): AsyncGenerator<string> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  let stream: ReadableStream<Uint8Array> = file.stream();
  if (head[0] === 0x1f && head[1] === 0x8b) stream = stream.pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  const reader = stream.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader();
  for (;;) { const { done, value } = await reader.read(); if (done) return; yield value; }
}

export interface ReadProgress { pass: 1 | 2; lines: number }
export interface ReadResult { format: LogFormat; hits: LogHit[]; summary: LogSummary & { verification: Record<string, { verified: number; failed: number; unverified: number; rangesFrom: string | null }> } }

export async function analyseLogFile(file: Blob, opts: {
  from: number | null; to: number | null;
  verify: (operator: 'google' | 'bing', ips: string[]) => Promise<Record<string, { status: Verified }>>;
  onProgress?: (p: ReadProgress) => void;
}): Promise<ReadResult> {
  // Format from the first lines.
  const first: string[] = [];
  for await (const l of linesOf(textChunks(file))) { first.push(l); if (first.length >= 50) break; }
  const format = detectFormat(first);
  if (!format) throw new Error('Unknown log format. Supported: Apache and Nginx common or combined, Cloudflare Logpush (JSON lines), W3C extended (IIS).');

  // Pass 1: addresses claiming to be a verifiable crawler.
  const claimed = { google: new Set<string>(), bing: new Set<string>() };
  let parse = lineParser(format), n = 0;
  for await (const line of linesOf(textChunks(file))) {
    const e = parse(line);
    if (++n % 50_000 === 0) { opts.onProgress?.({ pass: 1, lines: n }); await new Promise((r) => setTimeout(r)); }
    if (!e || e === 'meta' || !e.ip) continue;
    const bot = identifyBot(e.ua);
    if (bot?.verify && claimed[bot.verify].size < MAX_CLAIMED_IPS) claimed[bot.verify].add(e.ip);
  }
  const verdicts = new Map<string, Verified>();
  const verification: ReadResult['summary']['verification'] = {};
  for (const op of ['google', 'bing'] as const) {
    const ips = [...claimed[op]];
    const counts = { verified: 0, failed: 0, unverified: 0, rangesFrom: null as string | null };
    for (let i = 0; i < ips.length; i += 5000) {
      const res = await opts.verify(op, ips.slice(i, i + 5000));
      for (const [ip, v] of Object.entries(res)) { verdicts.set(`${op}|${ip}`, v.status); counts[v.status]++; }
    }
    if (ips.length) verification[op] = counts;
  }

  // Pass 2: aggregate.
  const agg = new LogAggregator((bot, ip) => (bot.verify ? verdicts.get(`${bot.verify}|${ip}`) ?? 'unverified' : 'unverified'), { from: opts.from, to: opts.to });
  parse = lineParser(format); n = 0;
  for await (const line of linesOf(textChunks(file))) {
    const e = parse(line);
    if (++n % 50_000 === 0) { opts.onProgress?.({ pass: 2, lines: n }); await new Promise((r) => setTimeout(r)); }
    if (e === 'meta') continue;
    agg.add(e);
  }
  const { hits, summary } = agg.result();
  return { format, hits, summary: { ...summary, verification } };
}
