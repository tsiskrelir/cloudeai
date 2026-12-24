// app/api/jobs/run/route.ts — gives the background crawl worker time.
// Only with `Authorization: Bearer WORKER_SECRET`. `?wait=1` runs a slice
// before answering (for scripts/worker.mjs); otherwise the work runs after
// the 202 answer.
import { NextRequest, NextResponse, after } from 'next/server';
import { getSql } from '@/lib/db/client';
import { runSlices, inlineWork, workerAuthorised, workerConfig } from '@/lib/jobs/runner';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!workerAuthorised(request.headers.get('authorization'))) return NextResponse.json({ error: 'Not allowed' }, { status: 401 });
  const sql = getSql();
  if (!sql) return NextResponse.json({ error: 'No database' }, { status: 501 });
  const budget = Math.min(workerConfig().sliceMs + 5_000, 55_000);
  if (request.nextUrl.searchParams.get('wait') === '1') {
    const outcome = await runSlices(sql, budget);
    return NextResponse.json({ outcome }, { headers: { 'Cache-Control': 'no-store' } });
  }
  after(() => inlineWork(sql, budget));
  return NextResponse.json({ accepted: true }, { status: 202, headers: { 'Cache-Control': 'no-store' } });
}
