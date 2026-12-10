import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseCsv } from '../src/core/csv/parse';
import { detectReportType } from '../src/core/schema/reportType';
import { guessConfig } from '../src/core/schema/keyGuess';
import type { ReportInput } from '../src/core/join/check';
import { runJoin } from '../src/core/aggregate/plan';
import type { AggKind, JoinPlan, JoinResult, OutputColumn, ReportType } from '../src/core/types';

const fromText = (text: string): ReportInput => {
  const table = parseCsv(text);
  const type = detectReportType(table.columns).type;
  return { type, table, config: guessConfig(type, table.columns) };
};
const fromSample = (f: string) => fromText(readFileSync(`samples/${f}_Report_sample.csv`, 'utf8'));
const samples = () => ({
  pipeline: fromSample('Pipeline'), piperun: fromSample('Piperun'), pipepart: fromSample('Pipe_Part_Length'),
  instrument: fromSample('Instrument'), support: fromSample('Piping_Support'),
});

const out = (id: string, source: ReportType, column: string, agg: AggKind, unitColumn?: string): OutputColumn =>
  ({ id, source, column, label: id, agg, unitColumn: unitColumn ?? null });

const run = (plan: JoinPlan, reports: Partial<ReturnType<typeof samples>> = samples()): JoinResult => {
  const r = runJoin(plan, reports);
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r.result;
};
/** rows as { key -> { column id -> value } } */
const table = (res: JoinResult) =>
  Object.fromEntries(res.rows.map((r, i) => [res.keys[i].join(' | '), Object.fromEntries(res.columns.map((c, j) => [c.id, r[j]]))]));
const metaOf = (res: JoinResult, row: number, colId: string) => res.meta.find((m) => m.row === row && m.col === res.columns.findIndex((c) => c.id === colId));

describe('Pipeline as base (one row per pipeline)', () => {
  const plan: JoinPlan = {
    base: { report: 'pipeline', level: 'pipeline' },
    outputs: [
      out('pipeline', 'pipeline', 'Pipeline', 'none'),
      out('desc', 'pipeline', 'Description', 'none'),
      out('supports', 'support', 'SupportOid', 'count'),
      out('length', 'pipepart', 'LENGTH(Pipe Part)', 'sum', 'LENGTH_UNIT'),
      out('runs', 'piperun', 'Piperun', 'count'),
      out('runNames', 'piperun', 'Piperun', 'distinctJoin'),
      out('tags', 'instrument', 'Instrument_Tag', 'distinctJoin'),
      out('instruments', 'instrument', 'Instrument_Tag', 'count'),
    ],
  };
  const res = run(plan);
  const t = table(res);

  it('one row per pipeline, in file order', () => {
    expect(res.keys.map((k) => k[0])).toEqual([
      '1000A-N-10001-01', '1000A-N-10002-01', '2000A-LNG-20001-01', '2000A-LNG-20001-02', '2000A-NG-20101-01',
    ]);
  });

  it('2000A-LNG-20001-01: 3 supports and 9100 MM of pipe', () => {
    const row = t['2000A-LNG-20001-01'];
    expect(row.supports).toBe(3);
    expect(row.length).toBe(9100);
    expect(metaOf(res, 2, 'length')).toMatchObject({ unit: 'MM' });
    expect(row.runs).toBe(2);
    expect(row.runNames).toBe('3"-LNG-20001-9R1J-C, 1"-LNG-20001-9R1J-C');
  });

  it('other pipelines', () => {
    expect(t['1000A-N-10001-01']).toMatchObject({ supports: 1, length: 1550, runs: 1, instruments: 0, tags: '' });
    expect(t['1000A-N-10002-01']).toMatchObject({ supports: 0, length: '', runs: 0, runNames: '' });
    expect(t['2000A-LNG-20001-02']).toMatchObject({ supports: 0, length: '', runs: 1, instruments: 1, tags: 'PDT-2003' });
    expect(t['2000A-NG-20101-01']).toMatchObject({ supports: 0, length: 3000, instruments: 2, tags: 'PG-2001, TE-2002' });
  });

  it('keeps leading zeros', () => {
    expect(t['2000A-LNG-20001-01'].desc).toBe('01');
    expect(t['2000A-LNG-20001-02'].desc).toBe('02');
  });

  it('keys that exist only elsewhere (VT, SW) never become rows', () => {
    expect(Object.keys(t)).not.toContain('2000A-VT-D201ND-01');
    expect(Object.keys(t)).not.toContain('3000A-SW-30001-01');
  });
});

describe('Piperun as base (one row per run)', () => {
  const plan: JoinPlan = {
    base: { report: 'piperun', level: 'piperun' },
    outputs: [
      out('run', 'piperun', 'Piperun', 'none'),
      out('fluid', 'pipeline', 'FluidCode', 'none'),
      out('supports', 'support', 'SupportOid', 'count'),
      out('length', 'pipepart', 'LENGTH(Pipe Part)', 'sum', 'LENGTH_UNIT'),
    ],
  };
  const res = run(plan);
  const t = table(res);

  it('6 rows keyed by (Pipeline, Piperun)', () => {
    expect(res.keys).toHaveLength(6);
  });

  it('3" run has 2 supports, 1" run has 1', () => {
    expect(t['2000A-LNG-20001-01 | 3"-LNG-20001-9R1J-C'].supports).toBe(2);
    expect(t['2000A-LNG-20001-01 | 1"-LNG-20001-9R1J-C'].supports).toBe(1);
  });

  it('the same-named 3" run of -02 does not inherit the supports of -01', () => {
    expect(t['2000A-LNG-20001-02 | 3"-LNG-20001-9R1J-C'].supports).toBe(0);
  });

  it('Pipe Part lengths land on the right run via Pipeline + NPD + CLASS', () => {
    expect(t['2000A-LNG-20001-01 | 3"-LNG-20001-9R1J-C'].length).toBe(8400);
    expect(t['2000A-LNG-20001-01 | 1"-LNG-20001-9R1J-C'].length).toBe(700);
    expect(t['1000A-N-10001-01 | 2"-N-10001-1R1J-N'].length).toBe(1550);
    expect(t['2000A-LNG-20001-02 | 3"-LNG-20001-9R1J-C'].length).toBe('');
    expect(res.notes).toEqual([]); // every sample pipe part matched exactly one run
  });

  it('parent Pipeline columns are looked up; a run without a Pipeline row gets blank', () => {
    expect(t['2000A-NG-20101-01 | 4"-NG-20101-1R1J-C'].fluid).toBe('NG');
    expect(t['2000A-VT-D201ND-01 | 2"-VT-D201ND-1R1J-N'].fluid).toBe('');
  });

  it('Instrument has no Piperun, so it is refused at Piperun level', () => {
    const r = runJoin({ ...plan, outputs: [out('i', 'instrument', 'Instrument_Tag', 'count')] }, samples());
    expect(r).toEqual({ ok: false, errors: ['「Instrument」報表沒有 Piperun 欄，無法以 Piperun 為基準取值'] });
  });
});

describe('Pipe Part approximate match edge cases', () => {
  const piperunPlan = (): JoinPlan => ({
    base: { report: 'piperun', level: 'piperun' },
    outputs: [out('length', 'pipepart', 'LENGTH(Pipe Part)', 'sum', 'LENGTH_UNIT'), out('count', 'pipepart', 'IDENT_CODE', 'count')],
  });

  it('flags runs whose Pipeline + NPD + SpecName are shared as 無法唯一對應', () => {
    const rs = samples();
    // A second 3" 9R1J run under the same pipeline: pipe parts 3 / 9R1J now fit two runs.
    rs.piperun = fromText(readFileSync('samples/Piperun_Report_sample.csv', 'utf8').trimEnd() +
      '\nLNG,2000A-LNG-20001-01,LNG,20001,01,"3""-LNG-20001-9R1J-C2",9R1J,3,,C,120,DEMO\\user01,DEMO\\user01\n');
    const res = run(piperunPlan(), rs);
    const t = table(res);
    expect(t['2000A-LNG-20001-01 | 3"-LNG-20001-9R1J-C']).toEqual({ length: '無法唯一對應', count: '無法唯一對應' });
    expect(t['2000A-LNG-20001-01 | 3"-LNG-20001-9R1J-C2']).toEqual({ length: '無法唯一對應', count: '無法唯一對應' });
    expect(t['2000A-LNG-20001-01 | 1"-LNG-20001-9R1J-C'].length).toBe(700); // unaffected
    expect(res.flagCounts.length).toEqual({ ambiguous: 2 });
    expect(res.notes[0]).toContain('2 列 Pipe Part 同時符合多段 Piperun');
  });

  it('a shared Pipeline + NPD + SpecName without pipe parts is not flagged', () => {
    const rs = samples();
    rs.piperun = fromText(readFileSync('samples/Piperun_Report_sample.csv', 'utf8').trimEnd() +
      '\nVT,2000A-VT-D201ND-01,VT,D201ND,01,"2""-VT-D201ND-1R1J-N2",1R1J,2,,,0,a,b\n');
    const res = run(piperunPlan(), rs);
    expect(res.meta.some((m) => m.flag === 'ambiguous')).toBe(false);
  });

  it('pipe parts that fit no run are counted in a note, not silently dropped', () => {
    const rs = samples();
    rs.pipepart = fromText(readFileSync('samples/Pipe_Part_Length_Report_sample.csv', 'utf8').trimEnd() +
      '\n2000A-LNG-20001-01,LNG,9R1J,8,500,MM,X,,,\n,LNG,9R1J,3,500,MM,X,,,\n');
    const res = run(piperunPlan(), rs);
    expect(res.notes).toEqual(['2 列 Pipe Part 找不到相同 Pipeline + NPD + CLASS 的 Piperun，未計入']);
    expect(table(res)['2000A-LNG-20001-01 | 3"-LNG-20001-9R1J-C'].length).toBe(8400);
  });

  it('mixed units are flagged instead of added up', () => {
    const rs = samples();
    rs.pipepart = fromText(readFileSync('samples/Pipe_Part_Length_Report_sample.csv', 'utf8').replace('2400,MM', '2.4,M'));
    const res = run({ base: { report: 'pipeline', level: 'pipeline' }, outputs: [out('length', 'pipepart', 'LENGTH(Pipe Part)', 'sum', 'LENGTH_UNIT')] }, rs);
    expect(table(res)['2000A-LNG-20001-01'].length).toBe('單位不一致');
    expect(table(res)['1000A-N-10001-01'].length).toBe(1550);
    expect(res.flagCounts.length).toEqual({ mixedUnit: 1 });
  });
});

describe('plan validation', () => {
  it('reports every problem instead of a half-built table', () => {
    const r = runJoin({
      base: { report: 'pipeline', level: 'pipeline' },
      outputs: [out('a', 'support', 'Nope', 'count'), out('b', 'pipepart', 'LENGTH(Pipe Part)', 'sum', 'Nope2')],
    }, samples());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual([
      '欄位「a」：Piping Support 報表沒有「Nope」欄',
      '欄位「b」：找不到單位欄「Nope2」',
    ]);
  });
  it('missing base / no outputs / unloaded source', () => {
    expect(runJoin({ base: { report: 'pipeline', level: 'pipeline' }, outputs: [] }, {})).toMatchObject({ ok: false });
    const s = samples();
    delete (s as Partial<typeof s>).support;
    expect(runJoin({ base: { report: 'pipeline', level: 'pipeline' }, outputs: [out('a', 'support', 'Piperun', 'count')] }, s)).toMatchObject({ ok: false });
  });
  it('duplicate base keys collapse into one row; blank keys are skipped', () => {
    const p = fromText('Pipeline,FluidCode,SequenceNumber,Description\nA,x,1,01\nA,y,1,02\n,z,1,03\nB,w,2,04\n');
    const r = run({ base: { report: 'pipeline', level: 'pipeline' }, outputs: [out('d', 'pipeline', 'Description', 'first'), out('n', 'pipeline', 'Description', 'count')] }, { pipeline: p });
    expect(r.rows).toEqual([['01', 2], ['04', 1]]);
  });
});

describe('scale', () => {
  it('joins 50,000 supports and 20,000 pipe parts onto 5,000 pipelines / 10,000 runs quickly', () => {
    const pl = ['Pipeline,FluidCode,SequenceNumber,Description'];
    const pr = ['System,Pipeline,Fluid,Sequence,Desc(Sheet),Piperun,SpecName,Npd'];
    const su = ['CAT.,LINE NO.,CLASS,Support Type NO.,QTY,Piperun,SupportOid,Creator,NPD'];
    const pp = ['LINE NO.,FLUID_CODE,CLASS,NPD,LENGTH(Pipe Part),LENGTH_UNIT,IDENT_CODE'];
    for (let i = 0; i < 5000; i++) {
      pl.push(`L${i},N,${i},01`);
      for (const n of [1, 2]) pr.push(`N,L${i},N,${i},01,"${n}""-N-${i}",S1,${n}`);
    }
    for (let i = 0; i < 50000; i++) su.push(`A,L${i % 5000},S1,DS,1,"${(i % 2) + 1}""-N-${i % 5000}",{${i}},u,1`);
    for (let i = 0; i < 20000; i++) pp.push(`L${i % 5000},N,S1,${(i % 2) + 1},${100 + (i % 7)},MM,X`);
    const rs = { pipeline: fromText(pl.join('\n')), piperun: fromText(pr.join('\n')), support: fromText(su.join('\n')), pipepart: fromText(pp.join('\n')) };
    const t0 = performance.now();
    const res = run({
      base: { report: 'piperun', level: 'piperun' },
      outputs: [out('s', 'support', 'SupportOid', 'count'), out('l', 'pipepart', 'LENGTH(Pipe Part)', 'sum', 'LENGTH_UNIT'), out('f', 'pipeline', 'FluidCode', 'none')],
    }, rs);
    expect(performance.now() - t0).toBeLessThan(3000);
    expect(res.rows).toHaveLength(10000);
    // Every support / pipe part lands on exactly one run, so totals must be conserved.
    expect(res.rows.reduce((a, r) => a + (r[0] as number), 0)).toBe(50000);
    expect(res.rows.reduce((a, r) => a + (typeof r[1] === 'number' ? r[1] : 0), 0)).toBe(
      Array.from({ length: 20000 }, (_, i) => 100 + (i % 7)).reduce((a, b) => a + b, 0),
    );
    expect(res.rows[0][2]).toBe('N');
  });
});
