// app/api/webmaster/route.ts
//
// GET: which index-status integrations are set up (never a secret), and
// whether the caller's access key is accepted.
// POST: inspect one URL in Google Search Console and/or Bing Webmaster Tools.
// Search Console data is private to the site owner, so both need the access
// key (header x-webmaster-key) unless the operator set WEBMASTER_PUBLIC=1.
import { NextRequest, NextResponse } from 'next/server';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { accessAllowed, inspectBing, inspectGoogle, webmasterStatus, WebmasterError, type WebmasterSource } from '@/lib/integrations/webmaster';

export const runtime = 'nodejs';
export const maxDuration = 60;

const noStore = { 'Cache-Control': 'no-store' };

export async function GET(request: NextRequest) {
  const limited = await rateLimit(request, 'webmaster-status', 30);
  if (limited) return limited;
  const status = webmasterStatus();
  const allowed = accessAllowed(request.headers.get('x-webmaster-key'));
  // The service account's e-mail only for callers with access: they add it in Search Console.
  return NextResponse.json({ ...status, google: { ...status.google, account: allowed ? status.google.account : null }, allowed }, { headers: noStore });
}

export async function POST(request: NextRequest) {
  const limited = await rateLimit(request, 'webmaster', 120);
  if (limited) return limited;
  const configured = webmasterStatus();
  if (!configured.google.configured && !configured.bing.configured) return NextResponse.json({ error: 'Neither Search Console nor Bing Webmaster Tools is set up on this server.' }, { status: 501, headers: noStore });
  if (!accessAllowed(request.headers.get('x-webmaster-key'))) {
    const mode = webmasterStatus().access;
    if (mode === 'per-user') return NextResponse.json({ error: 'Sign in and connect your own Search Console or Bing account in a project: shared server credentials are off on this multi-user installation.' }, { status: 403, headers: noStore });
    const locked = mode === 'locked';
    return NextResponse.json({ error: locked ? 'Index status is not open on this server: the operator has to set WEBMASTER_ACCESS_KEY.' : 'Enter the access key to use Search Console and Bing Webmaster Tools.' }, { status: locked ? 501 : 401, headers: noStore });
  }
  let body: { url?: unknown; sources?: unknown };
  try {
    body = await readJsonBody(request, 4 * 1024);
  } catch (e) {
    if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  if (!/^https?:\/\/[^\s]+$/i.test(url) || url.length > 2048) return NextResponse.json({ error: 'A full http(s) URL is required' }, { status: 400 });
  const status = webmasterStatus();
  const wanted = (Array.isArray(body.sources) ? body.sources : ['google-search-console', 'bing-webmaster-tools'])
    .filter((s): s is WebmasterSource => (s === 'google-search-console' && status.google.configured) || (s === 'bing-webmaster-tools' && status.bing.configured));
  if (!wanted.length) return NextResponse.json({ error: 'Neither Search Console nor Bing Webmaster Tools is set up on this server.' }, { status: 501, headers: noStore });
  const results = await Promise.all(wanted.map(async (source) => {
    try {
      return { source, result: await (source === 'google-search-console' ? inspectGoogle(url) : inspectBing(url)) };
    } catch (e) {
      return { source, error: e instanceof WebmasterError ? e.message : 'The inspection failed', code: e instanceof WebmasterError ? e.code : 'upstream' };
    }
  }));
  return NextResponse.json({ url, results }, { headers: noStore });
}
