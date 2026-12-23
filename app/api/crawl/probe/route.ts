// app/api/crawl/probe/route.ts
//
// Asks the site for URLs that cannot exist, in up to five folders (the root,
// language folders, large sections), to see how it answers a missing page.
// The browser picks the folders and leaves out those robots.txt disallows.
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { withRequestBudget } from '@/lib/security/requestBudget';
import { assertPublicDestination } from '@/lib/security/netguard';
import { rateLimit } from '@/lib/security/rateLimit';
import { readJsonBody, BodyError } from '@/lib/security/body';
import { parseFetchConfig } from '@/lib/crawl/config';
import { crawlPage, pool } from '@/lib/crawl/fetchPage';
import { probePath, toProbe } from '@/lib/crawl/soft404';
import type { CrawledPage } from '@/lib/crawl/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_PROBES = 5;

export async function POST(request: NextRequest) {
  return withRequestBudget(MAX_PROBES * 11, 55_000, () => handlePost(request));
}

async function handlePost(request: NextRequest) {
  const limited = await rateLimit(request, 'crawlprobe', 6);
  if (limited) return limited;
  let body: { start?: unknown; bases?: unknown; config?: unknown };
  try {
    body = await readJsonBody(request, 16 * 1024);
  } catch (e) {
    if (e instanceof BodyError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }
  let origin: string;
  try {
    const u = new URL(String(body.start ?? ''));
    if (!/^https?:$/.test(u.protocol)) throw new Error();
    origin = u.origin;
  } catch {
    return NextResponse.json({ error: 'A valid start URL is required' }, { status: 400 });
  }
  const { config, error } = parseFetchConfig(body.config);
  if (error) return NextResponse.json({ error }, { status: 400 });
  const bases = [...new Set((Array.isArray(body.bases) ? body.bases : [])
    .filter((b): b is string => typeof b === 'string' && /^\/[^?#\s]{0,200}$/.test(b) && !b.includes('..')))]
    .slice(0, MAX_PROBES);
  if (!bases.length) return NextResponse.json({ error: 'No folders to test' }, { status: 400 });
  try { await assertPublicDestination(origin); } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Blocked' }, { status: 400 });
  }
  const token = randomUUID().slice(0, 8);
  const urls = bases.map((b) => new URL(probePath(b, token), origin).href);
  let pages: CrawledPage[];
  if (config.render === 'js' && process.env.RENDERING_DISABLED !== '1') {
    const { renderPages } = await import('@/lib/crawl/renderHtml');
    pages = await renderPages(urls, config);
  } else {
    pages = await pool(urls, 3, (u) => crawlPage(u, config));
  }
  return NextResponse.json({ probes: pages.map((p, i) => toProbe(p, bases[i])) });
}
