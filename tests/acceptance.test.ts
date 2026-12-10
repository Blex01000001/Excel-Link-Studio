// The acceptance criteria from the specification, checked end to end through the worker protocol
// with the real files in samples/ (read -> check -> join -> xlsx -> read back).
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import { formatCell } from '../src/core/aggregate/funcs';
import type { JoinPlan, ReportConfig } from '../src/core/types';
import type { WorkerRequest, WorkerResponse } from '../src/worker/protocol';

const sent: WorkerResponse[] = [];
let handler: (e: { data: WorkerRequest }) => void;
const call = <T extends WorkerResponse['type']>(req: WorkerRequest, type: T): Extract<WorkerResponse, { type: T }> => {
  sent.length = 0;
  handler({ data: req });
  const res = sent.find((m) => m.type === type);
  if (!res) throw new Error(`no ${type} response: ${JSON.stringify(sent)}`);
  return res as Extract<WorkerResponse, { type: T }>;
};

const FILES = ['Pipeline', 'Piperun', 'Pipe_Part_Length', 'Instrument', 'Piping_Support'];
const configs: Record<number, ReportConfig> = {};

const plan = (base: JoinPlan['base']): JoinPlan => ({
  base,
  outputs: [
    { id: 'key', source: base.report, column: base.report === 'piperun' ? 'Piperun' : 'Pipeline', label: 'Key', agg: 'none' },
    { id: 'desc', source: 'pipeline', column: 'Description', label: 'Sheet', agg: 'none' },
    { id: 'sup', source: 'support', column: 'SupportOid', label: '支撐數', agg: 'count' },
    { id: 'len', source: 'pipepart', column: 'LENGTH(Pipe Part)', label: '管長', agg: 'sum', unitColumn: 'LENGTH_UNIT' },
  ],
});

/** Run the join and the xlsx export; return the rows read back from the exported file. */
function exported(p: JoinPlan) {
  const r = call({ type: 'exportJoin', token: 1, plan: p, configs, rowOrder: null, fileName: 'x.xlsx' }, 'exportJoin');
  if (!r.ok) throw new Error(r.errors.join());
  const ws = XLSX.read(r.bytes, { type: 'array', cellNF: true }).Sheets['結果'];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true }).slice(1);
  const byKey = (k: string) => {
    const i = rows.findIndex((x) => x[0] === k);
    return { row: rows[i], cell: (col: string) => ws[`${col}${i + 2}`] as XLSX.CellObject };
  };
  return { rows, ws, byKey };
}

beforeAll(async () => {
  (globalThis as unknown as { self: unknown }).self = { postMessage: (m: WorkerResponse) => sent.push(m) };
  await import('../src/worker/engine.worker');
  handler = (globalThis as unknown as { self: { onmessage: typeof handler } }).self.onmessage;
  FILES.forEach((f, i) => {
    const bytes = readFileSync(`samples/${f}_Report_sample.csv`);
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    configs[i + 1] = call({ type: 'readCsv', fileId: i + 1, name: f, buffer, encoding: 'auto' }, 'readCsv').summary.guess;
  });
});

describe('驗證 1：串接檢查', () => {
  const check = () => call({ type: 'check', token: 1, configs }, 'check');
  const keys = (id: string, side: 'previewA' | 'previewB') =>
    check().comparisons.find((c) => c.id === id)![side].map((i) => i.parts.join(' | '));

  it('2000A-VT-D201ND-01 只在 Piperun', () => {
    expect(keys('pipeline-piperun-pipeline', 'previewB')).toContain('2000A-VT-D201ND-01');
  });
  it('3000A-SW-30001-01 只在 Support', () => {
    expect(keys('pipeline-support-pipeline', 'previewB')).toContain('3000A-SW-30001-01');
  });
  it('1000A-N-10002-01 只在 Pipeline', () => {
    expect(keys('pipeline-piperun-pipeline', 'previewA')).toContain('1000A-N-10002-01');
  });
});

describe('驗證 2：以 Pipeline 為基準', () => {
  let lng: ReturnType<ReturnType<typeof exported>['byKey']>;
  beforeAll(() => { lng = exported(plan({ report: 'pipeline', level: 'pipeline' })).byKey('2000A-LNG-20001-01'); });
  it('支撐數為 3', () => expect(lng.row[2]).toBe(3));
  it('管長加總為 9100 MM', () => {
    expect(lng.row[3]).toBe(9100);
    expect(XLSX.SSF.format(lng.cell('D').z as string, 9100)).toBe('9100 MM');
    expect(formatCell(9100, 'MM')).toBe('9100 MM');
  });
});

describe('驗證 3：以 Piperun 為基準', () => {
  let x: ReturnType<typeof exported>;
  beforeAll(() => { x = exported(plan({ report: 'piperun', level: 'piperun' })); });
  it('3" 那段支撐數為 2、1" 那段為 1', () => {
    expect(x.byKey('3"-LNG-20001-9R1J-C').row[2]).toBe(2);
    expect(x.byKey('1"-LNG-20001-9R1J-C').row[2]).toBe(1);
  });
  it('(Pipeline, Piperun) 複合鍵：-02 的 3" 不會繼承 -01 的支撐', () => {
    const rows = x.rows.filter((r) => r[0] === '3"-LNG-20001-9R1J-C');
    expect(rows.map((r) => r[2])).toEqual([2, 0]);
  });
});

describe('驗證 4：前導零與英吋符號匯出後完整保留', () => {
  let x: ReturnType<typeof exported>, y: ReturnType<typeof exported>;
  beforeAll(() => {
    x = exported(plan({ report: 'piperun', level: 'piperun' }));
    y = exported(plan({ report: 'pipeline', level: 'pipeline' }));
  });
  it('英吋符號：儲存格是文字、內容不變', () => {
    expect(x.byKey('3"-LNG-20001-9R1J-C').cell('A')).toMatchObject({ t: 's', v: '3"-LNG-20001-9R1J-C' });
    expect(x.byKey('1"-LNG-20001-9R1J-C').cell('A')).toMatchObject({ t: 's', v: '1"-LNG-20001-9R1J-C' });
  });
  it('前導零：01、02 是文字，不是數字 1、2', () => {
    expect(y.byKey('2000A-LNG-20001-01').cell('B')).toMatchObject({ t: 's', v: '01' });
    expect(y.byKey('2000A-LNG-20001-02').cell('B')).toMatchObject({ t: 's', v: '02' });
  });
  it('英數混合：D201ND 原樣保留', () => {
    expect(x.byKey('2"-VT-D201ND-1R1J-N').row[0]).toBe('2"-VT-D201ND-1R1J-N');
  });
});

describe('設定檔重複使用', () => {
  it('同一份設定匯出兩次，結果一致', () => {
    const a = exported(plan({ report: 'pipeline', level: 'pipeline' })).rows;
    const b = exported(JSON.parse(JSON.stringify(plan({ report: 'pipeline', level: 'pipeline' })))).rows;
    expect(b).toEqual(a);
  });
});
