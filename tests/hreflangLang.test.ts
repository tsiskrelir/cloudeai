import { describe, it, expect } from 'vitest';
import { runAudit } from '../lib/audit/runAudit';
import { detectLanguage, languageShares } from '../lib/checks/language';
import { hreflangCodeProblem } from '../lib/checks/isoCodes';
import { computeCategoryScores } from '../lib/audit/categories';

const DE = 'Unsere Kanzlei berät Mandanten seit vielen Jahren im Arbeitsrecht und im Mietrecht. Wir prüfen Verträge, vertreten Sie vor Gericht und erklären Ihnen verständlich, welche Rechte Sie haben. ';
const EN = 'Our team has helped clients for many years with employment law and tenancy law. We review contracts, represent you in court and explain your rights in plain words. ';
const KA = 'საქართველო მდებარეობს კავკასიაში და ცნობილია თავისი მთებით, ღვინით და სტუმართმოყვარეობით. ჩვენ გთავაზობთ ექსკურსიებს მთელი წლის განმავლობაში. ';
const page = (lang: string, hreflang: string, body: string, url = 'https://example.com/de/') =>
  `<!doctype html><html lang="${lang}"><head><title>Kanzlei Seite Titel hier</title>${hreflang}</head><body><main><h1>Titel</h1><p>${body}</p></main></body></html>`;

describe('language shares', () => {
  it('ignores English under 10% of the text', () => {
    const text = DE.repeat(12) + ' Cloud Computing, Legal Tech, Compliance Management, Best Practice. ';
    const shares = languageShares(text);
    expect(shares[0].lang).toBe('de');
    expect(shares.some((s) => s.lang === 'en')).toBe(false);
    expect(detectLanguage(text).lang).toBe('de');
  });
  it('counts English when it is a real part of the page', () => {
    const shares = languageShares(DE.repeat(6) + EN.repeat(4));
    expect(shares.map((s) => s.lang)).toEqual(expect.arrayContaining(['de', 'en']));
    expect(shares.find((s) => s.lang === 'en')!.share).toBeGreaterThanOrEqual(0.2);
  });
  it('reads Georgian text with English terms as Georgian', () => {
    const shares = languageShares(KA.repeat(10) + 'Wine tour, Booking. ');
    expect(shares).toEqual([{ lang: 'ka', share: 1 }]);
  });
});

describe('hreflang codes', () => {
  it('accepts ISO codes and x-default', () => {
    for (const c of ['en', 'en-GB', 'de-AT', 'pt-BR', 'zh-Hant', 'zh-Hant-TW', 'x-default', 'ka']) expect(hreflangCodeProblem(c)).toBeNull();
  });
  it('explains common non-ISO codes', () => {
    expect(hreflangCodeProblem('en-UK')).toMatch(/GB/);
    expect(hreflangCodeProblem('jp')).toMatch(/ja/);
    expect(hreflangCodeProblem('es-419')).toMatch(/M\.49/);
    expect(hreflangCodeProblem('en_US')).toMatch(/underscore/);
    expect(hreflangCodeProblem('en-EU')).toMatch(/not an ISO 3166/);
  });
});

describe('hreflang warnings in the audit', () => {
  const self = (code: string) => `<link rel="alternate" hreflang="${code}" href="https://example.com/de/"><link rel="alternate" hreflang="en" href="https://example.com/en/"><link rel="canonical" href="https://example.com/de/">`;
  it('warns when hreflang is missing', async () => {
    const r = await runAudit(page('de', '', DE.repeat(6)), 'https://example.com/de/');
    const i = r.issues.find((x) => x.id === 'no-hreflang');
    expect(i?.status).toBe('warning');
    expect(computeCategoryScores(r).find((c) => c.id === 'international')!.applicable).toBe(false);
  });
  it('warns on non-ISO codes', async () => {
    const r = await runAudit(page('en', `<link rel="alternate" hreflang="en-UK" href="https://example.com/de/"><link rel="canonical" href="https://example.com/de/">`, EN.repeat(6)), 'https://example.com/de/');
    expect(r.issues.find((x) => x.id === 'hreflang-not-iso')).toMatchObject({ status: 'warning' });
  });
  it('warns when the hreflang language is only a minor part of the text', async () => {
    const r = await runAudit(page('de', self('de'), DE.repeat(3) + EN.repeat(7)), 'https://example.com/de/');
    expect(r.international.contentLanguages).toEqual([{ lang: 'en', share: 0.64 }, { lang: 'de', share: 0.36 }]);
    expect(r.issues.find((x) => x.id === 'hreflang-language-differs')).toMatchObject({ status: 'warning', severity: 'medium' });
  });
  it('does not warn for German text with a few English terms', async () => {
    const r = await runAudit(page('de', self('de'), DE.repeat(10) + ' Legal Tech, Compliance, Best Practice. '), 'https://example.com/de/');
    expect(r.issues.map((x) => x.id)).not.toContain('hreflang-language-differs');
    expect(r.issues.map((x) => x.id)).not.toContain('content-hreflang-mismatch');
  });
});
