import { describe, it, expect, vi, beforeEach } from 'vitest';

// The HTTP layer is replaced: each test says how the server answers.
const answers = new Map<string, { status: number; body?: string; headers?: Record<string, string> }>();
vi.mock('../lib/fetch/request', () => ({
  requestUrl: vi.fn(async ({ url }: { url: string }) => {
    const a = answers.get(new URL(url).pathname) ?? { status: 404 };
    return { status: a.status, body: a.body ?? '', headers: a.headers ?? {}, finalUrl: url };
  }),
}));

const { fetchRobotsTxt, checkLlmsTxt } = await import('../lib/fetch/fetchHtml');

describe('robots.txt answers', () => {
  beforeEach(() => answers.clear());

  it.each([
    [{ status: 200, body: 'User-agent: *\nDisallow:' }, 'found'],
    [{ status: 200, body: 'User-agent: *', headers: { 'content-type': 'text/html' } }, 'found'],
    [{ status: 200, body: '<!DOCTYPE html><html>Not found</html>' }, 'invalid'],
    [{ status: 404 }, 'missing'],
    [{ status: 410 }, 'missing'],
    [{ status: 503 }, 'server-error'],
    [{ status: 503, headers: { 'cf-mitigated': 'challenge' } }, 'unverified'],
    [{ status: 403 }, 'unverified'],
  ])('%o is %s', async (answer, state) => {
    answers.set('/robots.txt', answer);
    expect((await fetchRobotsTxt('https://a.example')).state).toBe(state);
  });

  it('cuts a file over 500 KiB, as Google does', async () => {
    answers.set('/robots.txt', { status: 200, body: 'User-agent: *\n' + '#'.repeat(600 * 1024) });
    const r = await fetchRobotsTxt('https://a.example');
    expect(r.truncated).toBe(true);
    expect(r.content!.length).toBeLessThanOrEqual(500 * 1024);
  });
});

describe('llms.txt answers', () => {
  beforeEach(() => answers.clear());

  it('treats an HTML page as missing, and notices llms-full.txt', async () => {
    answers.set('/llms.txt', { status: 200, body: '<!doctype html><html></html>' });
    answers.set('/llms-full.txt', { status: 200, headers: { 'content-type': 'text/plain' } });
    const r = await checkLlmsTxt('https://a.example/page');
    expect(r).toMatchObject({ found: false, softMissing: true, fullTxt: true });
  });

  it('keeps the text of a real file', async () => {
    answers.set('/llms.txt', { status: 200, body: '# Site\n> Summary', headers: { 'content-type': 'text/markdown' } });
    const r = await checkLlmsTxt('https://a.example');
    expect(r).toMatchObject({ found: true, state: 'found', content: '# Site\n> Summary', fullTxt: false });
  });
});
