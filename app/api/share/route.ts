import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { verifyResult, verifyAttachments } from '@/lib/security/signature';
import { saveShare, loadShare } from '@/lib/storage/shareStore';

const MAX_PAYLOAD_BYTES = 1024 * 1024; // 1MB per shared audit
const ID_PATTERN = /^[a-f0-9]{24}$/;

export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, 'share-create', 10);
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
    if (!('issues' in audit) || !Array.isArray(audit.issues) || !('score' in audit) || typeof audit.score !== 'number' || !('summary' in audit) || !('technical' in audit) || !verifyResult(audit)) {
      return NextResponse.json(
        { error: 'This audit cannot be shared: it was not produced by this server, or the server\'s signing key has changed since. Run the audit again, then share.' },
        { status: 400 }
      );
    }

    // PageSpeed and rendering results are signed on their own; unsigned ones are dropped.
    delete (audit as Record<string, unknown>).reportMetrics;
    verifyAttachments(audit as Record<string, unknown>);

    const id = crypto.randomBytes(12).toString('hex');
    await saveShare(id, audit);

    return NextResponse.json({ id });
  } catch (error) {
    console.error('[Share]', error);
    return NextResponse.json({ error: 'Failed to create share link' }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  const limited = await rateLimit(request, 'share-read', 60);
  if (limited) return limited;

  try {
    const id = request.nextUrl.searchParams.get('id') || '';
    // Strict format check also rules out path traversal.
    // (Older 12-char ids are still accepted for existing links.)
    if (!ID_PATTERN.test(id) && !/^[a-f0-9]{12}$/.test(id)) {
      return NextResponse.json({ error: 'Invalid share id' }, { status: 400 });
    }

    const audit = await loadShare(id);
    if (audit === null) {
      return NextResponse.json({ error: 'Shared audit not found or expired' }, { status: 404 });
    }

    return NextResponse.json(
      { audit },
      { headers: { 'Cache-Control': 'private, max-age=300' } }
    );
  } catch (error) {
    console.error('[Share]', error);
    return NextResponse.json({ error: 'Failed to load shared audit' }, { status: 500 });
  }
}
