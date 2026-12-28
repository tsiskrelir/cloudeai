// db/migrate.mjs — applies db/migrations/*.sql in order, once each, under an
// advisory lock (safe when several deploys start at the same time). Each file
// runs in one transaction; its SHA-256 is recorded and a changed file that was
// already applied is refused.
//   DATABASE_URL=postgres://… node db/migrate.mjs           apply
//   DATABASE_URL=postgres://… node db/migrate.mjs --status  list
import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const LOCK = 0x5e0_0001;
export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

export async function loadMigrations(dir = MIGRATIONS_DIR) {
  const files = (await readdir(dir)).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort();
  return Promise.all(files.map(async (f) => {
    const sql = await readFile(path.join(dir, f), 'utf8');
    return { version: f.slice(0, 4), name: f.replace(/\.sql$/, ''), sql, checksum: createHash('sha256').update(sql).digest('hex') };
  }));
}

/** `sql` is a postgres.js instance. Returns the names applied. */
export async function migrate(sql, { dir = MIGRATIONS_DIR, log = () => {} } = {}) {
  const migrations = await loadMigrations(dir);
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(${LOCK})`;
    await tx`CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, name text NOT NULL, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`;
    const done = new Map((await tx`SELECT version, checksum FROM schema_migrations`).map((r) => [r.version, r.checksum]));
    const applied = [];
    for (const m of migrations) {
      if (done.has(m.version)) {
        if (done.get(m.version) !== m.checksum) throw new Error(`Migration ${m.name} was changed after it was applied; add a new migration instead.`);
        continue;
      }
      log(`applying ${m.name}`);
      await tx.unsafe(m.sql);
      await tx`INSERT INTO schema_migrations (version, name, checksum) VALUES (${m.version}, ${m.name}, ${m.checksum})`;
      applied.push(m.name);
    }
    return applied;
  });
}

export async function status(sql, { dir = MIGRATIONS_DIR } = {}) {
  const migrations = await loadMigrations(dir);
  const exists = (await sql`SELECT to_regclass('schema_migrations') AS t`)[0].t;
  const done = exists ? new Set((await sql`SELECT version FROM schema_migrations`).map((r) => r.version)) : new Set();
  return migrations.map((m) => ({ name: m.name, applied: done.has(m.version) }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { databaseEnv } = await import('./databaseEnv.mjs');
  const db = databaseEnv();
  const url = db.unpooledUrl;
  if (!url) { console.error(db.ambiguous.length ? `Several database variables found (${db.ambiguous.join(', ')}): set DATABASE_URL.` : 'Set DATABASE_URL (or DATABASE_URL_UNPOOLED) first.'); process.exit(1); }
  console.log(`Using ${db.unpooledName}.`);
  const { default: postgres } = await import('postgres');
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    if (process.argv.includes('--status')) for (const m of await status(sql)) console.log(`${m.applied ? 'applied' : 'pending'}  ${m.name}`);
    else { const a = await migrate(sql, { log: (s) => console.log(s) }); console.log(a.length ? `Applied ${a.length} migration(s).` : 'Database is up to date.'); }
  } catch (e) { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }
  finally { await sql.end(); }
}
