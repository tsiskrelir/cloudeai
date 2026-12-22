// lib/audit/score.ts
import type { AuditIssue } from './types';

/** Points taken off per issue. Shown to users in the report, so keep SCORE_RULES in step. */
export const SEVERITY_PENALTY = { critical: 15, high: 8, medium: 4, low: 1 } as const;
/** A page with a problem of this severity cannot score above the cap, however many small things pass. */
export const SEVERITY_CAP = { critical: 49, high: 79 } as const;

export const SCORE_RULES =
  `Starts at 100. Each issue takes off points: critical ${SEVERITY_PENALTY.critical}, high ${SEVERITY_PENALTY.high}, medium ${SEVERITY_PENALTY.medium}, low ${SEVERITY_PENALTY.low}. ` +
  `A critical issue caps the score at ${SEVERITY_CAP.critical}, a high one at ${SEVERITY_CAP.high}. Warnings and untested checks do not deduct points. Passed checks add nothing: ` +
  `having a favicon does not make up for a blocked page.`;

/** One score for the whole app: the route uses this too after adding its network checks. */
export function calculateScore(issues: AuditIssue[], _passed?: string[]): number {
  issues = issues.filter(i => i.status !== 'warning');
  let score = 100;
  for (const i of issues) score -= SEVERITY_PENALTY[i.severity] ?? 0;
  if (issues.some((i) => i.severity === 'critical')) score = Math.min(score, SEVERITY_CAP.critical);
  else if (issues.some((i) => i.severity === 'high')) score = Math.min(score, SEVERITY_CAP.high);
  return Math.max(0, Math.min(100, Math.round(score)));
}

