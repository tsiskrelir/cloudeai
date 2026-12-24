// lib/crawl/safeRegex.ts
//
// Custom search and regex extraction run user patterns over the source of
// every crawled page. JavaScript regular expressions backtrack, so some
// patterns take exponential time on unlucky input ("catastrophic
// backtracking", ReDoS) and freeze the tab. A pattern is refused when it has
// the shapes that cause this, and input is capped:
//  - a quantified group that contains another unbounded quantifier: (a+)+, (\w*)*, (.+){2,}
//  - a quantified group whose alternatives can match the same text: (a|a)*, (a|ab)+, (\w|\d)+
//  - back-references (\1, \k<name>), which force backtracking
//  - lookbehind, and patterns longer than MAX_PATTERN characters
// This is a conservative structural check, not a proof: it refuses some safe
// patterns rather than let a dangerous one through.

export const MAX_PATTERN = 300;
/** Characters of page source a pattern runs over. */
export const MAX_INPUT = 1_000_000;

interface Group { start: number; hasUnbounded: boolean; alternatives: string[]; current: string }

/** Why the pattern is refused, or null when it may run. */
export function regexRisk(pattern: string): string | null {
  if (pattern.length > MAX_PATTERN) return `The pattern is too long (${MAX_PATTERN} characters at most).`;
  try { new RegExp(pattern); } catch (e) { return e instanceof Error ? e.message : 'Invalid pattern'; }
  if (/\\[1-9]|\\k</.test(pattern)) return 'Back-references (\\1, \\k<name>) are not allowed: they can make matching very slow.';
  if (/\(\?<[=!]/.test(pattern)) return 'Lookbehind is not allowed.';
  const stack: Group[] = [{ start: 0, hasUnbounded: false, alternatives: [], current: '' }];
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    const top = stack[stack.length - 1];
    if (ch === '\\') { top.current += pattern.slice(i, i + 2); i++; continue; }
    if (inClass) { top.current += ch; if (ch === ']') inClass = false; continue; }
    if (ch === '[') { inClass = true; top.current += ch; continue; }
    if (ch === '(') { stack.push({ start: i, hasUnbounded: false, alternatives: [], current: '' }); continue; }
    if (ch === '|') { top.alternatives.push(top.current); top.current = ''; continue; }
    if (ch === ')') {
      const g = stack.pop()!;
      g.alternatives.push(g.current);
      const parent = stack[stack.length - 1];
      if (!parent) return 'Unbalanced parentheses.';
      const q = quantifierAt(pattern, i + 1);
      if (q.unbounded) {
        if (g.hasUnbounded) return 'A repeated group contains another unlimited repetition, like (a+)+: this can freeze the search.';
        const alts = g.alternatives.map((a) => a.replace(/^\?(?::|<[^>]+>)/, ''));
        if (alts.length > 1 && overlapping(alts)) return 'A repeated group has alternatives that can match the same text, like (a|ab)+: this can freeze the search.';
      }
      parent.hasUnbounded ||= g.hasUnbounded || q.unbounded;
      parent.current += pattern.slice(g.start, i + 1);
      continue;
    }
    if (ch === '*' || ch === '+') top.hasUnbounded = true;
    if (ch === '{' && /^\{\d+,\}/.test(pattern.slice(i))) top.hasUnbounded = true;
    top.current += ch;
  }
  return null;
}

function quantifierAt(p: string, i: number): { unbounded: boolean } {
  const c = p[i];
  if (c === '*' || c === '+') return { unbounded: true };
  const m = /^\{(\d+)(,(\d*))?\}/.exec(p.slice(i));
  if (m) return { unbounded: m[2] !== undefined && m[3] === '' || Number(m[3] ?? m[1]) > 50 };
  return { unbounded: false };
}

/** Alternatives that can start with the same character, or one being a prefix of another. */
function overlapping(alts: string[]): boolean {
  const firsts = alts.map(firstChars);
  for (let a = 0; a < alts.length; a++) for (let b = a + 1; b < alts.length; b++) {
    if (alts[a] === alts[b] || alts[a].startsWith(alts[b]) || alts[b].startsWith(alts[a])) return true;
    const A = firsts[a], B = firsts[b];
    if (A === '*' || B === '*' || [...A].some((c) => B.includes(c))) return true;
  }
  return false;
}

/** The characters an alternative can start with; '*' when that is a class or anything. */
function firstChars(alt: string): string {
  if (!alt) return '*';
  const c = alt[0];
  if (c === '\\') {
    const e = alt[1];
    return /[dDwWsSbB.]/.test(e ?? '') ? '*' : (e ?? '').toLowerCase();
  }
  if (c === '.' || c === '[' || c === '(') return '*';
  return c.toLowerCase();
}

/** Occurrences of plain text (case-insensitive) in the page source, without regex. */
export function countText(haystack: string, needle: string): number {
  if (!needle) return 0;
  const h = haystack.slice(0, MAX_INPUT).toLowerCase();
  const n = needle.toLowerCase();
  let count = 0;
  for (let i = h.indexOf(n); i !== -1 && count < 10_000; i = h.indexOf(n, i + n.length)) count++;
  return count;
}
