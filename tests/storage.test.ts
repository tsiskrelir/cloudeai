import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

// A fake of the Upstash REST pipeline endpoint, with just the commands we use.
function fakeUpstash() {
  const data = new Map<string, { value: string; expiresAt: number }>();
  const live = (k: string) => {
    const e = data.get(k);
    if (e && e.expiresAt <= Date.now()) { data.delete(k); return undefined; }
    return e;
  };
  const run = (cmd: string[]): unknown => {
    const [op, key, ...rest] = cmd;
    switch (op) {
      case 'PING': return 'PONG';
      case 'GET': return live(key)?.value ?? null;
      case 'SET': {
        const px = rest.indexOf('PX');
        const ttl = px >= 0 ? Number(rest[px + 1]) : Infinity;
        if (rest.includes('NX') && live(key)) return null;
        data.set(key, { value: rest[0], expiresAt: Date.now() + ttl });
        return 'OK';
      }
      case 'EVAL': {
        // Only the rate-limit script is used; emulate it (Redis runs it atomically).
        const [, k, ms] = rest; // numkeys, key, window
        expect(key).toMatch(/INCR[\s\S]*PTTL[\s\S]*PEXPIRE/);
        const count = run(['INCR', k]) as number;
        const e = data.get(k)!;
        if (e.expiresAt === Infinity) e.expiresAt = Date.now() + Number(ms);
        return count;
      }
      case 'INCR': {
        const e = live(key) ?? { value: '0', expiresAt: Infinity };
        e.value = String(Number(e.value) + 1);
        data.set(key, e);
        return Number(e.value);
      }
      default: throw new Error(`unsupported ${op}`);
    }
  };
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('https://redis.example/pipeline');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-token');
    const commands = JSON.parse(String(init.body)) as string[][];
    return new Response(JSON.stringify(commands.map((c) => ({ result: run(c) }))), { status: 200 });
  });
  return { data, fetchMock };
}

const ENV_KEYS = ['KV_REST_API_URL', 'KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'SHARE_SECRET', 'SHARE_STORE_DIR', 'VERCEL'];
let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  vi.resetModules();
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  vi.unstubAllGlobals();
});

function useRedis() {
  process.env.KV_REST_API_URL = 'https://redis.example/';
  process.env.KV_REST_API_TOKEN = 'test-token';
  const fake = fakeUpstash();
  vi.stubGlobal('fetch', fake.fetchMock);
  return fake;
}

describe('share store', () => {
  it('stores shares in Redis with an expiry and reads them back', async () => {
    const fake = useRedis();
    const { saveShare, loadShare, shareBackend } = await import('../lib/storage/shareStore');
    expect(shareBackend()).toBe('redis');
    await saveShare('a'.repeat(24), { score: 77 });
    expect(await loadShare('a'.repeat(24))).toEqual({ score: 77 });
    expect(await loadShare('b'.repeat(24))).toBeNull();
    const entry = fake.data.get('share:' + 'a'.repeat(24))!;
    expect(entry.expiresAt - Date.now()).toBeGreaterThan(29 * 24 * 3600 * 1000);
  });

  it('never overwrites an existing share', async () => {
    useRedis();
    const { saveShare, loadShare } = await import('../lib/storage/shareStore');
    await saveShare('c'.repeat(24), { score: 1 });
    await expect(saveShare('c'.repeat(24), { score: 2 })).rejects.toThrow();
    expect(await loadShare('c'.repeat(24))).toEqual({ score: 1 });
  });

  it('falls back to files, and flags /tmp on Vercel as ephemeral', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'shares-'));
    try {
      process.env.SHARE_STORE_DIR = dir;
      const { saveShare, loadShare, shareBackend } = await import('../lib/storage/shareStore');
      expect(shareBackend()).toBe('file');
      await saveShare('d'.repeat(24), { score: 5 });
      expect(await loadShare('d'.repeat(24))).toEqual({ score: 5 });
      delete process.env.SHARE_STORE_DIR;
      process.env.VERCEL = '1';
      expect(shareBackend()).toBe('file-ephemeral');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('shared rate limit', () => {
  it('counts in Redis across calls and resets per key', async () => {
    useRedis();
    const { hitSharedRateLimit } = await import('../lib/security/rateLimit');
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await hitSharedRateLimit('audit:1.2.3.4', 3, 60_000));
    expect(results).toEqual([true, true, true, false]);
    expect(await hitSharedRateLimit('audit:5.6.7.8', 3, 60_000)).toBe(true);
  });

  it('gives a counter without expiry one, so a client is never blocked forever', async () => {
    const fake = useRedis();
    fake.data.set('rl:audit:1.2.3.4', { value: '99', expiresAt: Infinity });
    const { hitSharedRateLimit } = await import('../lib/security/rateLimit');
    expect(await hitSharedRateLimit('audit:1.2.3.4', 3, 60_000)).toBe(false);
    expect(fake.data.get('rl:audit:1.2.3.4')!.expiresAt).toBeLessThanOrEqual(Date.now() + 60_000);
    fake.data.get('rl:audit:1.2.3.4')!.expiresAt = Date.now() - 1; // window passes
    expect(await hitSharedRateLimit('audit:1.2.3.4', 3, 60_000)).toBe(true);
  });

  it('falls back to in-memory limits when Redis fails', async () => {
    process.env.KV_REST_API_URL = 'https://redis.example';
    process.env.KV_REST_API_TOKEN = 'test-token';
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 502 })));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { hitSharedRateLimit } = await import('../lib/security/rateLimit');
    expect(await hitSharedRateLimit('crawl:9.9.9.9', 1, 60_000)).toBe(true);
    expect(await hitSharedRateLimit('crawl:9.9.9.9', 1, 60_000)).toBe(false);
  });
});

describe('signing key', () => {
  it('uses SHARE_SECRET when set', async () => {
    process.env.SHARE_SECRET = 'x'.repeat(32);
    useRedis();
    const { signingKeySource } = await import('../lib/security/signature');
    expect(signingKeySource()).toBe('configured');
  });

  it('derives a key from the Redis token that every instance shares', async () => {
    useRedis();
    const a = await import('../lib/security/signature');
    const signed = a.signResult({ score: 50 });
    expect(a.signingKeySource()).toBe('derived');
    vi.resetModules(); // a "different instance"
    const b = await import('../lib/security/signature');
    expect(b.verifyResult({ ...signed })).toBe(true);
    expect(b.verifyResult({ ...signed, score: 51 })).toBe(false);
  });

  it('without secret or Redis, keys differ between instances', async () => {
    const a = await import('../lib/security/signature');
    const signed = a.signResult({ score: 50 });
    expect(a.signingKeySource()).toBe('ephemeral');
    vi.resetModules();
    const b = await import('../lib/security/signature');
    expect(b.verifyResult({ ...signed })).toBe(false);
  });
});
