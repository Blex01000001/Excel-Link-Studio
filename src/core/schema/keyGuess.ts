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
