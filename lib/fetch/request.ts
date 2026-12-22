import http from 'http';
import { reserveOutboundRequest } from '../security/requestBudget';
import https from 'https';
import net from 'net';
import type { IncomingHttpHeaders } from 'http';
import { assertSafeUrl, isPublicIp, privateHostsAllowed, safeLookup, BlockedRequestError } from '../security/netguard';

export interface RequestOptions {
  url: string;
  method?: 'GET' | 'HEAD';
  /** Overall deadline for the whole request, redirects included (ms). */
  timeout?: number;
  followRedirects?: boolean;
  maxRedirects?: number;
  readBody?: boolean;
  /** Maximum response body size in bytes. */
  maxBodySize?: number;
  headers?: Record<string, string>;
  /** Also return the undecoded body bytes (e.g. for gzip files). */
  keepRawBody?: boolean;
}

export interface RequestResult {
  status: number;
  headers: IncomingHttpHeaders;
  body?: string;
  rawBody?: Buffer;
  finalUrl: string;
}

const DEFAULT_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  Connection: 'close',
};

/** Pick the character set from the Content-Type header, then from <meta> in the first bytes. */
function detectCharset(contentType: string | undefined, head: Buffer): string {
  const fromHeader = contentType?.match(/charset\s*=\s*["']?([\w.:-]+)/i)?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  const sniff = head.subarray(0, 4096).toString('latin1');
  const fromMeta =
    sniff.match(/<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i)?.[1] ||
    sniff.match(/<\?xml[^>]+encoding\s*=\s*["']([\w.:-]+)/i)?.[1];
  return (fromMeta || 'utf-8').toLowerCase();
}

function decodeBody(buffer: Buffer, contentType: string | undefined): string {
  const charset = detectCharset(contentType, buffer);
  try {
    return new TextDecoder(charset).decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer); // unknown label
  }
}

/**
 * The only way this app talks to the network. Every hop (including each
 * redirect) is validated: http/https only, allowed ports, and the resolved IP
 * must be public (checked at connect time, so DNS tricks don't help).
 */
export async function requestUrl(options: RequestOptions): Promise<RequestResult> {
  const timeout = options.timeout ?? 15000;
  const deadline = Date.now() + timeout;
  return requestHop(options, 0, deadline);
}

async function requestHop(options: RequestOptions, redirectCount: number, deadline: number): Promise<RequestResult> {
  const {
    url,
    method = 'GET',
    followRedirects = true,
    maxRedirects = 5,
    readBody = true,
    maxBodySize = 5 * 1024 * 1024,
  } = options;

  if (redirectCount > maxRedirects) {
    throw new Error('Too many redirects');
  }

  const parsed = assertSafeUrl(url);
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');

  // IP literals skip DNS, so the lookup hook never sees them: check here.
  if (net.isIP(hostname) && !privateHostsAllowed() && !isPublicIp(hostname)) {
    throw new BlockedRequestError('Blocked: private or reserved address');
  }

  const remaining = Math.min(deadline - Date.now(), reserveOutboundRequest());
  if (remaining <= 0) throw new Error('Request timeout');

  const isHttps = parsed.protocol === 'https:';
  const lib = isHttps ? https : http;

  return new Promise<RequestResult>((resolve, reject) => {
    let finished = false;
    let timer: NodeJS.Timeout | undefined;
    const done = (err?: Error, result?: RequestResult) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(result!);
    };

    const req = lib.request(
      {
        hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method,
        headers: { ...DEFAULT_HEADERS, ...options.headers, Host: parsed.host },
        lookup: safeLookup as unknown as typeof import('dns').lookup,
        servername: net.isIP(hostname) ? undefined : hostname,
      },
      (res) => {
        const status = res.statusCode || 0;

        if (followRedirects && status >= 300 && status < 400 && res.headers.location) {
          res.destroy();
          let nextUrl: string;
          try {
            nextUrl = new URL(res.headers.location, url).href;
          } catch {
            done(new Error('Invalid redirect location'));
            return;
          }
          clearTimeout(timer);
          finished = true;
          requestHop({ ...options, url: nextUrl }, redirectCount + 1, deadline).then(resolve, reject);
          return;
        }

        if (!readBody || method === 'HEAD') {
          res.destroy();
          done(undefined, { status, headers: res.headers, finalUrl: url });
          return;
        }

        const declared = Number(res.headers['content-length']);
        if (Number.isFinite(declared) && declared > maxBodySize) {
          req.destroy();
          done(new Error('Response body too large'));
          return;
        }

        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBodySize) {
            req.destroy();
            done(new Error('Response body too large'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          done(undefined, {
            status,
            headers: res.headers,
            body: decodeBody(buffer, res.headers['content-type']),
            rawBody: options.keepRawBody ? buffer : undefined,
            finalUrl: url,
          });
        });
        res.on('error', (err) => done(err));
      }
    );

    // Hard deadline for the whole request (socket idle timeouts alone let a
    // slow server trickle bytes forever).
    timer = setTimeout(() => {
      req.destroy();
      done(new Error('Request timeout'));
    }, remaining);

    req.on('error', (err) => done(err));
    req.end();
  });
}

