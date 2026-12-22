import type { ColumnInfo, DroppedColumn, Table } from '../types';

const isBlank = (s: string | undefined): boolean => s === undefined || s.trim() === '';

/**
 * Raw cells (CSV or worksheet) -> cleaned Table. Rows above `headerRow` (0-based) are ignored.
 *  - every cell stays a string;
 *  - blank header cells get `Column N` (N = 1-based position in the file);
 *  - duplicate names get `_2`, `_3`… so column names are unique;
 *  - columns whose data cells are all blank are dropped (reported in droppedColumns);
 *  - blank rows at the end are dropped.
 */
export function buildTable(raw: string[][], warnings: string[] = [], headerRow = 0): Table {
  let end = raw.length;
  while (end > headerRow && raw[end - 1].every(isBlank)) end--;
  const trailingBlankRows = raw.length - Math.max(end, headerRow);
  const firstDataRow = headerRow + 2;
  if (end <= headerRow) return { columns: [], rows: [], droppedColumns: [], trailingBlankRows, firstDataRow, warnings };

  const header = raw[headerRow];
  const data = raw.slice(headerRow + 1, end);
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
  return { columns, rows, droppedColumns, trailingBlankRows, firstDataRow, warnings };
}
