// lib/render/safeProxy.ts
//
// A local HTTP proxy for the headless browser. Chromium resolves DNS itself,
// so checking a URL before loading it cannot stop DNS rebinding (a host that
// resolves to a public address for the check and to 10.0.0.1 a moment later).
// With every browser connection going through this proxy, the address is
// resolved once, checked to be public (safeLookup) and used for the connection.
import http from 'http';
import net from 'net';
import { safeLookup, isAllowedPort, isBlockedHostname, privateHostsAllowed } from '../security/netguard';

export interface SafeProxy {
  port: number;
  /** Connections opened, refused (private, bad port, over the limit), and bytes received. */
  stats: { connections: number; refused: number; bytes: number };
  close: () => Promise<void>;
}

export interface SafeProxyOptions {
  /** Most connections or plain-HTTP requests to allow in total. */
  maxConnections?: number;
  /** Most bytes to pass back to the browser in total. */
  maxBytes?: number;
}

const splitHostPort = (value: string, fallback: number): [string, number] => {
  const m = value.match(/^\[?([^\]]+?)\]?(?::(\d+))?$/);
  return m ? [m[1], m[2] ? Number(m[2]) : fallback] : [value, fallback];
};

export async function startSafeProxy({ maxConnections = 300, maxBytes = 40 * 1024 * 1024 }: SafeProxyOptions = {}): Promise<SafeProxy> {
  const stats = { connections: 0, refused: 0, bytes: 0 };
  const sockets = new Set<net.Socket>();
  const allowed = (host: string, port: number) => {
    if (stats.connections >= maxConnections || stats.bytes >= maxBytes || !isAllowedPort(port) || (!privateHostsAllowed() && isBlockedHostname(host))) {
      stats.refused += 1;
      return false;
    }
    stats.connections += 1;
    return true;
  };
  const count = (chunk: Buffer, kill: () => void) => {
    stats.bytes += chunk.length;
    if (stats.bytes > maxBytes) kill();
  };

  const server = http.createServer((req, res) => {
    // Plain http:// through the proxy: the request line holds the full URL.
    let target: URL;
    try { target = new URL(req.url || ''); } catch { res.writeHead(400).end(); return; }
    const port = Number(target.port) || 80;
    if (target.protocol !== 'http:') { stats.refused += 1; res.writeHead(403).end(); return; }
    if (!allowed(target.hostname, port)) { res.writeHead(403).end(); return; }
    const upstream = http.request({ host: target.hostname, port, path: target.pathname + target.search, method: req.method, headers: req.headers, lookup: safeLookup, timeout: 15000 }, (up) => {
      res.writeHead(up.statusCode || 502, up.headers);
      up.on('data', (c: Buffer) => count(c, () => { up.destroy(); res.destroy(); }));
      up.pipe(res);
    });
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    upstream.on('timeout', () => upstream.destroy());
    req.pipe(upstream);
  });

  // https:// and wss:// through the proxy: CONNECT host:port, then a raw tunnel.
  server.on('connect', (req: http.IncomingMessage, client: net.Socket, head: Buffer) => {
    const [host, port] = splitHostPort(req.url || '', 443);
    if (!allowed(host, port)) { client.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    const upstream = net.connect({ host, port, lookup: safeLookup, timeout: 15000 }, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    sockets.add(upstream);
    sockets.add(client);
    upstream.on('data', (c: Buffer) => count(c, () => { upstream.destroy(); client.destroy(); }));
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'));
    client.on('error', () => upstream.destroy());
    upstream.on('close', () => { sockets.delete(upstream); client.destroy(); });
    client.on('close', () => { sockets.delete(client); upstream.destroy(); });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as net.AddressInfo).port;
  return {
    port,
    stats,
    close: () => new Promise<void>((resolve) => {
      sockets.forEach((s) => s.destroy());
      server.close(() => resolve());
      server.closeAllConnections?.();
    }),
  };
}
