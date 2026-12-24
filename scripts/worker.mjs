#!/usr/bin/env node
// scripts/worker.mjs — a standalone driver for background crawls.
//
// Asks the app for worker time in a loop: each call runs one slice of the
// next crawl job (up to WORKER_SLICE_SECONDS) and answers with the outcome.
// It holds no credentials but the worker secret and never crawls on its own
// schedule: it only continues crawls that users started.
//
//   APP_URL=https://tools.example WORKER_SECRET=… node scripts/worker.mjs
//
// Run several for more parallel crawls; jobs are leased, so two workers never
// run the same crawl at once.
const app = (process.env.APP_URL || '').replace(/\/+$/, '');
const secret = process.env.WORKER_SECRET || '';
if (!app || secret.length < 32) {
  console.error('Set APP_URL and WORKER_SECRET (32+ characters).');
  process.exit(1);
}
const idleMs = Number(process.env.WORKER_IDLE_SECONDS || 10) * 1000;
let stopping = false;
process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

while (!stopping) {
  let outcome = 'error';
  try {
    const res = await fetch(`${app}/api/jobs/run?wait=1`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(120_000) });
    outcome = res.ok ? (await res.json()).outcome : `HTTP ${res.status}`;
  } catch (e) {
    outcome = e instanceof Error ? e.message : String(e);
  }
  console.log(new Date().toISOString(), outcome);
  if (outcome === 'idle') await sleep(idleMs);
  else if (!['continue', 'succeeded', 'paused', 'cancelled', 'retry', 'failed'].includes(outcome)) await sleep(Math.min(60_000, idleMs * 3));
}
