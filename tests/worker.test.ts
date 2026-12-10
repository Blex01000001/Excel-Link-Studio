import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import type { JoinPlan, ReportConfig } from '../src/core/types';
import type { WorkerRequest, WorkerResponse } from '../src/worker/protocol';

// Drive the worker's message handler directly: it only needs a global `self`.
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

beforeAll(async () => {
  (globalThis as unknown as { self: unknown }).self = { postMessage: (m: WorkerResponse) => sent.push(m) };
  await import('../src/worker/engine.worker');
  handler = (globalThis as unknown as { self: { onmessage: typeof handler } }).self.onmessage;
  FILES.forEach((f, i) => {
    const bytes = readFileSync(`samples/${f}_Report_sample.csv`);
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const r = call({ type: 'readCsv', fileId: i + 1, name: f, buffer, encoding: 'auto' }, 'readCsv');
    configs[i + 1] = r.summary.guess;
  });
});

describe('worker protocol', () => {
  it('guessed all five report types', () => {
    expect(Object.values(configs).map((c) => c.type)).toEqual(['pipeline', 'piperun', 'pipepart', 'instrument', 'support']);
  });

  it('join with Pipeline as base: 2000A-LNG-20001-01 has 3 supports and 9100 MM', () => {
    const plan: JoinPlan = {
      base: { report: 'pipeline', level: 'pipeline' },
      outputs: [
        { id: 'p', source: 'pipeline', column: 'Pipeline', label: 'Pipeline', agg: 'none' },
        { id: 's', source: 'support', column: 'SupportOid', label: '支撐數', agg: 'count' },
        { id: 'l', source: 'pipepart', column: 'LENGTH(Pipe Part)', label: '管長', agg: 'sum', unitColumn: 'LENGTH_UNIT' },
      ],
    };
    const r = call({ type: 'join', token: 1, plan, configs }, 'join');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rowCount).toBe(5);
    expect(r.previewRows[2]).toEqual(['2000A-LNG-20001-01', 3, 9100]);
    expect(r.previewMeta).toContainEqual({ row: 2, col: 2, unit: 'MM' });
    expect(r.columns.map((c) => c.label)).toEqual(['Pipeline', '支撐數', '管長']);
  });

  it('join with Piperun as base: 3" has 2 supports, 1" has 1', () => {
    const plan: JoinPlan = {
      base: { report: 'piperun', level: 'piperun' },
      outputs: [
        { id: 'r', source: 'piperun', column: 'Piperun', label: 'Piperun', agg: 'none' },
        { id: 's', source: 'support', column: 'SupportOid', label: '支撐數', agg: 'count' },
      ],
    };
    const r = call({ type: 'join', token: 2, plan, configs }, 'join');
    if (!r.ok) throw new Error(r.errors.join());
    expect(r.previewRows.slice(1, 3)).toEqual([['3"-LNG-20001-9R1J-C', 2], ['1"-LNG-20001-9R1J-C', 1]]);
  });

  it('a bad plan comes back as errors, with the same token', () => {
    const plan: JoinPlan = { base: { report: 'piperun', level: 'piperun' }, outputs: [{ id: 'i', source: 'instrument', column: 'Instrument_Tag', label: 'x', agg: 'count' }] };
    const r = call({ type: 'join', token: 3, plan, configs }, 'join');
    expect(r).toMatchObject({ ok: false, token: 3 });
  });

  it('the join check still works after the refactor', () => {
    const r = call({ type: 'check', token: 4, configs }, 'check');
    expect(r.comparisons).toHaveLength(5);
    expect(r.notes).toEqual([]);
  });
});
