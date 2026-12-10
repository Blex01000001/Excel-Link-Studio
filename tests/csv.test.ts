import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import iconv from 'iconv-lite';
import { readCsv } from '../src/core/csv';
import { decodeBytes } from '../src/core/csv/decode';
import { parseCsv } from '../src/core/csv/parse';

const sample = (f: string) => readCsv(new Uint8Array(readFileSync(`samples/${f}_Report_sample.csv`)));
const col = (t: ReturnType<typeof parseCsv>, name: string) => t.columns.findIndex((c) => c.name === name);
const utf8 = (s: string) => new Uint8Array(Buffer.from(s, 'utf8'));

describe('sample files', () => {
  it('Pipeline: blank first header auto-named, empty H6 dropped, leading zeros kept', () => {
    const { table: t, encoding } = sample('Pipeline');
    expect(encoding).toBe('utf-8');
    expect(t.rows).toHaveLength(5);
    expect(t.columns[0]).toMatchObject({ name: 'Column 1', autoNamed: true });
    expect(t.rows[0][0]).toBe('DEMO');
    expect(t.droppedColumns.map((d) => d.originalName)).toEqual(['H6']);
    expect(t.rows[0][col(t, 'Description')]).toBe('01');
    expect(t.rows[2][col(t, 'Pipeline')]).toBe('2000A-LNG-20001-01');
  });

  it('Piperun: "" escapes decode to the inch mark, ragged blanks stay', () => {
    const { table: t } = sample('Piperun');
    expect(t.rows).toHaveLength(6);
    expect(t.rows[1][col(t, 'Piperun')]).toBe('3"-LNG-20001-9R1J-C');
    expect(t.rows[5][col(t, 'Sequence')]).toBe('D201ND');
    expect(t.droppedColumns.map((d) => d.originalName)).toEqual(['OpMaxT ( C )']);
    expect(t.rows[0][col(t, 'Insu')]).toBe(''); // partly-empty column is kept
    expect(t.rows[0][col(t, 'Creator')]).toBe('DEMO\\user01');
  });

  it('Pipe Part: three trailing blank-named empty columns dropped', () => {
    const { table: t } = sample('Pipe_Part_Length');
    expect(t.rows).toHaveLength(7);
    expect(t.columns.map((c) => c.name)).toEqual([
      'LINE NO.', 'FLUID_CODE', 'CLASS', 'NPD', 'LENGTH(Pipe Part)', 'LENGTH_UNIT', 'IDENT_CODE',
    ]);
    expect(t.droppedColumns).toHaveLength(3);
  });

  it('Instrument: empty WBS_ISO dropped, trailing backslash kept', () => {
    const { table: t } = sample('Instrument');
    expect(t.rows).toHaveLength(3);
    expect(t.droppedColumns.map((d) => d.originalName)).toEqual(['WBS_ISO']);
    expect(t.rows[0][col(t, 'SystemPath')]).toBe('DEMO_PLANT\\2000\\Piping\\2000A\\NG\\');
    expect(t.rows[0][col(t, 'NPD')]).toBe('0.75');
  });

  it('Support: empty columns dropped, braces / dates stay text', () => {
    const { table: t } = sample('Piping_Support');
    expect(t.rows).toHaveLength(5);
    expect(t.droppedColumns.map((d) => d.originalName)).toEqual(
      ['ACT.', 'SHT', 'AREA', 'PT_NO', 'PS_TY', 'INSU_TY', '', 'DWGNO'],
    );
    expect(t.columns).toHaveLength(17);
    expect(t.rows[0][col(t, 'Piperun')]).toBe('3"-LNG-20001-9R1J-C');
    expect(t.rows[0][col(t, 'SupportOid')]).toBe('{00000000-0000-0000-0000-000000000001}');
    expect(t.rows[0][col(t, 'Date')]).toBe('2026/12/1 10:00');
    expect(t.rows[0][col(t, 'X (mm)')]).toBe('100');
  });
});

describe('parseCsv rules', () => {
  it('keeps everything as text (leading zeros, exponents, decimals)', () => {
    const t = parseCsv('a,b,c,d\n007,1E5,0.50,D201ND\n');
    expect(t.rows[0]).toEqual(['007', '1E5', '0.50', 'D201ND']);
  });

  it('handles quotes: embedded comma, newline and doubled quotes', () => {
    const t = parseCsv('a,b\n"x,y","line1\nline2"\n"3""-LNG-A",""""\n');
    expect(t.rows).toEqual([['x,y', 'line1\nline2'], ['3"-LNG-A', '"']]);
  });

  it('drops trailing blank rows (empty lines and ",,," rows) but not inner data', () => {
    const t = parseCsv('a,b\n1,2\n3,4\n\n,\n  ,  \n\n');
    expect(t.rows).toEqual([['1', '2'], ['3', '4']]);
    expect(t.trailingBlankRows).toBe(4);
  });

  it('names blank headers by file position and de-duplicates names', () => {
    const t = parseCsv(',x,x,\n1,2,3,4\n');
    expect(t.columns.map((c) => c.name)).toEqual(['Column 1', 'x', 'x_2', 'Column 4']);
  });

  it('keeps original position in "Column N" even when earlier columns are dropped', () => {
    const t = parseCsv('e,,v\n,1,2\n,3,4\n');
    expect(t.droppedColumns.map((d) => d.index)).toEqual([0]);
    expect(t.columns.map((c) => c.name)).toEqual(['Column 2', 'v']);
  });

  it('copes with CRLF and short / long rows', () => {
    const t = parseCsv('a,b,c\r\n1,2\r\n1,2,3,4\r\n');
    expect(t.columns.map((c) => c.name)).toEqual(['a', 'b', 'c', 'Column 4']);
    expect(t.rows).toEqual([['1', '2', '', ''], ['1', '2', '3', '4']]);
  });

  it('empty input gives an empty table', () => {
    expect(parseCsv('').columns).toEqual([]);
    expect(parseCsv('\n\n').rows).toEqual([]);
  });

  it('header-only file has columns but no rows -> all columns dropped', () => {
    const t = parseCsv('a,b\n');
    expect(t.rows).toEqual([]);
    expect(t.droppedColumns).toHaveLength(2);
  });
});

describe('encoding', () => {
  const body = 'LINE NO.,備註\n2000A-LNG-20001-01,管線　測試\n';

  it('UTF-8 without BOM', () => {
    const r = decodeBytes(utf8(body));
    expect(r).toMatchObject({ encoding: 'utf-8', hadErrors: false, text: body });
  });

  it('UTF-8 with BOM: detected and BOM removed from first header', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8(body)]);
    const r = readCsv(bytes);
    expect(r.encoding).toBe('utf-8-bom');
    expect(r.table.columns[0].name).toBe('LINE NO.');
  });

  it('Big5 is auto-detected', () => {
    const bytes = new Uint8Array(iconv.encode(body, 'big5'));
    const r = readCsv(bytes);
    expect(r.encoding).toBe('big5');
    expect(r.table.columns[1].name).toBe('備註');
    expect(r.table.rows[0][1]).toBe('管線　測試');
  });

  it('manual switch overrides auto-detection', () => {
    const big5 = new Uint8Array(iconv.encode(body, 'big5'));
    const wrong = readCsv(big5, 'utf-8');
    expect(wrong.encoding).toBe('utf-8');
    expect(wrong.decodeErrors).toBe(true);
    // ASCII-only content is valid in both; forcing Big5 on UTF-8 text mangles it.
    const forced = readCsv(utf8(body), 'big5');
    expect(forced.encoding).toBe('big5');
    expect(forced.table.columns[1].name).not.toBe('備註');
    expect(readCsv(big5, 'big5').table.columns[1].name).toBe('備註');
  });

  it('pure ASCII is reported as utf-8', () => {
    expect(decodeBytes(utf8('a,b\n1,2\n')).encoding).toBe('utf-8');
  });
});

describe('scale', () => {
  it('parses 50,000 rows quickly', () => {
    const lines = ['Pipeline,Piperun,Len'];
    for (let i = 0; i < 50000; i++) lines.push(`L${i % 500},"3""-X-${i}",${i}`);
    const t0 = performance.now();
    const t = parseCsv(lines.join('\n'));
    expect(t.rows).toHaveLength(50000);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});

describe('very large inputs (regression: call stack overflow)', () => {
  it('parses 300,000 rows', () => {
    const lines = ['a,b'];
    for (let i = 0; i < 300000; i++) lines.push(`${i},x`);
    const t = parseCsv(lines.join('\n'));
    expect(t.rows).toHaveLength(300000);
    expect(t.columns).toHaveLength(2);
  });
});
