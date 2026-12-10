import type { Comparison, KeyItem } from '../types';
import { sheetLabel } from '../join/check';
import type { SheetData } from './xlsx';

export type Side = 'a' | 'b';

export const sideLabel = (c: Comparison, side: Side): string => (side === 'a' ? c.a.label : c.b.label);

/** One sheet listing the keys found only in one report of a comparison. */
export function checkSheet(c: Comparison, side: Side): SheetData {
  const items: KeyItem[] = side === 'a' ? c.onlyA : c.onlyB;
  const here = side === 'a' ? c.a : c.b;
  const there = side === 'a' ? c.b : c.a;
  const keyHeader = c.level === 'piperun' ? ['Pipeline', 'Piperun'] : ['Pipeline'];
  return {
    name: `只在${sheetLabel(here.type)} 無${sheetLabel(there.type)}`,
    header: [...keyHeader, '所在報表', '該報表列數', 'Excel 列號', '提示'],
    rows: items.map((it) => [
      ...it.parts,
      here.label,
      String(it.rowCount),
      it.excelRows.join(', '),
      it.hint === 'case' ? `${there.label} 有相同文字但大小寫不同` : '',
    ]),
  };
}

export function checkFileName(c: Pick<Comparison, 'a' | 'b' | 'level'>, side: Side): string {
  const here = side === 'a' ? c.a : c.b;
  const there = side === 'a' ? c.b : c.a;
  const lvl = c.level === 'piperun' ? '_by-piperun' : '';
  // ASCII only: non-ASCII download names were dropped by Chromium in testing.
  return `join-check_only-${sheetLabel(here.type)}_not-in-${sheetLabel(there.type)}${lvl}.xlsx`;
}
