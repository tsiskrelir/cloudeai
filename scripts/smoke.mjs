#!/usr/bin/env node
// Smoke test against a running deployment: the pages and APIs a visitor uses.
//
//   node scripts/smoke.mjs https://cloudeai.vercel.app [expected-commit-sha]
//
// With a commit sha it first waits (up to 5 minutes) until /api/health reports
// that commit, so a test run right after a deploy checks the new version.
// Exits non-zero on failure. In GitHub Actions, problems are also printed as
// ::error:: / ::warning:: annotations.

const base = (process.argv[2] || process.env.SMOKE_BASE_URL || '').replace(/\/+$/, '');
const expectedSha = (process.argv[3] || '').slice(0, 7);
if (!base) {
  console.error('Usage: node scripts/smoke.mjs <base-url> [commit-sha]');
  process.exit(2);
}

const inActions = Boolean(process.env.GITHUB_ACTIONS);
let failures = 0;
const fail = (msg) => { failures++; console.log(inActions ? `::error::${msg}` : `FAIL  ${msg}`); };
const warn = (msg) => console.log(inActions ? `::warning::${msg}` : `WARN  ${msg}`);
const pass = (msg) => console.log(`ok    ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(path, init = {}, timeoutMs = 60_000) {
  const response = await fetch(base + path, { ...init, signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, text, json };
}

const describe = (r) => r.json ? JSON.stringify(r.json).slice(0, 300) : r.text.slice(0, 200).replace(/\s+/g, ' ');

async function main() {
  // 1. Health, and wait for the expected commit to be live.
  let health = null;
  const deadline = Date.now() + 5 * 60_000;
  for (;;) {
    try {
      const r = await request('/api/health', {}, 15_000);
      health = r;
      if (r.status === 200 && (!expectedSha || r.json?.commit === expectedSha)) break;
    } catch (e) {
      health = { status: 0, text: String(e), json: null };
    }
    if (Date.now() > deadline) break;
    await sleep(15_000);
  }
  if (health.status !== 200 || !health.json) {
    fail(`/api/health returned ${health.status}: ${describe(health)}`);
  } else {
    if (expectedSha && health.json.commit !== expectedSha) {
      warn(`/api/health reports commit ${health.json.commit}, expected ${expectedSha}; testing what is live.`);
    }
    pass(`/api/health: redis=${health.json.redis} shares=${health.json.shares} signing=${health.json.signing} rateLimit=${health.json.rateLimit}`);
    for (const w of health.json.warnings ?? []) warn(w);
  }

  // 2. Home page.
  const home = await request('/');
  if (home.status === 200 && /<html/i.test(home.text)) pass('home page');
  else fail(`home page returned ${home.status}`);

  // 3. A real audit.
  const audit = await request('/api/audit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://example.com' }),
  }, 90_000);
  const result = audit.json;
  if (audit.status !== 200 || typeof result?.score !== 'number' || typeof result?.signature !== 'string') {
    fail(`audit of example.com returned ${audit.status}: ${describe(audit)}`);
    return;
  }
  pass(`audit of example.com: score ${result.score}`);

  // 4. Share round trip. Several reads, so that on a multi-instance host the
  // reads are likely to reach other instances than the one that stored it.
  const sharesAreShared = health.json?.shares === 'redis';
  const report = sharesAreShared ? fail : warn;
  const create = await request('/api/share', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audit: result }),
  });
  if (create.status !== 200 || typeof create.json?.id !== 'string') {
    report(`creating a share link returned ${create.status}: ${describe(create)}`);
    return;
  }
  let reads = 0;
  for (let i = 0; i < 5; i++) {
    const read = await request(`/api/share?id=${create.json.id}`);
    if (read.status === 200 && read.json?.audit?.score === result.score) reads++;
  }
  if (reads === 5) pass('share link created and read back 5 times');
  else report(`share link read back only ${reads} of 5 times`);
}

main()
  .catch((e) => fail(`smoke test crashed: ${e?.stack || e}`))
  .finally(() => {
    console.log(failures ? `\n${failures} check(s) failed against ${base}` : `\nAll checks passed against ${base}`);
    process.exit(failures ? 1 : 0);
  });
