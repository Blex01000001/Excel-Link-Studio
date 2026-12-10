import Papa from 'papaparse';
import type { ColumnInfo, DroppedColumn, Table } from '../types';

const isBlank = (s: string | undefined): boolean => s === undefined || s.trim() === '';

/**
 * CSV text -> cleaned Table.
 *  - every cell stays a string (no type guessing), so `01`, `D201ND`, `0.50` are untouched;
 *  - blank header cells get `Column N` (N = 1-based position in the file);
 *  - duplicate names get `_2`, `_3`… so column names are unique;
 *  - columns whose data cells are all blank are dropped (reported in droppedColumns);
 *  - blank rows at the end of the file are dropped.
 */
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

  // Trailing blank rows.
  let end = raw.length;
  while (end > 0 && raw[end - 1].every(isBlank)) end--;
  const trailingBlankRows = raw.length - end;
  const records = raw.slice(0, end);

  if (records.length === 0) {
    return { columns: [], rows: [], droppedColumns: [], trailingBlankRows, warnings };
  }

  const header = records[0];
  const data = records.slice(1);
  // A loop, not Math.max(...rows): spreading 100,000+ arguments overflows the call stack.
  let width = header.length;
  for (const r of data) if (r.length > width) width = r.length;

  // Which columns have any content in the data rows?
  const hasData = new Array<boolean>(width).fill(false);
  for (const r of data) {
    for (let c = 0; c < r.length; c++) if (!hasData[c] && !isBlank(r[c])) hasData[c] = true;
  }

  const columns: ColumnInfo[] = [];
  const droppedColumns: DroppedColumn[] = [];
  const used = new Set<string>();
  for (let c = 0; c < width; c++) {
    const originalName = (header[c] ?? '').trim();
    if (!hasData[c]) {
      droppedColumns.push({ index: c, originalName });
      continue;
    }
    const autoNamed = originalName === '';
    const base = autoNamed ? `Column ${c + 1}` : originalName;
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
    used.add(name);
    columns.push({ index: c, name, originalName, autoNamed });
  }

  const rows = data.map((r) => columns.map((col) => r[col.index] ?? ''));
  return { columns, rows, droppedColumns, trailingBlankRows, warnings };
}
