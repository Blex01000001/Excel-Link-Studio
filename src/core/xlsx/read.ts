import { unzipSync } from 'fflate';
import { SaxesParser } from 'saxes';
import { numberKind, numberText, type NumberKind } from './format';

// Own reader instead of SheetJS: xlsx@0.18.5 has known vulnerabilities when READING files (it is only used to write).

export interface Sheet {
  name: string;
  /** Cell text; grid[0] is Excel row 1. */
  grid: string[][];
  warnings: string[];
}

export interface Workbook {
  /** Visible sheets that contain something. */
  sheets: Sheet[];
  /** Names of hidden sheets, which are not read. */
  hidden: string[];
}

/** Refuse files that would unpack to more than this (damaged file or zip bomb). */
const MAX_UNPACKED = 1024 * 1024 * 1024;
const MAX_COLUMNS = 16384;
const MAX_ROWS = 1048576;

type Attrs = Record<string, string>;
interface Handlers {
  open?(name: string, attrs: Attrs): void;
  text?(t: string): void;
  close?(name: string): void;
}

/** Element names without namespace prefix: some exporters write <x:row> instead of <row>. */
const local = (name: string): string => name.slice(name.indexOf(':') + 1);

function parseXml(bytes: Uint8Array, h: Handlers): void {
  const p = new SaxesParser();
  p.on('error', (e) => { throw e; });
  if (h.open) p.on('opentag', (t) => h.open!(local(t.name), t.attributes as Attrs));
  if (h.text) { p.on('text', h.text); p.on('cdata', h.text); }
  if (h.close) p.on('closetag', (t) => h.close!(local(t.name)));
  // In chunks: one string for a very large sheet could exceed the engine's string limit.
  const decoder = new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8');
  const CHUNK = 1 << 20;
  for (let i = 0; i < bytes.length; i += CHUNK) p.write(decoder.decode(bytes.subarray(i, i + CHUNK), { stream: true }));
  p.write(decoder.decode()).close();
}

/** Excel stores characters that XML cannot hold as _xHHHH_. */
const unescape = (s: string): string =>
  s.includes('_x') ? s.replace(/_x([0-9a-f]{4})_/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))) : s;

/** 'BC12' -> 54 (0-based column), or -1. */
function columnOf(ref: string | undefined): number {
  let n = 0;
  for (let i = 0; ref && i < ref.length; i++) {
    const c = ref.charCodeAt(i) & ~32;
    if (c < 65 || c > 90) break;
    n = n * 26 + c - 64;
  }
  return n - 1;
}

interface Rel { type: string; path: string }

function resolvePath(dir: string, target: string): string {
  const out: string[] = [];
  for (const part of (target.startsWith('/') ? target : `${dir}/${target}`).split('/')) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return out.join('/').toLowerCase();
}

export function readWorkbook(bytes: Uint8Array): Workbook {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error('這是舊版 .xls 或有密碼保護的檔案，請在 Excel 另存為沒有密碼的 .xlsx');
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('不是有效的 .xlsx 檔案');

  let unpacked = 0;
  const files = new Map<string, Uint8Array>();
  try {
    const zip = unzipSync(bytes, {
      filter: (f) => {
        if (!/\.(xml|rels)$/i.test(f.name)) return false;
        unpacked += f.originalSize;
        if (unpacked > MAX_UNPACKED) throw new Error('too large');
        return true;
      },
    });
    for (const [name, data] of Object.entries(zip)) files.set(name.replace(/\\/g, '/').replace(/^\//, '').toLowerCase(), data);
  } catch (e) {
    throw new Error(e instanceof Error && e.message === 'too large' ? '檔案解壓縮後過大，無法讀取' : '檔案已損壞，無法解壓縮');
  }

  const rels = (path: string): Map<string, Rel> => {
    const cut = path.lastIndexOf('/');
    const dir = path.slice(0, Math.max(0, cut));
    const out = new Map<string, Rel>();
    const data = files.get(`${dir ? dir + '/' : ''}_rels/${path.slice(cut + 1)}.rels`);
    if (data) {
      parseXml(data, {
        open: (n, a) => {
          if (n === 'Relationship' && a.TargetMode !== 'External') out.set(a.Id, { type: a.Type.slice(a.Type.lastIndexOf('/') + 1), path: resolvePath(dir, a.Target) });
        },
      });
    }
    return out;
  };

  const bookPath = [...rels('').values()].find((r) => r.type === 'officeDocument')?.path ?? 'xl/workbook.xml';
  const book = files.get(bookPath);
  if (!book) throw new Error('不是有效的 .xlsx 檔案（找不到活頁簿內容）');
  const bookRels = rels(bookPath);
  const part = (type: string) => files.get([...bookRels.values()].find((r) => r.type === type)?.path ?? '');

  const list: { name: string; rel: Rel | undefined; visible: boolean }[] = [];
  let date1904 = false;
  parseXml(book, {
    open: (n, a) => {
      if (n === 'workbookPr') date1904 = a.date1904 === '1' || a.date1904 === 'true';
      if (n !== 'sheet') return;
      const id = Object.entries(a).find(([k]) => k.endsWith(':id'))?.[1] ?? '';
      list.push({ name: a.name, rel: bookRels.get(id), visible: !a.state || a.state === 'visible' });
    },
  });

  const strings = readStrings(part('sharedStrings'));
  const kinds = readStyles(part('styles'));
  const sheets: Sheet[] = [];
  for (const s of list) {
    const data = s.visible && s.rel?.type === 'worksheet' ? files.get(s.rel.path) : undefined;
    if (!data) continue;
    const sheet = readSheet(data, strings, kinds, date1904);
    if (sheet.grid.length) sheets.push({ name: s.name, ...sheet });
  }
  return { sheets, hidden: list.filter((s) => !s.visible).map((s) => s.name) };
}

function readStrings(data: Uint8Array | undefined): string[] {
  const out: string[] = [];
  if (!data) return out;
  let cur = '', inT = false, phonetic = false;
  parseXml(data, {
    open: (n) => {
      if (n === 'si') cur = '';
      else if (n === 'rPh') phonetic = true;
      else if (n === 't') inT = !phonetic;
    },
    text: (t) => { if (inT) cur += t; },
    close: (n) => {
      if (n === 'si') out.push(unescape(cur));
      else if (n === 'rPh') phonetic = false;
      else if (n === 't') inT = false;
    },
  });
  return out;
}

/** Number kind of every cell style (index = the `s` attribute of a cell). */
function readStyles(data: Uint8Array | undefined): NumberKind[] {
  const kinds: NumberKind[] = [];
  if (!data) return kinds;
  const codes = new Map<number, string>();
  let inXfs = false;
  parseXml(data, {
    open: (n, a) => {
      // Differential formats (dxfs) come after cellXfs and may reuse ids; they never apply here.
      if (n === 'numFmt' && kinds.length === 0) codes.set(Number(a.numFmtId), a.formatCode);
      else if (n === 'cellXfs') inXfs = true;
      else if (n === 'xf' && inXfs) {
        const id = Number(a.numFmtId ?? 0);
        kinds.push(numberKind(id, codes.get(id)));
      }
    },
    close: (n) => { if (n === 'cellXfs') inXfs = false; },
  });
  return kinds;
}

function readSheet(data: Uint8Array, strings: string[], kinds: NumberKind[], date1904: boolean): Omit<Sheet, 'name'> {
  const grid: string[][] = [];
  let row = -1, col = -1;
  let type = 'n', style = 0;
  let value = '', capture = false, phonetic = false, formula = false, hasValue = false;
  let errorCells = 0, uncached = 0;

  const put = (text: string) => {
    if (text === '' || row < 0 || row >= MAX_ROWS || col < 0 || col >= MAX_COLUMNS) return;
    while (grid.length <= row) grid.push([]);
    const r = grid[row];
    while (r.length < col) r.push('');
    r[col] = text;
  };

  parseXml(data, {
    open: (n, a) => {
      if (n === 'row') { row = a.r ? Number(a.r) - 1 : row + 1; col = -1; }
      else if (n === 'c') {
        const c = columnOf(a.r);
        col = c >= 0 ? c : col + 1;
        type = a.t ?? 'n';
        style = Number(a.s ?? 0);
        value = '';
        formula = hasValue = false;
      } else if (n === 'f') formula = true;
      else if (n === 'rPh') phonetic = true;
      else if (n === 'v' || (n === 't' && type === 'inlineStr' && !phonetic)) capture = hasValue = true;
    },
    text: (t) => { if (capture) value += t; },
    close: (n) => {
      if (n === 'v' || n === 't') capture = false;
      else if (n === 'rPh') phonetic = false;
      else if (n === 'c') {
        if (formula && !hasValue) uncached++;
        if (!hasValue) return;
        if (type === 's') put(strings[Number(value)] ?? '');
        else if (type === 'str' || type === 'inlineStr') put(unescape(value));
        else if (type === 'b') put(value.trim() === '1' ? 'TRUE' : 'FALSE');
        else if (type === 'e') errorCells++; // left blank: two #N/A cells must not match each other
        else if (type === 'd') put(value);
        else put(numberText(value, kinds[style] ?? 'general', date1904));
      }
    },
  });

  const warnings: string[] = [];
  if (errorCells) warnings.push(`${errorCells} 格是 Excel 錯誤值（例如 #N/A），視為空白`);
  if (uncached) warnings.push(`${uncached} 格公式沒有儲存計算結果，視為空白；請用 Excel 開啟並存檔後再載入`);
  return { grid, warnings };
}
