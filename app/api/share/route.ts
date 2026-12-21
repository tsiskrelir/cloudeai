import { NextRequest, NextResponse } from 'next/server';
import { promises as fs } from 'fs';
import path from 'path';
import crypto from 'crypto';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { verifyResult } from '@/lib/security/signature';

// File-based storage for shared audits.
// Works in dev and on a single server. On Vercel /tmp is per instance, so
// links can break; for real multi-instance hosting use Redis / KV / a DB.

const STORE_DIR = process.env.SHARE_STORE_DIR || path.join(process.env.VERCEL ? '/tmp' : /*turbopackIgnore: true*/ process.cwd(), '.shared-audits');
const MAX_ITEMS = 500;
const MAX_PAYLOAD_BYTES = 1024 * 1024; // 1MB per shared audit -> at most ~500MB on disk
const TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const CLEANUP_INTERVAL_MS = 1000 * 60 * 10;
const ID_PATTERN = /^[a-f0-9]{24}$/;

let lastCleanup = 0;

async function writeEntry(id: string, payload: unknown) {
  await fs.mkdir(STORE_DIR, { recursive: true });
  const entry = { payload, createdAt: Date.now() };
  // 'wx' never overwrites an existing file
  await fs.writeFile(path.join(STORE_DIR, `${id}.json`), JSON.stringify(entry), { encoding: 'utf-8', flag: 'wx' });
}

async function readEntry(id: string): Promise<{ payload: unknown; createdAt: number } | null> {
  try {
    const raw = await fs.readFile(path.join(STORE_DIR, `${id}.json`), 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Remove expired entries and enforce MAX_ITEMS. Uses file mtimes, so it never parses files. */
async function cleanupExpired() {
  const now = Date.now();
  if (now - lastCleanup < CLEANUP_INTERVAL_MS) return;
  lastCleanup = now;
  try {
    const files = (await fs.readdir(/*turbopackIgnore: true*/ STORE_DIR)).filter((f) => f.endsWith('.json'));
    const entries: { file: string; mtime: number }[] = [];
    for (const file of files) {
      try {
        const stat = await fs.stat(path.join(STORE_DIR, file));
        if (now - stat.mtimeMs > TTL_MS) await fs.unlink(path.join(STORE_DIR, file));
        else entries.push({ file, mtime: stat.mtimeMs });
      } catch { /* ignore */ }
    }
    if (entries.length > MAX_ITEMS) {
      entries.sort((a, b) => a.mtime - b.mtime);
      for (const { file } of entries.slice(0, entries.length - MAX_ITEMS)) {
        try { await fs.unlink(path.join(STORE_DIR, file)); } catch { /* ignore */ }
      }
    }
  } catch {
    // Directory may not exist yet
  }
}

export async function POST(request: NextRequest) {
  const limited = rateLimit(request, 'share-create', 10);
  if (limited) return limited;

  try {
    let body: { audit?: unknown };
    try {
      body = await readJsonBody(request, MAX_PAYLOAD_BYTES + 1024);
    } catch (e) {
      if (e instanceof BodyError) {
        const msg = e.status === 413 ? 'This audit is too large to share.' : e.message;
        return NextResponse.json({ error: msg }, { status: e.status });
      }
      throw e;
    }

    const audit = body?.audit;
    if (!audit || typeof audit !== 'object' || Array.isArray(audit)) {
      return NextResponse.json({ error: 'Audit payload is required' }, { status: 400 });
    }

    // Only results produced by this server can be shared.
    if (!verifyResult(audit)) {
      return NextResponse.json(
        { error: 'This audit cannot be shared because it was not produced by this server or was created before the last server restart. Run the audit again, then share.' },
        { status: 400 }
      );
    }

    void cleanupExpired();

    const id = crypto.randomBytes(12).toString('hex');
    await writeEntry(id, audit);

    return NextResponse.json({ id });
  } catch (error) {
    console.error('[Share]', error);
    return NextResponse.json({ error: 'Failed to create share link' }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  const limited = rateLimit(request, 'share-read', 60);
  if (limited) return limited;

  try {
    const id = request.nextUrl.searchParams.get('id') || '';
    // Strict format check also rules out path traversal.
    // (Older 12-char ids are still accepted for existing links.)
    if (!ID_PATTERN.test(id) && !/^[a-f0-9]{12}$/.test(id)) {
      return NextResponse.json({ error: 'Invalid share id' }, { status: 400 });
    }

    const entry = await readEntry(id);
    if (!entry) {
      return NextResponse.json({ error: 'Shared audit not found or expired' }, { status: 404 });
    }

    if (Date.now() - entry.createdAt > TTL_MS) {
      try { await fs.unlink(path.join(STORE_DIR, `${id}.json`)); } catch { /* ignore */ }
      return NextResponse.json({ error: 'Shared audit has expired' }, { status: 404 });
    }

    return NextResponse.json(
      { audit: entry.payload },
      { headers: { 'Cache-Control': 'private, max-age=300' } }
    );
  } catch (error) {
    console.error('[Share]', error);
    return NextResponse.json({ error: 'Failed to load shared audit' }, { status: 500 });
  }
}
