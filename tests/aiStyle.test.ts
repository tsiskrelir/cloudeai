import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { analyzeAiStyle, splitSentences } from '../lib/checks/aiStyle';
import { runAudit } from '../lib/audit/runAudit';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures/ai-style', `${name}.txt`), 'utf8');
const blocks = (text: string) => text.split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean).map((t) => ({ text: t }));
const analyze = (text: string, lang: string) => analyzeAiStyle(blocks(text), text, lang);
const page = (text: string, lang: string) => `<!doctype html><html lang="${lang}"><head><title>Sample page</title></head><body><main>${blocks(text).map((b) => `<p>${b.text}</p>`).join('')}</main></body></html>`;

describe('AI-style signals', () => {
  it('rates model-style text high in several languages', () => {
    for (const [name, lang] of [['model-en-travel', 'en'], ['model-de-legal', 'de'], ['model-ru-travel', 'ru'], ['model-es-travel', 'es']]) {
      const r = analyze(fixture(name), lang);
      expect(r.level, name).toBe('strong');
      expect(r.score!, name).toBeGreaterThanOrEqual(60);
    }
  });

  it('still flags model text that avoids stock phrases, by rhythm and constructions', () => {
    const r = analyze(fixture('model-en-blog'), 'en');
    expect(r.phrases).toEqual([]);
    expect(r.score!).toBeGreaterThanOrEqual(35);
    expect(r.signals.find((s) => s.id === 'sentence-uniformity')!.strength).toBeGreaterThan(70);
    expect(r.signals.find((s) => s.id === 'constructions')!.strength).toBeGreaterThan(50);
  });

  it('rates human prose low', () => {
    const r = analyze(fixture('human-en-austen'), 'en');
    expect(r.level).toBe('low');
    expect(r.score!).toBeLessThan(20);
  });

  it('gives no figure for short text or unsupported languages, and says why', () => {
    expect(analyze('A short paragraph with only a few words in it.', 'en')).toMatchObject({ score: null, reason: expect.stringContaining('Too little') });
    expect(analyze(fixture('model-en-travel'), 'fr')).toMatchObject({ score: null, reason: expect.stringContaining('fr') });
    expect(analyze(fixture('model-en-travel'), '').reason).toContain('could not be determined');
  });

  it('matches inflected forms and keeps phrase boundaries', () => {
    const ru = analyze(`${'Это обычный текст о городе и его жителях без особых украшений. '.repeat(30)} Незабываемые впечатления ждут вас.`, 'ru');
    expect(ru.phrases.join(' ')).toContain('незабываем');
    // "fostered" is not the stock word "foster", and "implement" is plain English.
    const en = analyze(`${'The committee fostered a plan to implement the new rules in March, and staff reviewed each case by hand. '.repeat(12)}`, 'en');
    expect(en.phrases).toEqual([]);
  });

  it('counts the em dash only in English, where it is a model habit', () => {
    const sentence = 'Город — это место, где люди живут и работают каждый день вместе. ';
    const ru = analyze(sentence.repeat(25), 'ru');
    expect(ru.signals.find((s) => s.id === 'constructions')!.strength).toBe(0);
  });

  it('splits sentences after terminal punctuation, not after abbreviations, and drops fragments under three words', () => {
    expect(splitSentences('Dr. Smith arrived at 3 p.m. today. He left. It rained all day long! Was it fun? Yes, it was.')).toEqual(['Dr. Smith arrived at 3 p.m. today.', 'It rained all day long!', 'Was it fun?', 'Yes, it was.']);
  });

  it('is part of the audit result, with the legacy fields kept in step', async () => {
    const r = await runAudit(page(fixture('model-en-travel'), 'en'), 'https://example.org/');
    expect(r.content.aiStyle?.level).toBe('strong');
    expect(r.content.aiScore).toBe(r.content.aiStyle?.score);
    expect(r.content.aiPhrases).toEqual(r.content.aiStyle?.phrases);
  });

  it('reads running text from pages without <p>, split on double <br>', async () => {
    const text = fixture('human-en-austen').split(/\n\s*\n/).join('<br><br>');
    const r = await runAudit(`<!doctype html><html lang="en"><head><title>Essay</title></head><body><table><tr><td><font>${text}</font></td></tr></table></body></html>`, 'https://example.org/');
    expect(r.content.aiStyle?.wordsAnalyzed).toBeGreaterThan(600);
    expect(r.content.aiStyle?.level).toBe('low');
  });
});
