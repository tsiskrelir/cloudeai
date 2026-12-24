// lib/jobs/runner.ts
//
// How background crawls get worker time, without any schedule:
// - inline (default): starting a job, or a browser watching it, runs a slice
//   after the response (next/server `after`). When APP_URL and WORKER_SECRET
//   are set, a slice that did not finish asks /api/jobs/run for the next one,
//   so the crawl continues with the browser closed.
// - external: BACKGROUND_WORKER=external leaves the work to worker processes
//   (scripts/worker.mjs) that call /api/jobs/run with the secret.
import { timingSafeEqual } from 'node:crypto';
import type { Sql } from '../db/client';
import { runCrawlSlice, type SliceOutcome } from './crawlJob';

type Env = Record<string, string | undefined>;

export function workerConfig(env: Env = process.env) {
  const secret = (env.WORKER_SECRET || '').trim();
  return {
    mode: env.BACKGROUND_WORKER === 'external' ? 'external' as const : 'inline' as const,
    secret: secret.length >= 32 ? secret : null,
    sliceMs: Math.max(10, Math.min(Number(env.WORKER_SLICE_SECONDS) || 45, 800)) * 1000,
    appUrl: (env.APP_URL || '').trim().replace(/\/+$/, '') || null,
  };
}

export function workerAuthorised(header: string | null, env: Env = process.env): boolean {
  const { secret } = workerConfig(env);
  if (!secret || !header?.startsWith('Bearer ')) return false;
  const a = Buffer.from(header.slice(7)), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

let busy = 0;

/** Runs slices until the time budget is used; returns the last outcome. */
export async function runSlices(sql: Sql, budgetMs: number, env: Env = process.env): Promise<SliceOutcome> {
  const cfg = workerConfig(env);
  const until = Date.now() + budgetMs;
  let last: SliceOutcome = 'idle';
  busy++;
  try {
    while (Date.now() + Math.min(cfg.sliceMs, 10_000) < until) {
      const { outcome } = await runCrawlSlice(sql, { sliceMs: Math.min(cfg.sliceMs, until - Date.now() - 5_000) });
      last = outcome;
      if (outcome === 'idle') break;
    }
  } finally { busy--; }
  return last;
}

/** Asks the app for another slice (a new function invocation), when configured. */
export async function chainNext(env: Env = process.env): Promise<boolean> {
  const cfg = workerConfig(env);
  if (cfg.mode !== 'inline' || !cfg.secret || !cfg.appUrl) return false;
  try {
    const res = await fetch(`${cfg.appUrl}/api/jobs/run`, { method: 'POST', headers: { Authorization: `Bearer ${cfg.secret}` }, signal: AbortSignal.timeout(10_000) });
    return res.status === 202;
  } catch { return false; }
}

/** Work to do after a response: one budget of slices, then chain if work is left. */
export async function inlineWork(sql: Sql, budgetMs: number, env: Env = process.env): Promise<void> {
  if (workerConfig(env).mode !== 'inline' || busy > 0) return;
  const last = await runSlices(sql, budgetMs, env);
  if (last !== 'idle') await chainNext(env);
}
