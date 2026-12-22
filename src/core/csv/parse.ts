import Papa from 'papaparse';
import type { Table } from '../types';
import { buildTable } from './table';

/** CSV text -> cleaned Table (see buildTable). No type guessing, so `01`, `D201ND`, `0.50` are untouched. */
export function parseCsv(text: string): Table {
  const result = Papa.parse<string[]>(text, {
    delimiter: ',',
    quoteChar: '"',
    header: false,
    dynamicTyping: false,
    skipEmptyLines: false,
  });
  const warnings = result.errors
    // Papa reports "UndetectableDelimiter" when a file has a single column; we set the delimiter ourselves.
    .filter((e) => e.code !== 'UndetectableDelimiter')
    .map((e) => `第 ${(e.row ?? 0) + 1} 列：${e.message}`);

  const raw = result.data;
  // A file's terminating newline makes Papa emit one phantom [''] row; it is not a real blank row.
  if (/\r?\n$/.test(text) && raw.length > 0 && raw[raw.length - 1].length === 1 && raw[raw.length - 1][0] === '') raw.pop();

  return buildTable(raw, warnings);
}
