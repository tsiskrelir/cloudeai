import { describe, it, expect, beforeEach } from 'vitest';
import { privateCacheKey, privateCacheGet, privateCacheSet, clearConnectionCache, clearPrivateMemoryCache, type PrivateCacheScope } from '../lib/integrations/privateCache';

const base: PrivateCacheScope = { provider: 'gsc', workspace: 'w1', connection: 'c1', property: 'sc-domain:a.example', resource: 'https://a.example/x', params: { start: '2026-01-01', end: '2026-01-28', dims: 'query' } };

describe('private cache keys', () => {
  beforeEach(() => clearPrivateMemoryCache());

  it('differ for every part of the scope', () => {
    const k = privateCacheKey(base);
    for (const over of [{ provider: 'bing' }, { workspace: 'w2' }, { connection: 'c2' }, { property: 'https://a.example/' }, { resource: 'https://a.example/y' }, { params: { ...base.params, end: '2026-01-29' } }]) {
      expect(privateCacheKey({ ...base, ...over })).not.toBe(k);
    }
  });

  it('do not depend on parameter order and do not contain the URL or property', () => {
    const k = privateCacheKey(base);
    expect(privateCacheKey({ ...base, params: { dims: 'query', end: '2026-01-28', start: '2026-01-01' } })).toBe(k);
    expect(k).not.toContain('a.example');
    expect(k).not.toContain('w1');
  });

  it('refuse a scope without workspace or connection', () => {
    expect(() => privateCacheKey({ ...base, workspace: '' })).toThrow(/workspace/);
    expect(() => privateCacheKey({ ...base, connection: '' })).toThrow(/connection/);
  });

  it('never serve one tenant the data of another, and clear a connection on disconnect', async () => {
    await privateCacheSet(base, { clicks: 5 }, 60);
    expect(await privateCacheGet(base)).toEqual({ clicks: 5 });
    expect(await privateCacheGet({ ...base, workspace: 'w2' })).toBeNull();
    expect(await privateCacheGet({ ...base, connection: 'c2' })).toBeNull();
    await privateCacheSet({ ...base, connection: 'c2' }, { clicks: 9 }, 60);
    expect(await clearConnectionCache('gsc', 'w1', 'c1')).toBe(1);
    expect(await privateCacheGet(base)).toBeNull();
    expect(await privateCacheGet({ ...base, connection: 'c2' })).toEqual({ clicks: 9 });
  });
});
