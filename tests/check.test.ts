import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { readCsv } from '../src/core/csv';
import { parseCsv } from '../src/core/csv/parse';
import { detectReportType } from '../src/core/schema/reportType';
import { guessConfig } from '../src/core/schema/keyGuess';
import { compareReports, planComparisons, type ReportInput } from '../src/core/join/check';
import { buildXlsx } from '../src/core/export/xlsx';
import { checkSheet, checkFileName } from '../src/core/export/checkExport';
import type { Comparison, ReportType, Table } from '../src/core/types';

const input = (f: string): ReportInput => {
  const table = readCsv(new Uint8Array(readFileSync(`samples/${f}_Report_sample.csv`))).table;
  const type = detectReportType(table.columns).type;
  return { type, table, config: guessConfig(type, table.columns) };
};
const R = {
  pipeline: input('Pipeline'), piperun: input('Piperun'), pipepart: input('Pipe_Part_Length'),
  instrument: input('Instrument'), support: input('Piping_Support'),
};
const keys = (items: { parts: string[] }[]) => items.map((i) => i.parts.join(' | '));
const find = (id: string) => planComparisons(R).comparisons.find((c) => c.id === id)!;

describe('join check on samples', () => {
  it('Pipeline vs Piperun: 1000A-N-10002-01 only in Pipeline, 2000A-VT-D201ND-01 only in Piperun', () => {
    const c = find('pipeline-piperun-pipeline');
    expect(keys(c.onlyA)).toEqual(['1000A-N-10002-01']);
    expect(keys(c.onlyB)).toEqual(['2000A-VT-D201ND-01']);
    expect(c.common).toBe(4);
  });

  it('Pipeline vs Support: 3000A-SW-30001-01 only in Support', () => {
    const c = find('pipeline-support-pipeline');
    expect(keys(c.onlyB)).toEqual(['3000A-SW-30001-01']);
    expect(keys(c.onlyA)).toEqual(['1000A-N-10002-01', '2000A-LNG-20001-02', '2000A-NG-20101-01']);
  });

  it('Pipeline vs Pipe Part / Instrument: nothing only in the report', () => {
    expect(find('pipeline-pipepart-pipeline').onlyB).toEqual([]);
    expect(keys(find('pipeline-pipepart-pipeline').onlyA)).toEqual(['1000A-N-10002-01', '2000A-LNG-20001-02']);
    expect(find('pipeline-instrument-pipeline').onlyB).toEqual([]);
    expect(find('pipeline-instrument-pipeline').onlyA).toHaveLength(3);
  });

  it('Piperun vs Support uses the (Pipeline, Piperun) composite key', () => {
    const c = find('piperun-support-piperun');
    // The 3" run of -02 has the same Piperun text as -01 but is a different run: it has no support.
    expect(keys(c.onlyA)).toEqual([
      '2000A-LNG-20001-02 | 3"-LNG-20001-9R1J-C',
      '2000A-NG-20101-01 | 4"-NG-20101-1R1J-C',
      '2000A-VT-D201ND-01 | 2"-VT-D201ND-1R1J-N',
    ]);
    expect(keys(c.onlyB)).toEqual(['3000A-SW-30001-01 | 6"-SW-30001-A2L-N']);
    expect(c.common).toBe(3);
  });

  it('reports Excel row numbers (header = row 1)', () => {
    expect(find('pipeline-piperun-pipeline').onlyA[0].excelRows).toEqual([3]); // 2nd data row
    expect(find('pipeline-support-pipeline').onlyB[0].excelRows).toEqual([6]); // 5th data row
  });

  it('plans exactly the five comparisons', () => {
    const p = planComparisons(R);
    expect(p.comparisons.map((c) => c.id)).toEqual([
      'pipeline-piperun-pipeline', 'pipeline-pipepart-pipeline', 'pipeline-instrument-pipeline',
      'pipeline-support-pipeline', 'piperun-support-piperun',
    ]);
    expect(p.notes).toEqual([]);
  });
});

describe('join check rules', () => {
  const mk = (type: ReportType, csv: string, pipelineCol = 'P'): ReportInput => {
    const table: Table = parseCsv(csv);
    return { type, table, config: { type, keyColumns: { pipeline: pipelineCol, piperun: null }, matchColumns: { npd: null, class: null } } };
  };

  it('ignores surrounding spaces and blank keys; flags case-only differences', () => {
    const a = mk('pipeline', 'P,x\nA-01,1\n B-01 ,2\n,3\nC-01,4\n');
    const b = mk('instrument', 'P,x\nA-01,1\nb-01,2\nD-01,3\n');
    const c = compareReports(a, b, 'pipeline') as Comparison;
    expect(keys(c.onlyA)).toEqual(['B-01', 'C-01']);
    expect(c.onlyA[0].hint).toBe('case');
    expect(c.onlyA[1].hint).toBeUndefined();
    expect(keys(c.onlyB)).toEqual(['b-01', 'D-01']);
    expect(c.common).toBe(1);
  });

  it('counts rows per key', () => {
    const a = mk('pipeline', 'P\nA\n');
    const b = mk('instrument', 'P\nX\nX\nX\n');
    expect((compareReports(a, b, 'pipeline') as Comparison).onlyB[0]).toMatchObject({ rowCount: 3, excelRows: [2, 3, 4] });
  });

  it('missing key column -> not comparable, with a note', () => {
    const a = mk('pipeline', 'P\nA\n');
    const b = { ...mk('instrument', 'P\nA\n'), config: { ...mk('instrument', 'P\nA\n').config, keyColumns: { pipeline: null, piperun: null } } };
    expect(compareReports(a, b, 'pipeline')).toBeNull();
    const p = planComparisons({ pipeline: a, instrument: b });
    expect(p.comparisons).toEqual([]);
    expect(p.notes).toHaveLength(1);
  });

  it('no Pipeline report -> note, other pairs still compared', () => {
    const p = planComparisons({ piperun: R.piperun, support: R.support });
    expect(p.notes[0]).toContain('Pipeline');
    expect(p.comparisons.map((c) => c.id)).toEqual(['piperun-support-piperun']);
  });
});

describe('xlsx export', () => {
  it('keeps leading zeros and inch marks as text after a round trip', () => {
    const c = find('piperun-support-piperun');
    const bytes = buildXlsx([
      checkSheet(c, 'a'),
      { name: 'text', header: ['v'], rows: [['01'], ['D201ND'], ['3"-LNG-20001-9R1J-C'], ['0.50'], ['1E5'], ['=1+1']] },
    ]);
    const wb = XLSX.read(bytes, { type: 'array' });
    expect(wb.SheetNames).toEqual(['只在Piperun 無Support', 'text']);
    const ws = wb.Sheets['text'];
    const col = ['A2', 'A3', 'A4', 'A5', 'A6', 'A7'].map((a) => ws[a]);
    expect(col.map((x) => x.v)).toEqual(['01', 'D201ND', '3"-LNG-20001-9R1J-C', '0.50', '1E5', '=1+1']);
    expect(col.every((x) => x.t === 's')).toBe(true);
    const first = wb.Sheets['只在Piperun 無Support'];
    expect(first['B2'].v).toBe('3"-LNG-20001-9R1J-C');
    expect(first['A2'].v).toBe('2000A-LNG-20001-02');
  });

  it('sheet names are cut to 31 chars, cleaned and kept unique', () => {
    const long = 'x'.repeat(40);
    const wb = XLSX.read(buildXlsx([
      { name: long, header: ['a'], rows: [] }, { name: long, header: ['a'], rows: [] }, { name: 'a/b:c', header: ['a'], rows: [] },
    ]), { type: 'array' });
    expect(wb.SheetNames.every((n) => n.length <= 31)).toBe(true);
    expect(new Set(wb.SheetNames).size).toBe(3);
    expect(wb.SheetNames[2]).toBe('a_b_c');
  });

  it('check sheet has the documented columns and an ASCII file name', () => {
    const c = find('pipeline-piperun-pipeline');
    const s = checkSheet(c, 'b');
    expect(s.header).toEqual(['Pipeline', '所在報表', '該報表列數', 'Excel 列號', '提示']);
    expect(s.rows).toEqual([['2000A-VT-D201ND-01', 'Piperun', '1', '7', '']]);
    expect(checkFileName(c, 'b')).toBe('join-check_only-Piperun_not-in-Pipeline.xlsx');
    expect(checkFileName(find('piperun-support-piperun'), 'a')).toBe('join-check_only-Piperun_not-in-Support_by-piperun.xlsx');
  });
});
