import * as XLSX from 'xlsx';

export interface SheetData {
  name: string;
  header: string[];
  /** Strings are stored as text cells, numbers as numeric cells. */
  rows: (string | number)[][];
  /** Excel number format for single cells; `row` counts data rows (the header is not included). */
  cellFormats?: { row: number; col: number; z: string }[];
}

/**
 * Number format that shows a unit after the number while the cell stays numeric:
 * 9100 with unit "MM" displays as "9100 MM". Every unit character is escaped as a literal, and the
 * decimals match the value (so integers do not get a trailing "."). "General" is avoided on purpose:
 * SheetJS ignores the unit when it is combined with General.
 */
export function unitNumberFormat(unit: string, value: number): string {
  const decimals = Number.isInteger(value) ? 0 : Math.min(15, (String(value).split('.')[1] ?? '').replace(/e.*$/i, '').length || 15);
  const num = decimals > 0 ? '0.' + '0'.repeat(decimals) : '0';
  return num + '\\ ' + [...unit].map((ch) => '\\' + ch).join('');
}

/** Excel sheet names: max 31 chars, none of []:*?/\ , unique within the workbook. */
function safeSheetName(raw: string, used: Set<string>): string {
  const base = raw.replace(/[[\]:*?/\\]/g, '_').slice(0, 31) || 'Sheet';
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = base.slice(0, 31 - String(n).length - 1) + '_' + n;
  used.add(name.toLowerCase());
  return name;
}

/**
 * Build an .xlsx. Every cell is written as an explicit string cell, so values such as
 * 01, D201ND or 3"-LNG-… are stored exactly as given (no number / date / formula conversion).
 */
export function buildXlsx(sheets: SheetData[]): Uint8Array {
  const wb = XLSX.utils.book_new();
  const used = new Set<string>();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet([s.header, ...s.rows]);
    // aoa_to_sheet already types strings as 's'; make it explicit for every cell anyway.
    for (const addr of Object.keys(ws)) {
      if (addr[0] === '!') continue;
      const cell = ws[addr] as XLSX.CellObject;
      if (typeof cell.v === 'string') cell.t = 's';
    }
    for (const f of s.cellFormats ?? []) {
      const cell = ws[XLSX.utils.encode_cell({ r: f.row + 1, c: f.col })] as XLSX.CellObject | undefined;
      if (cell) cell.z = f.z;
    }
    ws['!cols'] = s.header.map((h, c) => ({
      wch: Math.min(60, Math.max(h.length, ...s.rows.slice(0, 200).map((r) => String(r[c] ?? '').length)) + 2),
    }));
    XLSX.utils.book_append_sheet(wb, ws, safeSheetName(s.name, used));
  }
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(out);
}
