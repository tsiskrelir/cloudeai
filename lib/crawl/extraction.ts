// lib/crawl/extraction.ts
// Custom extraction and search: rules the user defines (CSS selector, XPath,
// regular expression, JavaScript, or plain-text search) run against every
// crawled page, in the browser. Regular expressions are checked for patterns
// that backtrack catastrophically (safeRegex.ts) and run over at most 1 MB.
//
// CSS, XPath and regex rules run on a DOMParser document, which never runs
// the page's scripts or loads its resources. JavaScript rules run in a Web
// Worker (jsWorker.ts): no DOM of this app, no network or storage APIs, a
// Content-Security-Policy that blocks connections, and a time limit per page
// after which the worker is terminated.

export type RuleType = 'css' | 'xpath' | 'regex' | 'js' | 'search';
/** What to take from a matched element. */
export type RuleOutput = 'text' | 'html' | 'inner' | 'attr';

export interface ExtractionRule {
  id: string;
  name: string;
  type: RuleType;
  expr: string;
  output: RuleOutput;
  /** Attribute name for output "attr". */
  attr?: string;
  /** All matches, not just the first. */
  all: boolean;
}

export type ExtractionValues = Record<string, string[]>;

import { regexRisk, countText, MAX_INPUT } from './safeRegex';

const MAX_VALUES = 20;
const MAX_CHARS = 500;
const clip = (s: string) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > MAX_CHARS ? t.slice(0, MAX_CHARS) + '…' : t; };

export const RULE_PRESETS: Omit<ExtractionRule, 'id'>[] = [
  { name: 'Author name', type: 'css', expr: 'meta[name="author"], [rel="author"], [itemprop="author"] [itemprop="name"], .author-name, .byline .author', output: 'text', all: false },
  { name: 'Author bio', type: 'css', expr: '.author-bio, .author-description, .about-author, [itemprop="author"] [itemprop="description"]', output: 'text', all: false },
  { name: 'Published date', type: 'js', expr: "const m = document.querySelector('meta[property=\"article:published_time\"]');\nif (m) return m.content;\nconst t = document.querySelector('time[datetime]');\nreturn t ? t.getAttribute('datetime') : jsonLd('datePublished');", output: 'text', all: false },
  { name: 'Modified date', type: 'js', expr: "const m = document.querySelector('meta[property=\"article:modified_time\"]');\nreturn m ? m.content : jsonLd('dateModified');", output: 'text', all: false },
  { name: 'Call to action', type: 'css', expr: '.elementor-button, a.button, a.btn, .wp-block-button__link, [class*="cta"] a', output: 'text', all: true },
  { name: 'Price', type: 'js', expr: "const p = document.querySelector('[itemprop=\"price\"]');\nif (p) return p.getAttribute('content') || p.textContent;\nreturn jsonLd('offers.price') || jsonLd('offers.lowPrice');", output: 'text', all: false },
  { name: 'Elementor widgets', type: 'css', expr: '[data-widget_type]', output: 'attr', attr: 'data-widget_type', all: true },
  { name: 'Duration', type: 'regex', expr: '(\\d+\\s*(?:days?|nights?|hours?|Tage|Nächte|Stunden|дн(?:я|ей|и)|ноч(?:ь|и|ей)|час(?:а|ов)?|días|noches|horas|dias|noites|დღე|ღამე|საათი))', output: 'text', all: false },
  { name: 'Legal disclaimer', type: 'regex', expr: '((?:disclaimer|haftungsausschluss|отказ от ответственности|aviso legal|isenção de responsabilidade)[^<]{0,200})', output: 'text', all: false },
  { name: 'Schema property', type: 'js', expr: "// Any JSON-LD property by path, e.g. 'aggregateRating.ratingValue'\nreturn jsonLd('aggregateRating.ratingValue');", output: 'text', all: false },
  { name: 'Schema types', type: 'js', expr: "return jsonLdAll().map(n => n['@type']).flat().filter(Boolean);", output: 'text', all: true },
  { name: 'H2 headings', type: 'xpath', expr: '//h2', output: 'text', all: true },
];

// JavaScript rules may use await; compiling one checks its syntax without running it.
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...args: string[]) => unknown;

export function newRuleId() { return Math.random().toString(36).slice(2, 10); }

/** Checks a rule before it runs; returns an error message or null. */
export function validateRule(rule: ExtractionRule, doc?: Document): string | null {
  if (!rule.name.trim()) return 'Give the rule a name.';
  if (!rule.expr.trim()) return 'The rule is empty.';
  if (rule.expr.length > 5000) return 'The rule is too long (5000 characters at most).';
  if (rule.output === 'attr' && rule.type !== 'regex' && rule.type !== 'js' && !rule.attr?.trim()) return 'Name the attribute to extract.';
  try {
    if (rule.type === 'regex') { const risk = regexRisk(rule.expr); if (risk) return risk; }
    if (rule.type === 'search' && rule.expr.length > 300) return 'The search text is too long (300 characters at most).';
    if (rule.type === 'css' && doc) doc.querySelector(rule.expr);
    if (rule.type === 'xpath' && doc) doc.evaluate(rule.expr, doc, null, 0, null);
    if (rule.type === 'js') new AsyncFunction('document', 'html', 'url', 'jsonLd', 'jsonLdAll', rule.expr);
  } catch (e) {
    return e instanceof Error ? e.message : 'Invalid rule';
  }
  return null;
}

function fromNode(n: Node, rule: ExtractionRule): string {
  if (n.nodeType !== 1) return n.textContent ?? '';
  const el = n as Element;
  if (rule.output === 'attr') return el.getAttribute(rule.attr || '') ?? '';
  if (rule.output === 'html') return el.outerHTML;
  if (rule.output === 'inner') return el.innerHTML;
  // <meta content> has no text.
  if (el.tagName === 'META') return el.getAttribute('content') ?? '';
  return el.textContent ?? '';
}

/** CSS, XPath and regex rules. Runs on the main thread, without page scripts. */
export function runStaticRules(rules: ExtractionRule[], html: string, doc: Document): ExtractionValues {
  const out: ExtractionValues = {};
  for (const rule of rules) {
    const values: string[] = [];
    try {
      if (rule.type === 'css') {
        const nodes = rule.all ? Array.from(doc.querySelectorAll(rule.expr)) : [doc.querySelector(rule.expr)].filter((n): n is Element => !!n);
        for (const n of nodes.slice(0, MAX_VALUES)) values.push(clip(fromNode(n, rule)));
      } else if (rule.type === 'xpath') {
        const res = doc.evaluate(rule.expr, doc, null, 0 /* ANY_TYPE */, null);
        if (res.resultType === 1) values.push(String(res.numberValue));
        else if (res.resultType === 2) values.push(clip(res.stringValue));
        else if (res.resultType === 3) values.push(String(res.booleanValue));
        else {
          for (let n = res.iterateNext(); n && values.length < (rule.all ? MAX_VALUES : 1); n = res.iterateNext()) values.push(clip(fromNode(n, rule)));
        }
      } else if (rule.type === 'search') {
        // The number of occurrences; "0" marks pages that do not contain it.
        values.push(String(countText(html, rule.expr)));
      } else if (rule.type === 'regex') {
        const risk = regexRisk(rule.expr);
        if (risk) throw new Error(risk);
        const re = new RegExp(rule.expr, 'gi');
        for (const m of html.slice(0, MAX_INPUT).matchAll(re)) {
          values.push(clip(m[1] ?? m[0]));
          if (!rule.all || values.length >= MAX_VALUES) break;
        }
      }
    } catch (e) {
      values.push(`Error: ${e instanceof Error ? e.message : 'rule failed'}`);
    }
    out[rule.id] = values.filter((v) => v !== '');
  }
  return out;
}

/**
 * Runs JavaScript rules in a Web Worker (lib/crawl/jsWorker.ts), one page at a
 * time. User code gets: document (parsed, inert), html, url and two helpers
 * for JSON-LD. The worker has no network or storage access and is terminated
 * when a rule does not answer in time.
 */
export class JsSandbox {
  private worker: Worker | null = null;
  private seq = 0;

  private start(): Worker {
    this.worker ??= new Worker(new URL('./jsWorker.ts', import.meta.url), { type: 'module', name: 'extraction-rules' });
    return this.worker;
  }

  /** Stops the worker, e.g. after a rule ran too long. */
  reset() {
    this.worker?.terminate();
    this.worker = null;
  }

  async run(rules: ExtractionRule[], html: string, url: string, timeoutMs = 4000): Promise<ExtractionValues> {
    if (!rules.length) return {};
    const worker = this.start();
    const id = ++this.seq;
    const fail = (msg: string) => Object.fromEntries(rules.map((r) => [r.id, [`Error: ${msg}`]]));
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); worker.removeEventListener('message', onResult); worker.removeEventListener('error', onError); };
      const timer = setTimeout(() => {
        done();
        // A rule that never returns (an endless loop) takes the worker with it.
        this.reset();
        resolve(fail(`no result within ${timeoutMs / 1000} s`));
      }, timeoutMs);
      const onError = (ev: ErrorEvent) => { done(); this.reset(); resolve(fail(ev.message || 'the rule worker failed')); };
      const onResult = (ev: MessageEvent) => {
        if (ev.data?.id !== id) return;
        done();
        const raw = ev.data.results as Record<string, unknown>;
        const out: ExtractionValues = {};
        for (const r of rules) {
          const list = Array.isArray(raw?.[r.id]) ? (raw[r.id] as unknown[]) : [];
          out[r.id] = list.map((v) => clip(String(v ?? ''))).filter(Boolean).slice(0, r.all ? MAX_VALUES : 1);
        }
        resolve(out);
      };
      worker.addEventListener('message', onResult);
      worker.addEventListener('error', onError);
      worker.postMessage({ id, html, url, rules: rules.map((r) => ({ id: r.id, expr: r.expr })) });
    });
  }
}

/** Runs all rules on one page. */
export async function extractFromPage(rules: ExtractionRule[], html: string, url: string, sandbox: JsSandbox | null): Promise<ExtractionValues> {
  const staticRules = rules.filter((r) => r.type !== 'js');
  const jsRules = rules.filter((r) => r.type === 'js');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out = runStaticRules(staticRules, html, doc);
  if (jsRules.length && sandbox) Object.assign(out, await sandbox.run(jsRules, html, url));
  return out;
}
