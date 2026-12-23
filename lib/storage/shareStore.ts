// lib/storage/shareStore.ts
//
// Where shared audits live.
// - Redis (see ./redis.ts) when configured: every server instance sees every
//   share, and Redis drops entries itself when they expire. Required on Vercel.
// - Otherwise files in SHARE_STORE_DIR: fine for one long-running Node server
//   (PM2). On Vercel this falls back to /tmp, which belongs to one instance and
//   is wiped when it stops, so links break at random. /api/health reports it.

import { promises as fs } from 'fs';
import path from 'path';
import { requireProductionSecurity } from '../security/production';
import { redisCommand, redisConfig } from './redis';

export const SHARE_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const MAX_FILES = 500;
const CLEANUP_INTERVAL_MS = 1000 * 60 * 10;
const KEY_PREFIX = 'share:';

type Entry = { payload: unknown; createdAt: number };

export type ShareBackend = 'redis' | 'file' | 'file-ephemeral';

export function shareBackend(): ShareBackend {
  if (redisConfig()) return 'redis';
  return process.env.VERCEL && !process.env.SHARE_STORE_DIR ? 'file-ephemeral' : 'file';
}

function storeDir(): string {
  return process.env.SHARE_STORE_DIR || path.join(process.env.VERCEL ? '/tmp' : /*turbopackIgnore: true*/ process.cwd(), '.shared-audits');
}

let warnedEphemeral = false;

/** Store a new share. Never overwrites an existing id. */
export async function saveShare(id: string, payload: unknown): Promise<void> {
  requireProductionSecurity();
  const entry: Entry = { payload, createdAt: Date.now() };

  if (redisConfig()) {
    const result = await redisCommand(['SET', KEY_PREFIX + id, JSON.stringify(entry), 'PX', SHARE_TTL_MS, 'NX'], 5000);
    if (result !== 'OK') throw new Error('Share id already exists');
    return;
  }

  if (shareBackend() === 'file-ephemeral' && !warnedEphemeral) {
    warnedEphemeral = true;
    console.warn('[share] No Redis configured: share links are stored in this instance\'s /tmp and will break. Connect Upstash Redis to the project.');
  }
  void cleanupFiles();
  const dir = storeDir();
  await fs.mkdir(dir, { recursive: true });
  // 'wx' never overwrites an existing file
  await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify(entry), { encoding: 'utf-8', flag: 'wx' });
}

/** Load a share, or null when it does not exist or has expired. The id must already be validated. */
export async function loadShare(id: string): Promise<unknown | null> {
  requireProductionSecurity();
  if (redisConfig()) {
    const raw = await redisCommand(['GET', KEY_PREFIX + id]);
    if (typeof raw !== 'string') return null;
    return (JSON.parse(raw) as Entry).payload;
  }

  const file = path.join(storeDir(), `${id}.json`);
  let entry: Entry;
  try {
    entry = JSON.parse(await fs.readFile(file, 'utf-8'));
  } catch {
    return null;
  }
  if (Date.now() - entry.createdAt > SHARE_TTL_MS) {
    try { await fs.unlink(file); } catch { /* ignore */ }
    return null;
  }
  return entry.payload;
}

let lastCleanup = 0;

/** Remove expired files and enforce MAX_FILES. Uses file mtimes, so it never parses files. */
async function cleanupFiles() {
  const now = Date.now();
  if (now - lastCleanup < CLEANUP_INTERVAL_MS) return;
  lastCleanup = now;
  const dir = storeDir();
  try {
    const files = (await fs.readdir(/*turbopackIgnore: true*/ dir)).filter((f) => f.endsWith('.json'));
    const entries: { file: string; mtime: number }[] = [];
    for (const file of files) {
      try {
        const stat = await fs.stat(path.join(dir, file));
        if (now - stat.mtimeMs > SHARE_TTL_MS) await fs.unlink(path.join(dir, file));
        else entries.push({ file, mtime: stat.mtimeMs });
      } catch { /* ignore */ }
    }
    if (entries.length > MAX_FILES) {
      entries.sort((a, b) => a.mtime - b.mtime);
      for (const { file } of entries.slice(0, entries.length - MAX_FILES)) {
        try { await fs.unlink(path.join(dir, file)); } catch { /* ignore */ }
      }
    }
  } catch {
    // Directory may not exist yet
  }
}
