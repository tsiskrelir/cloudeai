// The CI dependency audit with its allow-list (scripts/audit.mjs).
import { describe, it, expect } from 'vitest';
import { evaluate } from '../scripts/audit.mjs';

const report = {
  vulnerabilities: {
    jsdom: { via: ['parse5'] },
    parse5: { via: [{ source: 1, name: 'parse5', severity: 'high', title: 'DoS', url: 'https://github.com/advisories/GHSA-wp8c-jm64-5g84', range: '>=7.0.0 <8.1.1' }] },
    other: { via: [{ source: 2, name: 'other', severity: 'moderate', title: 'minor', url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc', range: '*' }] },
  },
};
const entry = { id: 'GHSA-wp8c-jm64-5g84', reason: 'mitigated', expires: '2027-03-31' };
const today = new Date('2026-12-22T00:00:00Z');

describe('dependency audit allow-list', () => {
  it('blocks a high advisory that is not allow-listed, and ignores lower levels', () => {
    const r = evaluate(report, [], 'high', today);
    expect(r.blocking.map((a: { id: string }) => a.id)).toEqual(['GHSA-WP8C-JM64-5G84']);
  });

  it('passes an allow-listed advisory until the entry expires', () => {
    expect(evaluate(report, [entry], 'high', today)).toMatchObject({ blocking: [], problems: [] });
    const expired = evaluate(report, [entry], 'high', new Date('2027-04-01T00:00:00Z'));
    expect(expired.problems[0]).toMatch(/expired on 2027-03-31/);
  });

  it('requires a reason and an expiry date, and reports unused entries', () => {
    expect(evaluate(report, [{ id: entry.id }], 'high', today).problems[0]).toMatch(/needs "reason" and "expires"/);
    expect(evaluate({ vulnerabilities: {} }, [entry], 'high', today).unused).toEqual(['GHSA-WP8C-JM64-5G84']);
  });
});
