// lib/db/client.ts
// PostgreSQL connection (postgres.js). Optional: without DATABASE_URL the app
// runs in anonymous mode and every account feature reports "not configured".
// Works with Neon and Supabase pooled URLs (prepared statements are off, as
// transaction-mode poolers require).
import postgres from 'postgres';
import { databaseEnv } from '../../db/databaseEnv.mjs';

export type Sql = postgres.Sql<Record<string, unknown>>;

const g = globalThis as unknown as { __seoSql?: Sql };

export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  return databaseEnv(env).url || null;
}

export function dbEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!databaseUrl(env);
}

/** The shared connection pool, or null in anonymous mode. */
export function getSql(): Sql | null {
  const url = databaseUrl();
  if (!url) return null;
  if (!g.__seoSql) {
    g.__seoSql = postgres(url, {
      max: Number(process.env.DATABASE_POOL_MAX) || 5,
      idle_timeout: 20,
      connect_timeout: 10,
      prepare: false,
      onnotice: () => {},
      transform: { undefined: null },
    }) as Sql;
  }
  return g.__seoSql;
}

/** Test hook: use a given pool. */
export function setSqlForTests(sql: Sql | null) { g.__seoSql = sql ?? undefined; }
