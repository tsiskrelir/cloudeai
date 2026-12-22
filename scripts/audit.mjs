#!/usr/bin/env node
// scripts/audit.mjs
//
// `npm audit --omit=dev` with a reviewed allow-list. Fails on any advisory at
// or above the given level (default: high) unless .github/audit-allowlist.json
// lists its GHSA id with a reason and an expiry date. An expired entry fails
// too, so every exception is looked at again.
//
//   node scripts/audit.mjs [--audit-level=high]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LEVELS = ['info', 'low', 'moderate', 'high', 'critical'];

/** A real date written as YYYY-MM-DD (so 2027-02-31 or 2027-03-311 are rejected, not read as "never expires"). */
const isCalendarDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};

const ghsaOf = (url = '') => url.match(/GHSA-[\w-]+/i)?.[0]?.toUpperCase() ?? null;

/**
 * Advisories in an `npm audit --json` report that are at or above `level`,
 * split into blocking ones and allow-listed ones, plus allow-list problems.
 */
export function evaluate(report, allowlist, level = 'high', today = new Date()) {
  const min = LEVELS.indexOf(level);
  const advisories = new Map();
  for (const vuln of Object.values(report.vulnerabilities ?? {})) {
    for (const via of vuln.via ?? []) {
      // String entries name another vulnerable package; its advisories are listed under it.
      if (typeof via !== 'object' || LEVELS.indexOf(via.severity) < min) continue;
      const id = ghsaOf(via.url) ?? String(via.source);
      advisories.set(id, { id, package: via.name, severity: via.severity, title: via.title, url: via.url, range: via.range });
    }
  }
  const entries = new Map((allowlist ?? []).map((e) => [String(e.id).toUpperCase(), e]));
  const blocking = [], allowed = [], problems = [];
  for (const adv of advisories.values()) {
    const entry = entries.get(adv.id);
    if (!entry) { blocking.push(adv); continue; }
    if (!entry.reason || !entry.expires) problems.push(`${adv.id}: allow-list entry needs "reason" and "expires"`);
    else if (!isCalendarDate(entry.expires)) problems.push(`${adv.id}: allow-list entry has an invalid expiry "${entry.expires}" (use YYYY-MM-DD)`);
    else if (new Date(`${entry.expires}T23:59:59Z`) < today) problems.push(`${adv.id}: allow-list entry expired on ${entry.expires}; re-check the advisory and renew or remove it`);
    else allowed.push({ ...adv, reason: entry.reason, expires: entry.expires });
  }
  // Entries that no longer match anything should be removed, not kept around.
  const unused = [...entries.keys()].filter((id) => !advisories.has(id));
  return { blocking, allowed, problems, unused };
}

function main() {
  const level = process.argv.find((a) => a.startsWith('--audit-level='))?.split('=')[1] ?? 'high';
  let raw;
  try {
    raw = execFileSync('npm', ['audit', '--omit=dev', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  } catch (e) {
    raw = e.stdout; // npm audit exits non-zero when it finds anything
  }
  const report = JSON.parse(raw);
  if (report.error) throw new Error(`npm audit failed: ${report.error.summary ?? JSON.stringify(report.error)}`);
  const allowlist = JSON.parse(readFileSync(new URL('../.github/audit-allowlist.json', import.meta.url), 'utf8'));
  const { blocking, allowed, problems, unused } = evaluate(report, allowlist, level);

  for (const a of allowed) console.log(`allowed  ${a.id} ${a.package} (${a.severity}) until ${a.expires}: ${a.reason}`);
  for (const id of unused) console.log(`note     ${id} is allow-listed but no longer reported; remove it from .github/audit-allowlist.json`);
  for (const a of blocking) console.error(`BLOCKING ${a.id} ${a.package} ${a.range} (${a.severity}): ${a.title} ${a.url}`);
  for (const p of problems) console.error(`BLOCKING ${p}`);
  if (blocking.length || problems.length) process.exit(1);
  console.log(`No unreviewed ${level} or critical advisories in production dependencies.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
