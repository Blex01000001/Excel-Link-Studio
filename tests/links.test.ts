import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { linkRelations, runJoin } from '../src/core/aggregate/plan';
import { matchPipeParts } from '../src/core/aggregate/link';
import { multiplicity } from '../src/core/aggregate/options';
import { buildSettings, parseSettings } from '../src/core/config/settings';
import { parseCsv } from '../src/core/csv/parse';
import { checkSheet } from '../src/core/export/checkExport';
import { planComparisons, type ReportInput } from '../src/core/join/check';
import { autoPairs, LINK_PAIRS, setLink } from '../src/core/join/links';
import { guessConfig } from '../src/core/schema/keyGuess';
import { detectReportType } from '../src/core/schema/reportType';
import type { AggKind, JoinPlan, ReportLink, ReportType } from '../src/core/types';

const input = (text: string, forced?: ReportType): ReportInput => {
  const table = parseCsv(text);
  const type = forced ?? detectReportType(table.columns).type;
  return { type, table, config: guessConfig(type, table.columns) };
};
const sample = (f: string) => input(readFileSync(`samples/${f}_Report_sample.csv`, 'utf8'));
const R = {
  pipeline: sample('Pipeline'), piperun: sample('Piperun'), pipepart: sample('Pipe_Part_Length'),
  instrument: sample('Instrument'), support: sample('Piping_Support'),
};
const RUN: JoinPlan['base'] = { report: 'piperun', level: 'piperun' };
const LINE: JoinPlan['base'] = { report: 'pipeline', level: 'pipeline' };
const plan = (base: JoinPlan['base'], source: ReportType, column: string, agg: AggKind): JoinPlan => ({ base, outputs: [{ id: 'x', source, column, label: 'x', agg }] });
const values = (p: JoinPlan, reports: Partial<Record<ReportType, ReportInput>>, links: ReportLink[]) => {
  const r = runJoin(p, reports, links);
  if (!r.ok) throw new Error(r.errors.join());
  return r.result;
};

describe('user-chosen column pairs', () => {
  it('choosing the automatic columns by hand changes no result', () => {
    const links = LINK_PAIRS.map(([a, b]) => ({ a, b, pairs: autoPairs(a, b, R[a as keyof typeof R].config, R[b as keyof typeof R].config) })).filter((l) => l.pairs.length);
    for (const [base, sources] of [[LINE, ['piperun', 'pipepart', 'instrument', 'support']], [RUN, ['pipeline', 'pipepart', 'support']]] as const) {
      for (const s of sources) {
        const p = plan(base, s, R[s].table.columns[1].name, 'distinctJoin');
        expect(values(p, R, links).rows).toEqual(values(p, R, []).rows);
      }
    }
    const strip = (l: ReportLink[]) => planComparisons(R, l).comparisons.map(({ keyHeader: _, ...c }) => c);
    expect(strip(links)).toEqual(strip([]));
    expect(matchPipeParts(R.pipepart, R.piperun, links)).toEqual(matchPipeParts(R.pipepart, R.piperun));
  });

  it('links columns with names the tool does not know', () => {
    const a = input('管線,說明\nL1,x\nL2,y\n', 'pipeline');
    const b = input('編號,長度\nL1,5\nL1,6\nL3,7\n', 'instrument');
    a.config.keyColumns.pipeline = '管線';
    const links: ReportLink[] = [{ a: 'pipeline', b: 'instrument', pairs: [{ a: '管線', b: '編號' }] }];
    expect(values(plan(LINE, 'instrument', '長度', 'sum'), { pipeline: a, instrument: b }, links).rows).toEqual([[11], ['']]);
    const [c] = planComparisons({ pipeline: a, instrument: b }, links).comparisons;
    expect(c.keyHeader).toEqual(['管線 = 編號']);
    expect(checkSheet(c, 'b').rows[0].slice(0, 4)).toEqual(['L3', 'Instrument', '1', '4']);
  });

  it('makes Instrument usable with Piperun as base, and warns about repeated rows', () => {
    const p = plan(RUN, 'instrument', 'Instrument_Tag', 'count');
    expect(runJoin(p, R).ok).toBe(false);
    const runs = input('Pipeline,Piperun,SpecName,Npd\nL1,r1,A,3\nL1,r2,A,2\n');
    const inst = input('Pipeline,Instrument_Tag,NPD\nL1,T1,3\nL1,T2,2\nL1,T3,2\n', 'instrument');
    const reports = { piperun: runs, instrument: inst };
    const byLine = [{ a: 'piperun', b: 'instrument', pairs: [{ a: 'Pipeline', b: 'Pipeline' }] }] as ReportLink[];
    const wide = values(p, reports, byLine);
    expect(wide.rows).toEqual([[3], [3]]);
    expect(wide.notes[0]).toContain('重複計入');
    const both = setLink(byLine, 'piperun', 'instrument', [{ a: 'Pipeline', b: 'Pipeline' }, { a: 'Npd', b: 'NPD' }]);
    expect(values(p, reports, both)).toMatchObject({ rows: [[1], [2]], notes: [] });
    expect(planComparisons(reports, both).comparisons.map((c) => c.id)).toEqual(['piperun-instrument-piperun']);
    expect(multiplicity('instrument', RUN, null, linkRelations(RUN, reports, both).instrument)).toEqual({ kind: 'many' });
    expect(multiplicity('instrument', RUN, null).kind).toBe('unavailable');
  });

  it('Pipe Part keeps the "fits several Piperuns" rule with chosen columns', () => {
    const links: ReportLink[] = [{ a: 'piperun', b: 'pipepart', pairs: [{ a: 'Pipeline', b: 'LINE NO.' }] }];
    const m = matchPipeParts(R.pipepart, R.piperun, links);
    if (typeof m === 'string') throw new Error(m);
    expect(m.some((x) => x.candidates.length > 1)).toBe(true);
    const r = values(plan(RUN, 'pipepart', 'LENGTH(Pipe Part)', 'sum'), R, links);
    expect(r.flagCounts.x.ambiguous).toBeGreaterThan(0);
  });

  it('ignores half-filled pairs; no complete pair or a missing column is an error', () => {
    const p = plan(LINE, 'support', 'SupportOid', 'count');
    const link = (pairs: ReportLink['pairs']): ReportLink[] => [{ a: 'pipeline', b: 'support', pairs }];
    const ok = { a: 'Pipeline', b: 'LINE NO.' };
    expect(values(p, R, link([ok, { a: 'Description', b: '' }])).rows).toEqual(values(p, R, []).rows);
    expect(runJoin(p, R, link([{ a: 'Pipeline', b: '' }]))).toMatchObject({ ok: false, errors: [expect.stringContaining('尚未指定對應欄位')] });
    expect(runJoin(p, R, link([{ a: 'Pipeline', b: 'gone' }]))).toMatchObject({ ok: false, errors: [expect.stringContaining('gone')] });
    expect(linkRelations(LINE, R, link([])).support).toHaveProperty('error');
    expect(planComparisons(R, link([])).notes).toHaveLength(1);
  });

  it('is saved in the settings file; older files still load', () => {
    const links: ReportLink[] = [{ a: 'pipeline', b: 'support', pairs: [{ a: 'Pipeline', b: 'LINE NO.' }] }];
    const none = { base: null, outputs: [] };
    const read = (o: unknown) => parseSettings(JSON.stringify(o));
    expect(read(buildSettings([], none, links))).toMatchObject({ ok: true, settings: { links } });
    const old = read(buildSettings([], none));
    expect(old.ok && old.settings.links).toBeUndefined();
    expect(read({ ...buildSettings([], none), links: [{ a: 'support', b: 'pipeline', pairs: [] }] }).ok).toBe(false);
  });
});
