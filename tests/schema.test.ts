import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readCsv } from '../src/core/csv';
import { detectReportType } from '../src/core/schema/reportType';
import { guessConfig } from '../src/core/schema/keyGuess';
import { analyzeReport } from '../src/core/keys/analyze';
import { parseCsv } from '../src/core/csv/parse';
import type { ColumnInfo } from '../src/core/types';

const load = (f: string) => readCsv(new Uint8Array(readFileSync(`samples/${f}_Report_sample.csv`))).table;
const cols = (...names: string[]): ColumnInfo[] => names.map((n, i) => ({ index: i, name: n, originalName: n, autoNamed: false }));

const SAMPLES = [
  ['Pipeline', 'pipeline'], ['Piperun', 'piperun'], ['Pipe_Part_Length', 'pipepart'],
  ['Instrument', 'instrument'], ['Piping_Support', 'support'],
] as const;

describe('report type detection', () => {
  it.each(SAMPLES)('%s -> %s', (f, type) => {
    const t = load(f);
    const d = detectReportType(t.columns);
    expect(d.type).toBe(type);
    expect(d.ambiguous).toBe(false);
  });

  it('FLUID_CODE (Pipe Part) and FluidCode (Pipeline) do not confuse each other', () => {
    expect(detectReportType(cols('LINE NO.', 'FLUID_CODE', 'CLASS', 'NPD', 'LENGTH(Pipe Part)', 'LENGTH_UNIT', 'IDENT_CODE')).type).toBe('pipepart');
    expect(detectReportType(cols('Pipeline', 'FluidCode', 'SequenceNumber', 'Description')).type).toBe('pipeline');
  });

  it('unrelated columns -> unknown', () => {
    expect(detectReportType(cols('Foo', 'Bar')).type).toBe('unknown');
  });
});

describe('key guess', () => {
  it('maps the right key columns for every sample', () => {
    const g = (f: string, type: Parameters<typeof guessConfig>[0]) => guessConfig(type, load(f).columns);
    expect(g('Pipeline', 'pipeline').keyColumns).toEqual({ pipeline: 'Pipeline', piperun: null });
    expect(g('Piperun', 'piperun')).toMatchObject({
      keyColumns: { pipeline: 'Pipeline', piperun: 'Piperun' }, matchColumns: { npd: 'Npd', class: 'SpecName' },
    });
    expect(g('Pipe_Part_Length', 'pipepart')).toMatchObject({
      keyColumns: { pipeline: 'LINE NO.', piperun: null }, matchColumns: { npd: 'NPD', class: 'CLASS' },
    });
    expect(g('Instrument', 'instrument').keyColumns).toEqual({ pipeline: 'Pipeline', piperun: null });
    expect(g('Piping_Support', 'support').keyColumns).toEqual({ pipeline: 'LINE NO.', piperun: 'Piperun' });
  });
});

describe('relation to Pipeline (samples)', () => {
  const stats = (f: string, type: Parameters<typeof guessConfig>[0]) => {
    const t = load(f);
    return analyzeReport(t, guessConfig(type, t.columns));
  };

  it('Pipeline is the base, no duplicates', () => {
    const s = stats('Pipeline', 'pipeline');
    expect(s.relationToPipeline).toBe('base');
    expect(s.pipeline).toMatchObject({ distinct: 5, maxRowsPerKey: 1, blankRows: 0 });
    expect(s.warnings).toEqual([]);
  });

  it('Piperun is 1:N (2 runs under 2000A-LNG-20001-01); composite key unique', () => {
    const s = stats('Piperun', 'piperun');
    expect(s.relationToPipeline).toBe('1:N');
    expect(s.pipeline).toMatchObject({ distinct: 5, maxRowsPerKey: 2 });
    expect(s.piperun).toMatchObject({ distinct: 6, maxRowsPerKey: 1 });
    expect(s.warnings).toEqual([]);
  });

  it('Pipe Part and Instrument are 1:N', () => {
    expect(stats('Pipe_Part_Length', 'pipepart')).toMatchObject({ relationToPipeline: '1:N', pipeline: { distinct: 3, maxRowsPerKey: 4 } });
    expect(stats('Instrument', 'instrument')).toMatchObject({ relationToPipeline: '1:N', pipeline: { distinct: 2, maxRowsPerKey: 2 } });
  });

  it('Support is 1:N to Pipeline (3) and to Piperun (2 supports on the 3" run)', () => {
    const s = stats('Piping_Support', 'support');
    expect(s.relationToPipeline).toBe('1:N');
    expect(s.pipeline).toMatchObject({ distinct: 3, maxRowsPerKey: 3 });
    expect(s.piperun).toMatchObject({ distinct: 4, maxRowsPerKey: 2, relation: '1:N' });
  });
});

describe('analyzeReport edge cases', () => {
  const cfg = { type: 'instrument' as const, keyColumns: { pipeline: 'P', piperun: null }, matchColumns: { npd: null, class: null } };

  it('1:1 when every Pipeline appears once; blank keys counted and warned', () => {
    const s = analyzeReport(parseCsv('P,v\nA,1\nB,2\n,3\n'), cfg);
    expect(s.relationToPipeline).toBe('1:1');
    expect(s.pipeline).toMatchObject({ distinct: 2, blankRows: 1 });
    expect(s.warnings).toHaveLength(1);
  });

  it('surrounding spaces are ignored, case is not', () => {
    const s = analyzeReport(parseCsv('P,v\nA,1\n A ,2\na,3\n'), cfg);
    expect(s.pipeline).toMatchObject({ distinct: 2, maxRowsPerKey: 2 });
  });

  it('duplicate Pipeline in the Pipeline report is warned', () => {
    const s = analyzeReport(parseCsv('P,v\nA,1\nA,2\n'), { ...cfg, type: 'pipeline' });
    expect(s.warnings.some((w) => w.includes('重複'))).toBe(true);
  });

  it('no key column -> unknown relation', () => {
    const s = analyzeReport(parseCsv('P,v\nA,1\n'), { ...cfg, keyColumns: { pipeline: null, piperun: null } });
    expect(s.relationToPipeline).toBe('unknown');
  });
});
