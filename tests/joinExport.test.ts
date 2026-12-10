import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { parseCsv } from '../src/core/csv/parse';
import { detectReportType } from '../src/core/schema/reportType';
import { guessConfig } from '../src/core/schema/keyGuess';
import type { ReportInput } from '../src/core/join/check';
import { runJoin } from '../src/core/aggregate/plan';
import { joinSheets, noteLines } from '../src/core/export/joinExport';
import { buildXlsx, unitNumberFormat } from '../src/core/export/xlsx';
import type { JoinPlan, JoinResult } from '../src/core/types';

const input = (f: string): ReportInput => {
  const table = parseCsv(readFileSync(`samples/${f}_Report_sample.csv`, 'utf8'));
  const type = detectReportType(table.columns).type;
  return { type, table, config: guessConfig(type, table.columns) };
};
const reports = () => ({
  pipeline: input('Pipeline'), piperun: input('Piperun'), pipepart: input('Pipe_Part_Length'), support: input('Piping_Support'),
});

const pipelinePlan: JoinPlan = {
  base: { report: 'pipeline', level: 'pipeline' },
  outputs: [
    { id: 'p', source: 'pipeline', column: 'Pipeline', label: 'Pipeline', agg: 'none' },
    { id: 'd', source: 'pipeline', column: 'Description', label: 'Sheet', agg: 'none' },
    { id: 's', source: 'support', column: 'SupportOid', label: '支撐數', agg: 'count' },
    { id: 'l', source: 'pipepart', column: 'LENGTH(Pipe Part)', label: '管長', agg: 'sum', unitColumn: 'LENGTH_UNIT' },
    { id: 'r', source: 'piperun', column: 'Piperun', label: 'Piperuns', agg: 'distinctJoin' },
  ],
};
const result = (plan = pipelinePlan): JoinResult => {
  const r = runJoin(plan, reports());
  if (!r.ok) throw new Error(r.errors.join());
  return r.result;
};
const roundTrip = (bytes: Uint8Array) => XLSX.read(bytes, { type: 'array', cellNF: true, cellText: true });

describe('unit number format', () => {
  it('shows the unit after the number', () => {
    expect(XLSX.SSF.format(unitNumberFormat('MM', 9100), 9100)).toBe('9100 MM');
    expect(XLSX.SSF.format(unitNumberFormat('MM', 1550.5), 1550.5)).toBe('1550.5 MM');
    expect(XLSX.SSF.format(unitNumberFormat('in', 0.75), 0.75)).toBe('0.75 in');
    expect(XLSX.SSF.format(unitNumberFormat('MM', -12), -12)).toBe('-12 MM');
  });
  it('literal characters in a unit cannot break the format', () => {
    expect(XLSX.SSF.format(unitNumberFormat('m"2;0', 5), 5)).toBe('5 m"2;0');
  });
});

describe('result sheet', () => {
  const wb = roundTrip(buildXlsx(joinSheets(result(), pipelinePlan)));
  const ws = wb.Sheets['結果'];

  it('header is the output labels, rows follow the base order', () => {
    expect(XLSX.utils.sheet_to_json(ws, { header: 1, raw: true })[0]).toEqual(['Pipeline', 'Sheet', '支撐數', '管長', 'Piperuns']);
    expect(ws['A4'].v).toBe('2000A-LNG-20001-01');
  });

  it('2000A-LNG-20001-01: 3 supports (number) and 9100 MM (number shown with its unit)', () => {
    expect(ws['C4']).toMatchObject({ t: 'n', v: 3 });
    expect(ws['D4']).toMatchObject({ t: 'n', v: 9100 });
    expect(XLSX.SSF.format(ws['D4'].z as string, ws['D4'].v as number)).toBe('9100 MM');
  });

  it('leading zeros and inch marks survive as text', () => {
    expect(ws['B4']).toMatchObject({ t: 's', v: '01' });
    expect(ws['B5']).toMatchObject({ t: 's', v: '02' });
    expect(ws['E4']).toMatchObject({ t: 's', v: '3"-LNG-20001-9R1J-C, 1"-LNG-20001-9R1J-C' });
  });

  it('empty results are empty text, not 0', () => {
    expect(ws['D3']).toMatchObject({ t: 's', v: '' }); // N-10002-01 has no pipe parts
    expect(ws['C3']).toMatchObject({ t: 'n', v: 0 }); // but a support count of 0 is a real 0
  });

  it('no notes sheet when there is nothing to warn about', () => {
    expect(wb.SheetNames).toEqual(['結果']);
  });
});

describe('row order (filtered / sorted preview)', () => {
  it('exports only the given rows, in the given order; bad indexes are ignored', () => {
    const r = result();
    const wb = roundTrip(buildXlsx(joinSheets(r, pipelinePlan, [4, 2, 2, 99, -1, 1.5])));
    const ws = wb.Sheets['結果'];
    expect(XLSX.utils.sheet_to_json<string[]>(ws, { header: 1 }).slice(1).map((x) => x[0])).toEqual(['2000A-NG-20101-01', '2000A-LNG-20001-01']);
    // units follow their rows to the new positions
    expect(XLSX.SSF.format(ws['D2'].z as string, ws['D2'].v as number)).toBe('3000 MM');
    expect(XLSX.SSF.format(ws['D3'].z as string, ws['D3'].v as number)).toBe('9100 MM');
  });

  it('an empty selection gives a header-only sheet', () => {
    const wb = roundTrip(buildXlsx(joinSheets(result(), pipelinePlan, [])));
    expect(XLSX.utils.sheet_to_json(wb.Sheets['結果'], { header: 1 })).toEqual([['Pipeline', 'Sheet', '支撐數', '管長', 'Piperuns']]);
  });
});

describe('notes sheet', () => {
  it('lists ambiguous pipe parts and flag counts next to the data', () => {
    const rs = reports();
    rs.piperun = {
      ...rs.piperun,
      table: parseCsv(readFileSync('samples/Piperun_Report_sample.csv', 'utf8').trimEnd() +
        '\nLNG,2000A-LNG-20001-01,LNG,20001,01,"3""-LNG-20001-9R1J-C2",9R1J,3,,C,120,a,b\n'),
    };
    const plan: JoinPlan = {
      base: { report: 'piperun', level: 'piperun' },
      outputs: [
        { id: 'r', source: 'piperun', column: 'Piperun', label: 'Piperun', agg: 'none' },
        { id: 'l', source: 'pipepart', column: 'LENGTH(Pipe Part)', label: '管長', agg: 'sum', unitColumn: 'LENGTH_UNIT' },
      ],
    };
    const out = runJoin(plan, rs);
    if (!out.ok) throw new Error(out.errors.join());
    expect(noteLines(out.result)).toEqual([
      '2 列 Pipe Part 同時符合多段 Piperun，相關儲存格標示「無法唯一對應」',
      '欄位「管長」：2 格無法唯一對應',
    ]);
    const wb = roundTrip(buildXlsx(joinSheets(out.result, plan)));
    expect(wb.SheetNames).toEqual(['結果', '備註']);
    const rows = XLSX.utils.sheet_to_json<string[]>(wb.Sheets['備註'], { header: 1 });
    expect(rows[1]).toEqual(['基準', '每段 Piperun 一列（Piperun 報表）']);
    expect(rows[2]).toEqual(['輸出列數', '7']);
    expect(rows.slice(3).map((r) => r[0])).toEqual(['注意', '注意']);
    expect(wb.Sheets['結果']['B3']).toMatchObject({ t: 's', v: '無法唯一對應' }); // 3" run of -01
  });
});
