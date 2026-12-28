// db/databaseEnv.mjs
//
// Finds the PostgreSQL connection variables. Shared by the app (lib/db/client.ts)
// and the migration script, so both always use the same database.
//
// Order: DATABASE_URL, then POSTGRES_URL, then a prefixed pair as Vercel's
// storage integrations create them when a custom prefix is chosen
// (DBPRO_DATABASE_URL, DBPRO_DATABASE_URL_UNPOOLED, …). A prefix is used only
// when exactly one exists: with several, the app does not guess and /api/health
// names them. Only variable names are ever reported, never values.

const PREFIXED = /^([A-Z][A-Z0-9_]*_)(DATABASE_URL|POSTGRES_URL)$/;

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {{ url: string | null, name: string | null, unpooledUrl: string | null, unpooledName: string | null, ambiguous: string[] }}
 */
export function databaseEnv(env = process.env) {
  const v = (k) => (env[k] || '').trim();
  const pick = (name, unpooled) => {
    const u = unpooled.find((k) => v(k));
    return { url: v(name), name, unpooledUrl: u ? v(u) : v(name), unpooledName: u ?? name, ambiguous: [] };
  };
  if (v('DATABASE_URL')) return pick('DATABASE_URL', ['DATABASE_URL_UNPOOLED']);
  if (v('POSTGRES_URL')) return pick('POSTGRES_URL', ['DATABASE_URL_UNPOOLED', 'POSTGRES_URL_NON_POOLING']);
  const byPrefix = new Map();
  for (const k of Object.keys(env)) {
    const m = PREFIXED.exec(k);
    if (!m || !v(k) || m[1].startsWith('NEXT_PUBLIC_')) continue;
    byPrefix.set(m[1], [...(byPrefix.get(m[1]) ?? []), k]);
  }
  if (byPrefix.size === 1) {
    const [p] = byPrefix.keys();
    const name = v(`${p}DATABASE_URL`) ? `${p}DATABASE_URL` : `${p}POSTGRES_URL`;
    return pick(name, [`${p}DATABASE_URL_UNPOOLED`, `${p}POSTGRES_URL_NON_POOLING`]);
  }
  return { url: null, name: null, unpooledUrl: null, unpooledName: null, ambiguous: [...byPrefix.values()].flat().sort() };
}
