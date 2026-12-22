import type { NoMatchReason, PipePartMatch } from '../aggregate/link';
import type { Table } from '../types';
import type { SheetData } from './xlsx';

export interface PipePartCounts {
  matched: number;
  ambiguous: number;
  unmatched: number;
}

// ASCII only, like the other default download names.
export const PIPE_PART_FILE_NAME = 'pipe-part_unresolved-piperun.xlsx';

export function countMatches(matches: PipePartMatch[]): PipePartCounts {
  const n: PipePartCounts = { matched: 0, ambiguous: 0, unmatched: 0 };
  for (const { candidates } of matches) n[candidates.length === 1 ? 'matched' : candidates.length ? 'ambiguous' : 'unmatched']++;
  return n;
}

function reasonText(r: NoMatchReason | undefined): string {
  if (r?.kind === 'blank') return `${r.fields.join('、')} 空白`;
  if (r?.kind === 'noPipeline') return 'Piperun 報表沒有這條 Pipeline';
  if (r?.kind === 'noMatch') return 'Piperun 報表沒有對應欄位值都相同的 Piperun';
  return '這條 Pipeline 沒有相同 NPD + CLASS 的 Piperun';
}

/** Excel refuses cells over 32,767 characters, which would make the whole export fail. */
const MAX_CELL = 32000;
function joinCapped(values: (string | number)[]): string {
  const all = values.join(', ');
  return all.length <= MAX_CELL ? all : all.slice(0, MAX_CELL) + ' …';
}

/**
 * Two sheets: rows that fit several Piperuns (with the candidates) and rows that fit none (with the reason).
 * One line per Pipe Part row, so lengths can be summed without double counting. Every original column is
 * kept as text. Both sheets are always present; an empty one shows that there was nothing to list.
 */
export function pipePartSheets(table: Table, matches: PipePartMatch[]): SheetData[] {
  const original = table.columns.map((c) => c.name);
  const ambiguous: SheetData['rows'] = [];
  const unmatched: SheetData['rows'] = [];
  matches.forEach(({ candidates, reason }, i) => {
    const row = table.rows[i];
    if (candidates.length > 1) {
      ambiguous.push([
        i + table.firstDataRow, candidates.length, joinCapped(candidates.map((c) => c.piperun)), joinCapped(candidates.flatMap((c) => c.excelRows)), ...row,
      ]);
    } else if (candidates.length === 0) unmatched.push([i + table.firstDataRow, reasonText(reason), ...row]);
  });
  return [
    { name: '無法唯一對應', header: ['Pipe Part Excel 列號', '候選段數', '候選 Piperun', '候選 Piperun Excel 列號', ...original], rows: ambiguous },
    { name: '找不到對應', header: ['Pipe Part Excel 列號', '原因', ...original], rows: unmatched },
  ];
}
