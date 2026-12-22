import { detectReportType } from './reportType';

const SEARCH_ROWS = 20;
const MIN_SCORE = 4;

/**
 * Which row (0-based) of a worksheet holds the column names: reports often have title rows above them.
 * The row that looks most like a known report wins, else the first row that is at least half as full as the fullest.
 */
export function guessHeaderRow(grid: string[][]): number {
  const top = grid.slice(0, SEARCH_ROWS);
  let best = -1, bestScore = MIN_SCORE - 1;
  top.forEach((r, i) => {
    const { score } = detectReportType(r.map((name, index) => ({ index, name, originalName: name, autoNamed: false })));
    if (score > bestScore) { best = i; bestScore = score; }
  });
  if (best >= 0) return best;
  const filled = top.map((r) => r.filter((v) => v.trim() !== '').length);
  const most = Math.max(0, ...filled);
  return Math.max(0, filled.findIndex((n) => n > 0 && n * 2 >= most));
}
