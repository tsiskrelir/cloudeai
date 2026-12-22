#!/usr/bin/env node
// scripts/check-build.mjs
//
// Runs the production build the way Vercel runs functions: with Node's
// require(esm) switched off. jsdom 27+ pulls in ES-module-only packages, so it
// only works when Next bundles it (transpilePackages in next.config.js); kept
// as an external package it fails at runtime with ERR_REQUIRE_ESM while every
// unit test still passes. This audits a pasted page (no network) and fails
// unless the audit API answers 200.
//
//   npm run build && node scripts/check-build.mjs
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { readFileSync } from 'node:fs';

const port = Number(process.env.CHECK_PORT || 3319);
const base = `http://127.0.0.1:${port}`;

// Own process group, so stopping it also stops the server Next forks.
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(port), '-H', '127.0.0.1'], {
  detached: true,
  env: { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --no-experimental-require-module`.trim() },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
server.stdout.on('data', (d) => { log += d; });
server.stderr.on('data', (d) => { log += d; });

async function check() {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  const html = '<!doctype html><html lang="en"><head><title>Build check page title</title></head><body><h1>Build check</h1><p>Parsed by jsdom in the production build.</p></body></html>';
  const res = await fetch(`${base}/api/audit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ html, url: 'https://example.org/build-check' }),
  });
  const body = await res.text();
  if (res.status !== 200) throw new Error(`audit API returned ${res.status}: ${body.slice(0, 800)}`);
  const result = JSON.parse(body);
  if (typeof result.score !== 'number') throw new Error(`audit API returned no score: ${body.slice(0, 400)}`);
  console.log(`Production build audits with require(esm) disabled (score ${result.score}).`);

  // The render function needs Chromium's binary next to it.
  const trace = JSON.parse(readFileSync('.next/server/app/api/render/route.js.nft.json', 'utf8'));
  if (!trace.files.some((f) => f.endsWith('@sparticuz/chromium/bin/chromium.br'))) throw new Error('The render function does not ship @sparticuz/chromium/bin (outputFileTracingIncludes in next.config.js).');

  // With a local Chrome (CHROMIUM_EXECUTABLE_PATH), render a page through the API.
  if (process.env.CHROMIUM_EXECUTABLE_PATH) {
    const r = await fetch(`${base}/api/render`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: process.env.CHECK_RENDER_URL || 'https://example.com/' }) });
    const text = await r.text();
    if (r.status !== 200) throw new Error(`render API returned ${r.status}: ${text.slice(0, 800)}`);
    const rendered = JSON.parse(text);
    if (!rendered.rendered?.title) throw new Error(`render API returned no rendered page: ${text.slice(0, 400)}`);
    console.log(`Production build renders pages in Chromium (${rendered.durationMs} ms).`);
  } else {
    console.log('Render API not exercised: set CHROMIUM_EXECUTABLE_PATH to a local Chrome.');
  }
}

try {
  await check();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  console.error(log.slice(-2000));
  process.exitCode = 1;
} finally {
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* already gone */ }
}
