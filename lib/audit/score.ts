// lib/audit/score.ts
import type { AuditIssue } from './types';

/** Points taken off per issue. Shown to users in the report, so keep SCORE_RULES in step. */
export const SEVERITY_PENALTY = { critical: 15, high: 8, medium: 4, low: 1 } as const;
/** Warnings cost half the points of their severity... */
export const WARNING_FACTOR = 0.5;
/** ...and together at most this many points, so many small notes cannot outweigh real problems. */
export const WARNING_CAP = 20;
/** A page with a problem of this severity cannot score above the cap, however many small things pass. */
export const SEVERITY_CAP = { critical: 49, high: 79 } as const;

export const SCORE_RULES =
  `Starts at 100. Each issue takes off points: critical ${SEVERITY_PENALTY.critical}, high ${SEVERITY_PENALTY.high}, medium ${SEVERITY_PENALTY.medium}, low ${SEVERITY_PENALTY.low}. ` +
  `Each warning takes off half of that, and warnings together at most ${WARNING_CAP} points (expectations for the detected page type are not counted, because the type is a guess). ` +
  `A critical issue caps the score at ${SEVERITY_CAP.critical}, a high one at ${SEVERITY_CAP.high} (warnings never cap it). Untested checks do not deduct points. Passed checks add nothing: ` +
  `having a favicon does not make up for a blocked page.`;

/** Page-type expectations stay unscored: the page type itself is a guess. */
const UNSCORED_WARNING = /^page-type-/;

/** Points the warnings take off, after the cap. */
export function warningDeduction(issues: AuditIssue[]): number {
  const raw = issues.filter((i) => i.status === 'warning' && !UNSCORED_WARNING.test(i.id)).reduce((a, i) => a + (SEVERITY_PENALTY[i.severity] ?? 0) * WARNING_FACTOR, 0);
  return Math.min(WARNING_CAP, raw);
}

/** One score for the whole app: the route uses this too after adding its network checks. */
export function calculateScore(issues: AuditIssue[], _passed?: string[]): number {
  const scored = issues.filter((i) => i.status !== 'warning');
  let score = 100 - warningDeduction(issues);
  for (const i of scored) score -= SEVERITY_PENALTY[i.severity] ?? 0;
  if (scored.some((i) => i.severity === 'critical')) score = Math.min(score, SEVERITY_CAP.critical);
  else if (scored.some((i) => i.severity === 'high')) score = Math.min(score, SEVERITY_CAP.high);
  return Math.max(0, Math.min(100, Math.round(score)));
}
