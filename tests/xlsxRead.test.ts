import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import Papa from 'papaparse';
import { buildXlsx } from '../src/core/export/xlsx';
import { buildTable } from '../src/core/csv/table';
import { parseCsv } from '../src/core/csv/parse';
import { guessHeaderRow } from '../src/core/schema/headerRow';
import { numberKind, numberText } from '../src/core/xlsx/format';
import { readWorkbook } from '../src/core/xlsx/read';

const NAMES = ['Pipeline', 'Piperun', 'Pipe_Part_Length', 'Instrument', 'Piping_Support'];
const csv = (n: string) => readFileSync(`samples/${n}_Report_sample.csv`, 'utf8');

/** A hand-written workbook, to cover what SheetJS never writes. */
function book(o: { sheet: string; strings?: string; styles?: string; workbook?: string; prefix?: string }): Uint8Array {
  const type = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rel = (id: string, t: string, target: string) => `<Relationship Id="${id}" Type="${type}/${t}" Target="${target}"/>`;
  return zipSync({
    '_rels/.rels': strToU8(`<Relationships>${rel('r', 'officeDocument', '/xl/workbook.xml')}</Relationships>`),
    'xl/workbook.xml': strToU8(o.workbook ?? '<workbook><sheets><sheet name="S1" sheetId="1" r:id="a"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8(`<Relationships>${rel('a', 'worksheet', 'worksheets/sheet1.xml')}${rel('b', 'sharedStrings', 'sharedStrings.xml')}${rel('c', 'styles', 'styles.xml')}</Relationships>`),
    'xl/worksheets/sheet1.xml': strToU8(o.sheet),
    'xl/sharedStrings.xml': strToU8(o.strings ?? '<sst/>'),
    'xl/styles.xml': strToU8(o.styles ?? '<styleSheet/>'),
  });
}

describe('readWorkbook', () => {
  it('reads all samples from one workbook exactly like the CSV files', () => {
    const bytes = buildXlsx(NAMES.map((n) => {
      const [header, ...rows] = Papa.parse<string[]>(csv(n).trimEnd()).data;
      return { name: n, header, rows };
    }));
    const wb = readWorkbook(bytes);
    expect(wb.sheets.map((s) => s.name)).toEqual(NAMES);
    wb.sheets.forEach((s, i) => {
      const t = buildTable(s.grid, s.warnings, guessHeaderRow(s.grid));
      const c = parseCsv(csv(NAMES[i]));
      expect(t.columns.map((x) => x.name)).toEqual(c.columns.map((x) => x.name));
      expect(t.rows).toEqual(c.rows);
    });
  });

  it('keeps text as is, turns numbers, dates and padded numbers into what Excel shows', () => {
    const wb = readWorkbook(book({
      strings: '<sst><si><t>01</t></si><si><r><t>3"-</t></r><r><t xml:space="preserve">LNG </t></r><rPh sb="0" eb="1"><t>x</t></rPh></si></sst>',
      styles: '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="000"/><numFmt numFmtId="165" formatCode="yyyy/m/d&quot;(d)&quot;\\ h:mm"/></numFmts>' +
        '<cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="14"/></cellXfs></styleSheet>',
      sheet: '<worksheet><sheetData><row r="2"><c r="B2" t="s"><v>0</v></c><c r="C2" t="s"><v>1</v></c><c r="D2"><v>0.75</v></c>' +
        '<c r="E2" s="1"><v>7</v></c><c r="F2" s="2"><v>46357.416666666664</v></c><c r="G2" s="3"><v>46357</v></c><c r="H2"><v>0.30000000000000004</v></c>' +
        '<c r="I2" t="b"><v>1</v></c><c r="J2" t="inlineStr"><is><t>a_x000D_b</t></is></c><c r="K2" t="str"><f>A1</f><v>9R1J</v></c>' +
        '<c r="AA2" t="e"><v>#N/A</v></c><c r="AB2"><f>A1</f></c></row></sheetData></worksheet>',
    }));
    expect(wb.sheets[0].grid).toEqual([
      [], ['', '01', '3"-LNG ', '0.75', '007', '2026/12/1 10:00', '2026/12/1', '0.3', 'TRUE', 'a\rb', '9R1J'],
    ]);
    expect(wb.sheets[0].warnings).toHaveLength(2);
  });

  it('accepts prefixed element names and cells without references; skips hidden sheets', () => {
    const wb = readWorkbook(book({
      workbook: '<x:workbook><x:sheets><x:sheet name="S1" r:id="a"/><x:sheet name="H" state="hidden" r:id="a"/></x:sheets></x:workbook>',
      sheet: '<x:worksheet><x:sheetData><x:row><x:c><x:v>1</x:v></x:c><x:c><x:v>2</x:v></x:c></x:row></x:sheetData></x:worksheet>',
    }));
    expect(wb.sheets).toEqual([{ name: 'S1', grid: [['1', '2']], warnings: [] }]);
    expect(wb.hidden).toEqual(['H']);
  });

  it('explains files it cannot read', () => {
    expect(() => readWorkbook(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toThrow('.xls');
    expect(() => readWorkbook(strToU8('a,b'))).toThrow('不是有效');
    expect(() => readWorkbook(strToU8('PK broken'))).toThrow('已損壞');
  });
});

describe('number formats', () => {
  it('only real date formats count as dates', () => {
    expect(numberKind(0, undefined)).toBe('general');
    expect(numberKind(22, undefined)).toBe('date');
    expect(numberKind(164, '0.00" days"')).toBe('general');
    expect(numberKind(164, '[Red]0.0\\m')).toBe('general');
    expect(numberKind(164, '[$-404]yyyy/m/d')).toBe('date');
    expect(numberKind(164, '[h]:mm')).toBe('elapsed');
  });
  it('1900 and 1904 dates, times', () => {
    expect(numberText('1', 'date', false)).toBe('1900/1/1');
    expect(numberText('61', 'date', false)).toBe('1900/3/1');
    expect(numberText('0', 'date', true)).toBe('1904/1/1');
    expect(numberText('0.5', 'date', false)).toBe('12:00');
    expect(numberText('1.5', 'elapsed', false)).toBe('36:00');
  });
});

describe('header row', () => {
  const [header, ...rows] = Papa.parse<string[]>(csv('Piperun').trimEnd()).data;
  it('is found below title rows, and Excel row numbers follow it', () => {
    const grid = [['Piperun Report'], [], ['Date', '2026/12/1'], header, ...rows];
    expect(guessHeaderRow(grid)).toBe(3);
    expect(buildTable(grid, [], 3).firstDataRow).toBe(5);
  });
  it('falls back to the first well-filled row for unknown reports', () => {
    expect(guessHeaderRow([['Title'], ['a', 'b', 'c', 'd'], ['1', '2', '3', '4']])).toBe(1);
    expect(guessHeaderRow([['a', 'b'], ['1', '2']])).toBe(0);
  });
});
