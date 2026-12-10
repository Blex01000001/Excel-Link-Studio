import type { ColumnInfo, ReportConfig, ReportType } from '../types';
import { normName } from './reportType';

/** First column (by candidate priority) whose normalized name matches. */
function pick(columns: ColumnInfo[], candidates: string[]): string | null {
  for (const cand of candidates) {
    const hit = columns.find((c) => normName(c.name) === cand);
    if (hit) return hit.name;
  }
  return null;
}

/** Auto-guess which columns are the keys / match columns. The user can change every one of them. */
export function guessConfig(type: ReportType, columns: ColumnInfo[]): ReportConfig {
  const classFirst = type === 'piperun' ? ['specname', 'class'] : ['class', 'specname'];
  return {
    type,
    keyColumns: {
      pipeline: pick(columns, ['pipeline', 'lineno']),
      piperun: type === 'piperun' || type === 'support' || type === 'unknown' ? pick(columns, ['piperun']) : null,
    },
    matchColumns: {
      npd: type === 'pipepart' || type === 'piperun' ? pick(columns, ['npd']) : null,
      class: type === 'pipepart' || type === 'piperun' ? pick(columns, classFirst) : null,
    },
  };
}

/**
 * Suggest the unit column for a value column: a column whose name contains "unit" and shares a
 * prefix of at least 3 letters with the value column (LENGTH(Pipe Part) -> LENGTH_UNIT, NPD -> NPDUnit).
 */
export function guessUnitColumn(columns: ColumnInfo[], valueColumn: string): string | null {
  const v = normName(valueColumn);
  let best: { name: string; len: number } | null = null;
  for (const c of columns) {
    const n = normName(c.name);
    if (c.name === valueColumn || !n.includes('unit')) continue;
    let k = 0;
    while (k < n.length && k < v.length && n[k] === v[k]) k++;
    if (k >= 3 && (!best || k > best.len)) best = { name: c.name, len: k };
  }
  return best ? best.name : null;
}
