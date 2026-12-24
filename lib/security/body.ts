// lib/security/body.ts
//
// Read a JSON request body with a hard size limit. request.json() reads the
// whole body into memory first, whatever its size.

import type { NextRequest } from 'next/server';

export class BodyError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = 'BodyError';
  }
}

export async function readJsonBody<T = unknown>(request: NextRequest, maxBytes: number): Promise<T> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new BodyError(`Request body too large (max ${Math.round(maxBytes / 1024 / 1024)}MB)`, 413);
  }

  const reader = request.body?.getReader();
  if (!reader) throw new BodyError('Request body is required', 400);

  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new BodyError(`Request body too large (max ${Math.round(maxBytes / 1024 / 1024)}MB)`, 413);
    }
    chunks.push(value);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf-8')) as T;
  } catch {
    throw new BodyError('Invalid JSON body', 400);
  }
}

/** The raw request body, refused above maxBytes (declared or actual). */
export async function readRawBody(request: NextRequest, maxBytes: number): Promise<Buffer> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new BodyError(`Request body too large (max ${Math.round(maxBytes / 1024 / 1024)}MB)`, 413);
  const reader = request.body?.getReader();
  if (!reader) throw new BodyError('Request body is required', 400);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) { await reader.cancel(); throw new BodyError(`Request body too large (max ${Math.round(maxBytes / 1024 / 1024)}MB)`, 413); }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
