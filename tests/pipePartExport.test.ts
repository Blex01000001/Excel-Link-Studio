import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import type { ReportConfig } from '../src/core/types';
import type { WorkerRequest, WorkerResponse } from '../src/worker/protocol';

// Goes through the worker protocol, on the fake samples plus a few fake rows.
const sent: WorkerResponse[] = [];
let handler: (e: { data: WorkerRequest }) => void;
const call = <T extends WorkerResponse['type']>(req: WorkerRequest, type: T): Extract<WorkerResponse, { type: T }> => {
  sent.length = 0;
  handler({ data: req });
  const res = sent.find((m) => m.type === type);
  if (!res) throw new Error(`no ${type} response: ${JSON.stringify(sent)}`);
  return res as Extract<WorkerResponse, { type: T }>;
};

const sample = (f: string) => readFileSync(`samples/${f}_Report_sample.csv`, 'utf8').trimEnd();
const load = (fileId: number, text: string): ReportConfig =>
  call({ type: 'readCsv', fileId, name: `f${fileId}`, buffer: new TextEncoder().encode(text).buffer as ArrayBuffer, encoding: 'auto' }, 'readCsv').summary.guess;

const SECOND_3IN_RUN = '\nLNG,2000A-LNG-20001-01,LNG,20001,01,"3""-LNG-20001-9R1J-C2",9R1J,3,,C,120,a,b\n';
const EXTRA_PARTS = '\n2000A-LNG-20001-01,LNG,9R1J,8,500,MM,007,,,' + // no such NPD
  '\n,LNG,9R1J,,500,MM,X,,,' + // blank Pipeline and NPD
  '\n9999A-X-1-01,LNG,9R1J,3,0050,MM,X,,,\n'; // Pipeline not in the Piperun report

const exportSheets = (configs: Record<number, ReportConfig>) => {
  const r = call({ type: 'exportPipePart', token: 9, configs, fileName: 'x.xlsx' }, 'exportPipePart');
  if (!r.ok) throw new Error(r.errors.join());
  const wb = XLSX.read(r.bytes, { type: 'array' });
  return { wb, rows: (n: string) => XLSX.utils.sheet_to_json<(string | number)[]>(wb.Sheets[n], { header: 1, defval: '' }) };
};

beforeAll(async () => {
  (globalThis as unknown as { self: unknown }).self = { postMessage: (m: WorkerResponse) => sent.push(m) };
  await import('../src/worker/engine.worker');
  handler = (globalThis as unknown as { self: { onmessage: typeof handler } }).self.onmessage;
});

describe('Pipe Part match detail export', () => {
  let configs: Record<number, ReportConfig>;
  beforeAll(() => {
    configs = { 1: load(1, sample('Piperun') + SECOND_3IN_RUN), 2: load(2, sample('Pipe_Part_Length') + EXTRA_PARTS) };
  });

  it('the check reports the counts', () => {
    expect(call({ type: 'check', token: 1, configs }, 'check').pipePart).toEqual({ matched: 5, ambiguous: 2, unmatched: 3 });
  });

  it('lists each ambiguous row once, with its candidates and original columns', () => {
    const { wb, rows } = exportSheets(configs);
    expect(wb.SheetNames).toEqual(['無法唯一對應', '找不到對應']);
    const [header, ...body] = rows('無法唯一對應');
    expect(header.slice(0, 11)).toEqual([
      'Pipe Part Excel 列號', '候選段數', '候選 Piperun', '候選 Piperun Excel 列號',
      'LINE NO.', 'FLUID_CODE', 'CLASS', 'NPD', 'LENGTH(Pipe Part)', 'LENGTH_UNIT', 'IDENT_CODE',
    ]);
    const cand = '3"-LNG-20001-9R1J-C, 3"-LNG-20001-9R1J-C2';
    expect(body.map((r) => r.slice(0, 9))).toEqual([
      [4, 2, cand, '3, 8', '2000A-LNG-20001-01', 'LNG', '9R1J', '3', '6000'],
      [5, 2, cand, '3, 8', '2000A-LNG-20001-01', 'LNG', '9R1J', '3', '2400'],
    ]);
  });

  it('lists rows that fit none with the reason; leading zeros stay text', () => {
    const { wb, rows } = exportSheets(configs);
    const body = rows('找不到對應').slice(1);
    expect(body.map((r) => r.slice(0, 2))).toEqual([
      [9, '這條 Pipeline 沒有相同 NPD + CLASS 的 Piperun'],
      [10, 'Pipeline、NPD 空白'],
      [11, 'Piperun 報表沒有這條 Pipeline'],
    ]);
    const ws = wb.Sheets['找不到對應'];
    expect(ws['I2']).toMatchObject({ t: 's', v: '007' });
    expect(ws['G4']).toMatchObject({ t: 's', v: '0050' });
  });

  it('agrees with the notes of the join', () => {
    const plan = { base: { report: 'piperun' as const, level: 'piperun' as const }, outputs: [{ id: 'n', source: 'pipepart' as const, column: 'NPD', label: 'n', agg: 'count' as const }] };
    const r = call({ type: 'join', token: 2, plan, configs }, 'join');
    if (!r.ok) throw new Error(r.errors.join());
    expect(r.notes[0]).toMatch(/^3 列/);
    expect(r.notes[1]).toMatch(/^2 列/);
  });

  it('a run repeated in the Piperun report is still one candidate', () => {
    const twice = sample('Piperun') + '\n' + sample('Piperun').split('\n')[2] + '\n';
    const c = { 3: load(3, twice), 4: load(4, sample('Pipe_Part_Length')) };
    expect(call({ type: 'check', token: 3, configs: c }, 'check').pipePart).toEqual({ matched: 7, ambiguous: 0, unmatched: 0 });
  });

  it('missing report or column comes back as an error', () => {
    expect(call({ type: 'exportPipePart', token: 5, configs: { 1: configs[1] }, fileName: 'x' }, 'exportPipePart').ok).toBe(false);
    expect(call({ type: 'check', token: 5, configs: { 1: configs[1] } }, 'check').pipePart).toBeNull();
    const noNpd = { ...configs[2], matchColumns: { ...configs[2].matchColumns, npd: null } };
    expect(call({ type: 'check', token: 6, configs: { 1: configs[1], 2: noNpd } }, 'check').pipePart).toEqual({ error: 'Pipe Part 報表需指定 NPD、CLASS 欄才能對應 Piperun' });
  });

  it('an extreme number of candidates does not break the export', () => {
    const many = Array.from({ length: 3000 }, (_, i) => `LNG,2000A-LNG-20001-01,LNG,1,01,"3""-LNG-20001-9R1J-${i}",9R1J,3,,C,1,a,b`).join('\n');
    const c = { 5: load(5, sample('Piperun') + '\n' + many), 6: load(6, sample('Pipe_Part_Length')) };
    expect(exportSheets(c).rows('無法唯一對應')[1][1]).toBe(3001);
  });
});
