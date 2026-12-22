// lib/checks/css.ts
// CSS validation against the CSS specifications' grammar (css-tree's syntax data,
// the same data MDN and the W3C validator are built on). Reports what browsers drop.
import * as csstree from 'css-tree';

export interface CssProblem {
  source: string;
  line: number | null;
  kind: 'parse' | 'unknown-property' | 'invalid-value';
  property?: string;
  message: string;
  snippet: string;
}

export interface CssFileReport {
  source: string;
  bytes: number;
  rules: number;
  declarations: number;
  errors: number;
  important: number;
  vendorPrefixed: number;
  hacks: number;
  unknownProperties: number;
  invalidValues: number;
  parseErrors: number;
}

export interface CssValidation {
  files: CssFileReport[];
  problems: CssProblem[];
  /** Totals over every checked file and <style> block. */
  totals: { bytes: number; rules: number; declarations: number; errors: number; important: number; vendorPrefixed: number; hacks: number; unknownProperties: number; invalidValues: number; parseErrors: number };
}

const DESCRIPTOR_AT_RULES = new Set(['font-face', 'counter-style', 'property', 'font-palette-values', 'font-feature-values', 'viewport', '-ms-viewport', 'page', 'color-profile']);
const VENDOR = /^-(webkit|moz|ms|o|khtml|epub|apple)-/i;
const MAX_PROBLEMS = 60;

/** Validate one stylesheet. Problems are appended to `out` up to a cap. */
export function validateCssText(css: string, source: string, out: CssProblem[]): CssFileReport {
  const report: CssFileReport = { source, bytes: Buffer.byteLength(css), rules: 0, declarations: 0, errors: 0, important: 0, vendorPrefixed: 0, hacks: 0, unknownProperties: 0, invalidValues: 0, parseErrors: 0 };
  const push = (p: CssProblem) => { report.errors++; report[p.kind === 'parse' ? 'parseErrors' : p.kind === 'unknown-property' ? 'unknownProperties' : 'invalidValues']++; if (out.length < MAX_PROBLEMS) out.push(p); };
  // Old IE hacks (*zoom, _height, filter: progid:…, \9) are deliberate, widely used and harmless today.
  const HACK = /^\s*[*_][a-z-]+\s*:|progid:|expression\(|\\9\s*$/i;
  /** The at-rule prelude an offset falls in, if any: text from the last block boundary up to the offset. */
  const preludeAt = (offset: number) => {
    if (offset < 0) return '';
    const start = Math.max(css.lastIndexOf('{', offset - 1), css.lastIndexOf('}', offset - 1), css.lastIndexOf(';', offset - 1)) + 1;
    return css.slice(start, offset + 1).trim();
  };
  /** The declaration around a character offset: from the previous ; or { to the next ; or }. */
  const declAt = (offset: number) => {
    const start = Math.max(css.lastIndexOf(';', offset - 1), css.lastIndexOf('{', offset - 1)) + 1;
    const ends = [css.indexOf(';', offset), css.indexOf('}', offset)].filter((i) => i >= 0);
    return css.slice(start, ends.length ? Math.min(...ends) : css.length).trim();
  };

  let ast: csstree.CssNode;
  try {
    ast = csstree.parse(css, {
      positions: true,
      onParseError: (e: { message: string; line?: number; offset?: number }) => {
        const decl = typeof e.offset === 'number' ? declAt(e.offset) : '';
        if (HACK.test(decl)) { report.hacks++; return; }
        // Draft at-rules browsers skip as a whole (build tools normally compile them away), and
        // @supports conditions: a feature query may name anything, browsers treat the unknown as false.
        if (/^@(custom-(media|selector)|supports)\b/i.test(preludeAt(e.offset ?? -1))) return;
        push({ source, line: e.line ?? null, kind: 'parse', message: `Syntax error: ${e.message}`, snippet: decl.slice(0, 140) });
      },
    });
  } catch (e) {
    push({ source, line: null, kind: 'parse', message: `Could not parse: ${e instanceof Error ? e.message : String(e)}`, snippet: '' });
    return report;
  }

  csstree.walk(ast, {
    enter(this: { atrule: csstree.Atrule | null; rule: csstree.Rule | null }, node: csstree.CssNode) {
      if (node.type === 'Rule') report.rules++;
      if (node.type !== 'Declaration') return;
      report.declarations++;
      if (node.important) report.important++;
      const prop = node.property;
      if (prop.startsWith('--')) return; // custom properties take any value
      if (VENDOR.test(prop)) report.vendorPrefixed++;
      const line = node.loc?.start.line ?? null;
      const value = csstree.generate(node.value);
      if (HACK.test(`${prop}:`) || HACK.test(value)) { report.hacks++; return; }
      // Values with var() or env() are resolved at run time: they cannot be checked statically.
      if (/\b(var|env|attr)\(/i.test(value)) return;
      // Inside @font-face, @page, @property, @counter-style … these are descriptors with their own grammar.
      const at = this.atrule?.name?.toLowerCase();
      // Declarations straight in an at-rule block (not inside a nested rule, as in @keyframes) are descriptors; @page takes ordinary properties.
      // Straight inside an at-rule but in no rule: a descriptor (@font-face …) or a feature test (@supports (x: y)), which may name anything.
      if (at && !this.rule && !DESCRIPTOR_AT_RULES.has(at)) return;
      let m = at && !this.rule && at !== 'page'
        ? csstree.lexer.matchAtruleDescriptor(at, prop, node.value)
        : csstree.lexer.matchDeclaration(node);
      // @page takes both page descriptors (size, marks) and ordinary properties.
      if (m.error && at === 'page' && !this.rule) m = csstree.lexer.matchAtruleDescriptor('page', prop, node.value);
      if (!m.error) return;
      const msg = m.error.message.split('\n')[0];
      if (/^Unknown (property|at-rule descriptor)/i.test(msg)) {
        // Unknown vendor-prefixed properties are browser-specific, not errors.
        if (VENDOR.test(prop)) return;
        push({ source, line, kind: 'unknown-property', property: prop, message: `Unknown property "${prop}"`, snippet: `${prop}: ${value}`.slice(0, 140) });
      } else {
        if (VENDOR.test(prop) || /-(webkit|moz|ms|o)-/i.test(value)) return;
        push({ source, line, kind: 'invalid-value', property: prop, message: `Invalid value for "${prop}"`, snippet: `${prop}: ${value}`.slice(0, 140) });
      }
    },
  });
  return report;
}

export function validateStylesheets(sheets: { source: string; css: string }[]): CssValidation {
  const problems: CssProblem[] = [];
  const files = sheets.map((s) => validateCssText(s.css, s.source, problems));
  const sum = (k: keyof Omit<CssFileReport, 'source'>) => files.reduce((t, f) => t + f[k], 0);
  return {
    files,
    problems,
    totals: {
      bytes: sum('bytes'), rules: sum('rules'), declarations: sum('declarations'), errors: sum('errors'), important: sum('important'), vendorPrefixed: sum('vendorPrefixed'), hacks: sum('hacks'),
      unknownProperties: sum('unknownProperties'), invalidValues: sum('invalidValues'), parseErrors: sum('parseErrors'),
    },
  };
}
