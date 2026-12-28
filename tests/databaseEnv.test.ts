// Which variable the app and the migrations take the database URL from.
import { describe, it, expect } from 'vitest';
import { databaseEnv } from '../db/databaseEnv.mjs';
import { accountsStatus } from '../lib/auth/config';
import { databaseUrl } from '../lib/db/client';

const A = 'postgres://a', B = 'postgres://b', C = 'postgres://c';

describe('database variables', () => {
  it('prefers DATABASE_URL, then POSTGRES_URL', () => {
    expect(databaseEnv({ DATABASE_URL: A, DATABASE_URL_UNPOOLED: B, POSTGRES_URL: C })).toMatchObject({ url: A, name: 'DATABASE_URL', unpooledUrl: B, unpooledName: 'DATABASE_URL_UNPOOLED' });
    expect(databaseEnv({ POSTGRES_URL: C, POSTGRES_URL_NON_POOLING: B, DBPRO_DATABASE_URL: A })).toMatchObject({ url: C, name: 'POSTGRES_URL', unpooledUrl: B });
    expect(databaseEnv({ DATABASE_URL: A })).toMatchObject({ unpooledUrl: A, unpooledName: 'DATABASE_URL' });
  });

  it('uses a Vercel storage prefix such as DBPRO_ when it is the only one', () => {
    const env = { DBPRO_DATABASE_URL: A, DBPRO_DATABASE_URL_UNPOOLED: B, DBPRO_POSTGRES_URL: A, DBPRO_PGHOST: 'h', GOOGLE_CLIENT_ID: 'x' };
    expect(databaseEnv(env)).toEqual({ url: A, name: 'DBPRO_DATABASE_URL', unpooledUrl: B, unpooledName: 'DBPRO_DATABASE_URL_UNPOOLED', ambiguous: [] });
    expect(databaseUrl(env as unknown as NodeJS.ProcessEnv)).toBe(A);
    expect(databaseEnv({ STORE_POSTGRES_URL: C, STORE_POSTGRES_URL_NON_POOLING: B })).toMatchObject({ url: C, unpooledUrl: B });
  });

  it('does not guess between two prefixes and names them without values', () => {
    const env = { DBPRO_DATABASE_URL: A, OTHER_DATABASE_URL: B, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's', SESSION_SECRET: 's'.repeat(40), APP_URL: 'https://x' };
    expect(databaseEnv(env)).toMatchObject({ url: null, ambiguous: ['DBPRO_DATABASE_URL', 'OTHER_DATABASE_URL'] });
    const missing = accountsStatus(env).missing.join(' ');
    expect(missing).toMatch(/DBPRO_DATABASE_URL, OTHER_DATABASE_URL/);
    expect(missing).not.toContain('postgres://');
  });

  it('never uses the test database and keeps a direct-only URL for migrations', () => {
    expect(databaseEnv({ TEST_DATABASE_URL: A })).toMatchObject({ url: null, unpooledUrl: null, ambiguous: [] });
    expect(databaseEnv({ TEST_DATABASE_URL: A, DBPRO_DATABASE_URL: B })).toMatchObject({ url: B, name: 'DBPRO_DATABASE_URL', ambiguous: [] });
    expect(databaseEnv({ DATABASE_URL_UNPOOLED: C })).toEqual({ url: null, name: null, unpooledUrl: C, unpooledName: 'DATABASE_URL_UNPOOLED', ambiguous: [] });
    expect(databaseUrl({ DATABASE_URL_UNPOOLED: C } as unknown as NodeJS.ProcessEnv)).toBeNull(); // the app needs the pooled URL
  });

  it('ignores empty and public variables', () => {
    expect(databaseEnv({ DATABASE_URL: ' ', NEXT_PUBLIC_DATABASE_URL: A })).toMatchObject({ url: null, ambiguous: [] });
    expect(accountsStatus({ DBPRO_DATABASE_URL: A, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 's', SESSION_SECRET: 's'.repeat(40), APP_URL: 'https://x' })).toEqual({ enabled: true, missing: [] });
  });
});
