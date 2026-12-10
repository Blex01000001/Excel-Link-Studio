import type { ColumnInfo, ReportType, TypeDetection } from '../types';

/** "LINE NO." -> "lineno", "Support Type NO." -> "supporttypeno" */
export const normName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

type Rule = string | RegExp;
const SIGNATURES: Record<Exclude<ReportType, 'unknown'>, [Rule, number][]> = {
  pipeline: [['pipeline', 2], ['fluidcode', 2], ['sequencenumber', 3], [/^h[1-9]$/, 1]],
  piperun: [['piperun', 4], ['specname', 3], ['pipeline', 1], ['npd', 1], ['insu', 1], ['thickness', 1]],
  pipepart: [['identcode', 4], ['lengthunit', 3], [/^length/, 2], ['lineno', 1], ['npd', 1], ['class', 1], ['fluidcode', 1]],
  instrument: [['instrumenttag', 6], ['reportingtype', 3], ['partclass', 1], ['pipeline', 1]],
  support: [['supportoid', 5], ['supporttypeno', 3], ['tagno', 1], ['lineno', 1], ['piperun', 1]],
};
const MIN_SCORE = 4;

/** Guess the report type from its column names (each signature column counts once). */
export function detectReportType(columns: ColumnInfo[]): TypeDetection {
  const names = columns.map((c) => normName(c.name));
  const scores = Object.entries(SIGNATURES).map(([type, rules]) => {
    let score = 0;
    for (const [rule, w] of rules) {
      if (typeof rule === 'string' ? names.includes(rule) : names.some((n) => rule.test(n))) score += w;
    }
    return { type: type as ReportType, score };
  });
  scores.sort((a, b) => b.score - a.score);
  const [best, second] = scores;
  if (best.score < MIN_SCORE) return { type: 'unknown', score: best.score, ambiguous: false };
  if (second.score === best.score) return { type: 'unknown', score: best.score, ambiguous: true };
  return { type: best.type, score: best.score, ambiguous: false };
}
