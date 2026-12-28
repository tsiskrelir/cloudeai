// Integration tests against a real PostgreSQL. Run with TEST_DATABASE_URL set
// (CI starts a postgres service). Each run uses its own schema and drops it.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import postgres from 'postgres';
import { migrate, status } from '../db/migrate.mjs';
import type { Sql } from '../lib/db/client';
import { createWorkspace, listWorkspaces, createProject, listProjects, getProject, updateProject, deleteProject, addMember, InputError } from '../lib/db/projects';
import { saveCrawl, listCrawls, getHistoricCrawl, renameCrawl, deleteCrawl, setIssueDecision, acceptedIssues, configurationHash } from '../lib/db/crawls';
import { AccessError } from '../lib/db/authz';
import { compareHealth, type HistoricCrawl } from '../lib/crawl/history';
import { compareIssues } from '../lib/crawl/issueStates';
import { createSession, sessionUser, revokeSession, upsertGoogleUser } from '../lib/auth/session';

const url = process.env.TEST_DATABASE_URL;
if (!url) console.warn('[db.test] TEST_DATABASE_URL is not set: database integration tests are skipped.');
const schema = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
let admin: ReturnType<typeof postgres>;
let sql: Sql;

async function user(email: string): Promise<string> {
  const [u] = await sql`INSERT INTO users (email, name) VALUES (${email}, ${email}) RETURNING id`;
  return u.id as string;
}

const H = 'https://site.example';
function crawl(id: string, date: string, issues: HistoricCrawl['issues'], over: Partial<HistoricCrawl> = {}): HistoricCrawl {
  return {
    version: 1, appVersion: '2.0.0', id, date, scope: 'scope-1', host: 'site.example', state: 'complete',
    urls: [
      { url: `${H}/`, status: 200, observed: true, indexable: true, canonical: `${H}/`, title: 'Home', description: 'D', h1: 'Home', hash: 'a', inlinks: 3, hreflang: '[["de","https://site.example/de","html"]]', soft404: null },
      { url: `${H}/a`, status: 200, observed: true, indexable: true, canonical: null, title: null, description: null, h1: '', hash: 'b', inlinks: 1, hreflang: null, soft404: null },
      { url: `${H}/b`, status: 0, observed: false, indexable: null, canonical: null, title: null, description: null, h1: '', hash: null, inlinks: 0, hreflang: null, soft404: null, why: 'blocked' },
    ],
    findings: Object.fromEntries(Object.entries(issues ?? {}).map(([k, v]) => [k, v.urls.length])),
    score: { overall: 80, scoringVersion: 'site-health-1.0', weightsVersion: 'w', provisional: false, coverage: 0.7, categories: { onpage: 80 } },
    issues, checks: { titles: 'failed', 'http-status': 'passed' }, ...over,
  };
}

describe.skipIf(!url)('database', () => {
  beforeAll(async () => {
    admin = postgres(url!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    sql = postgres(url!, { max: 3, prepare: false, onnotice: () => {}, connection: { search_path: schema } }) as unknown as Sql;
    expect(await migrate(sql)).toEqual(['0001_platform', '0002_background_crawls', '0003_integrations', '0004_offpage', '0005_content_logs_ai']);
  });
  afterAll(async () => {
    await sql?.end();
    await admin?.unsafe(`DROP SCHEMA ${schema} CASCADE`);
    await admin?.end();
  });

  it('applies migrations once and refuses changed files', async () => {
    expect(await migrate(sql)).toEqual([]);
    expect(await status(sql)).toEqual([{ name: '0001_platform', applied: true }, { name: '0002_background_crawls', applied: true }, { name: '0003_integrations', applied: true }, { name: '0004_offpage', applied: true }, { name: '0005_content_logs_ai', applied: true }]);
    await sql`UPDATE schema_migrations SET checksum = 'x'`;
    await expect(migrate(sql)).rejects.toThrow(/changed after it was applied/);
    const { loadMigrations } = await import('../db/migrate.mjs' as string);
    const [m] = await loadMigrations();
    await sql`UPDATE schema_migrations SET checksum = ${m.checksum}`;
  });

  it('isolates tenants: other users cannot see, change or probe projects', async () => {
    const alice = await user('alice@example.com'), bob = await user('bob@example.com');
    const ws = await createWorkspace(sql, alice, 'Agency');
    const p = await createProject(sql, alice, ws.id, { startUrl: 'https://Site.example/start#x', profile: 'legal' });
    expect(p).toMatchObject({ domain: 'site.example', startUrl: 'https://site.example/start', profile: 'legal', name: 'site.example' });
    expect(await listProjects(sql, bob)).toEqual([]);
    await expect(getProject(sql, bob, p.id)).rejects.toBeInstanceOf(AccessError);
    await expect(updateProject(sql, bob, p.id, { name: 'x' })).rejects.toBeInstanceOf(AccessError);
    await expect(deleteProject(sql, bob, p.id)).rejects.toBeInstanceOf(AccessError);
    await expect(createProject(sql, bob, ws.id, { startUrl: 'https://x.example' })).rejects.toBeInstanceOf(AccessError);
    // Missing ids answer the same as forbidden ones.
    await expect(getProject(sql, bob, '00000000-0000-4000-8000-000000000000')).rejects.toBeInstanceOf(AccessError);
  });

  it('enforces roles: viewers read, editors change, admins delete', async () => {
    const owner = await user('owner@example.com'), viewer = await user('viewer@example.com'), editor = await user('editor@example.com');
    const ws = await createWorkspace(sql, owner, 'Team');
    await addMember(sql, owner, ws.id, 'VIEWER@example.com', 'viewer');
    await addMember(sql, owner, ws.id, 'editor@example.com', 'editor');
    await expect(addMember(sql, viewer, ws.id, 'editor@example.com', 'admin')).rejects.toBeInstanceOf(AccessError);
    const p = await createProject(sql, editor, ws.id, { name: 'Shop', startUrl: 'https://shop.example/' });
    expect((await getProject(sql, viewer, p.id)).role).toBe('viewer');
    await expect(updateProject(sql, viewer, p.id, { name: 'x' })).rejects.toBeInstanceOf(AccessError);
    await updateProject(sql, editor, p.id, { priorityPages: ['https://shop.example/a'], brandedTerms: ['shop'], crawlSettings: { maxUrls: 10, fetch: { userAgent: 'x', auth: { user: 'u', password: 'secret' } } } });
    const got = await getProject(sql, viewer, p.id);
    expect(got.settings).toMatchObject({ priorityPages: ['https://shop.example/a'], brandedTerms: ['shop'], crawlSettings: { maxUrls: 10, fetch: { userAgent: 'x' } } });
    expect(JSON.stringify(got.settings)).not.toContain('secret');
    await expect(deleteProject(sql, editor, p.id)).rejects.toBeInstanceOf(AccessError);
    await expect(updateProject(sql, editor, p.id, { profile: 'nope' })).rejects.toBeInstanceOf(InputError);
    expect((await listWorkspaces(sql, editor)).map((w) => w.role)).toEqual(['editor']);
    await deleteProject(sql, owner, p.id);
    expect(await listProjects(sql, owner)).toEqual([]);
  });

  it('keeps redirect hops and the final URL of a saved crawl (redirect diagrams)', async () => {
    const u = await user('redirects@example.com');
    const ws = await createWorkspace(sql, u, 'Redirects');
    const p = await createProject(sql, u, ws.id, { startUrl: H });
    const hop = { url: `${H}/old`, status: 301, observed: true, indexable: false, canonical: null, title: null, description: null, h1: '', hash: null, inlinks: 2, hreflang: null, soft404: null,
      redirects: [{ url: `${H}/old`, status: 301 }, { url: `${H}/mid`, status: 302 }], finalUrl: `${H}/a` };
    const loop = { ...hop, url: `${H}/loop`, redirects: [{ url: `${H}/loop`, status: 301 }, { url: `${H}/loop2`, status: 301 }], finalUrl: `${H}/loop`, loop: true };
    const c = crawl('r1', '2026-03-01T00:00:00.000Z', {});
    c.urls.push(hop, loop);
    const id = await saveCrawl(sql, u, p.id, { score: null, crawlerVersion: '2.2.0', configurationHash: configurationHash('scope-1'), historic: c, idempotencyKey: 'redirects-1' });
    const back = await getHistoricCrawl(sql, u, id);
    expect(back.urls.find((x) => x.url === `${H}/old`)).toMatchObject({ redirects: hop.redirects, finalUrl: `${H}/a` });
    expect(back.urls.find((x) => x.url === `${H}/loop`)).toMatchObject({ loop: true });
    expect(back.urls.find((x) => x.url === `${H}/a`)?.redirects).toBeUndefined();
    const [row] = await sql`SELECT final_url, redirect_hops FROM crawl_urls WHERE crawl_id = ${id} AND url = ${`${H}/old`}`;
    expect(row).toMatchObject({ final_url: `${H}/a`, redirect_hops: 2 });
  });

  it('saves crawls idempotently, reloads them and compares issue states', async () => {
    const u = await user('crawler@example.com');
    const ws = await createWorkspace(sql, u, 'Mine');
    const p = await createProject(sql, u, ws.id, { startUrl: H });
    const t = (urls: string[]) => ({ severity: 'medium' as const, check: 'titles', title: 'Missing titles', urls });
    const first = crawl('c1', '2026-01-01T00:00:00.000Z', { 'missing-title': t([`${H}/a`, `${H}/b`]) });
    const base = { score: null, crawlerVersion: '2.0.0', configurationHash: configurationHash('scope-1') };
    const id1 = await saveCrawl(sql, u, p.id, { ...base, historic: first, idempotencyKey: 'run-1' });
    expect(await saveCrawl(sql, u, p.id, { ...base, historic: first, idempotencyKey: 'run-1' })).toBe(id1);
    const id2 = await saveCrawl(sql, u, p.id, { ...base, historic: crawl('c2', '2026-02-01T00:00:00.000Z', {}), idempotencyKey: 'run-2' });
    const list = await listCrawls(sql, u, p.id);
    expect(list.map((c) => c.id)).toEqual([id2, id1]);
    expect(list[1].urls).toBe(3);

    const a = await getHistoricCrawl(sql, u, id1), b = await getHistoricCrawl(sql, u, id2);
    expect(a.urls.find((x) => x.url === `${H}/b`)).toMatchObject({ observed: false, why: 'blocked' });
    expect(a.urls[0].hreflang).toBe('[["de","https://site.example/de","html"]]');
    expect(a.issues!['missing-title'].urls).toEqual([`${H}/a`, `${H}/b`]);
    // /a was observed again: fixed; /b was blocked: not re-checked, so the issue is not resolved.
    const [change] = compareHealth(a, b).issues!;
    expect(change).toMatchObject({ state: 'unverified', fixedUrls: [`${H}/a`] });
    expect(change.unverifiedUrls).toEqual([{ url: `${H}/b`, reason: 'blocked' }]);

    await setIssueDecision(sql, u, p.id, 'missing-title', true, 'Login pages');
    const accepted = await acceptedIssues(sql, u, p.id);
    expect(compareIssues({ ...a, complete: true, issues: a.issues!, checks: a.checks!, urls: a.urls }, { ...b, complete: true, issues: b.issues!, checks: b.checks!, urls: b.urls }, { accepted: new Set(accepted.keys()) })[0].state).toBe('accepted_exception');

    const stranger = await user('stranger@example.com');
    await expect(getHistoricCrawl(sql, stranger, id1)).rejects.toBeInstanceOf(AccessError);
    await expect(deleteCrawl(sql, stranger, id1)).rejects.toBeInstanceOf(AccessError);
    await renameCrawl(sql, u, id1, '  Before relaunch ');
    expect((await listCrawls(sql, u, p.id))[1].label).toBe('Before relaunch');
    await deleteCrawl(sql, u, id1);
    expect((await sql`SELECT count(*)::int AS n FROM finding_occurrences`)[0].n).toBe(0);
  });

  it('signs up Google users with a personal workspace and runs sessions by token hash', async () => {
    const { userId, created } = await upsertGoogleUser(sql, { sub: 'g-1', email: 'New@Example.com', name: 'New' });
    expect(created).toBe(true);
    expect((await upsertGoogleUser(sql, { sub: 'g-1', email: 'new@example.com', name: 'New N' })).userId).toBe(userId);
    await expect(upsertGoogleUser(sql, { sub: 'g-2', email: 'NEW@example.com', name: 'X' })).rejects.toThrow(/another Google account/);
    expect((await listWorkspaces(sql, userId)).map((w) => [w.name, w.role])).toEqual([["New's workspace", 'owner']]);
    const s = await createSession(sql, userId);
    expect((await sql`SELECT count(*)::int AS n FROM sessions WHERE token_hash::text LIKE ${'%' + s.token + '%'}`)[0].n).toBe(0);
    expect((await sessionUser(sql, s.token))?.id).toBe(userId);
    expect(await sessionUser(sql, s.token + 'x')).toBeNull();
    await revokeSession(sql, s.token);
    expect(await sessionUser(sql, s.token)).toBeNull();
  });
});
