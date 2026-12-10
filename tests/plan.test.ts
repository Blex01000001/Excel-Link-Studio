import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readCsv } from '../src/core/csv';
import { detectReportType } from '../src/core/schema/reportType';
import { guessConfig } from '../src/core/schema/keyGuess';
import { analyzeReport } from '../src/core/keys/analyze';
import { multiplicity } from '../src/core/aggregate/options';
import {
  addOutput, baseProblem, BASE_CHOICES, duplicateLabels, emptyPlan, moveOutput, normalize, outputProblem,
  removeColumn, removeOutput, setAgg, setBase, setLabel, setUnit, toJoinPlan, type ReportView,
} from '../src/ui/plan';

const views = (): ReportView[] =>
  ['Pipeline', 'Piperun', 'Pipe_Part_Length', 'Instrument', 'Piping_Support'].map((f) => {
    const table = readCsv(new Uint8Array(readFileSync(`samples/${f}_Report_sample.csv`))).table;
    const type = detectReportType(table.columns).type;
    const config = guessConfig(type, table.columns);
    return { type, fileName: f, columns: table.columns, config, stats: analyzeReport(table, config) };
  });
const [PIPELINE, PIPERUN] = BASE_CHOICES.map((c) => c.base);
const names = (s: ReturnType<typeof emptyPlan>) => s.outputs.map((o) => `${o.source}.${o.column}:${o.agg}`);

describe('multiplicity', () => {
  const v = views();
  const st = (t: string) => v.find((x) => x.type === t)!.stats;
  it('Pipeline base: Pipeline report is one, the rest are many', () => {
    expect(multiplicity('pipeline', PIPELINE, st('pipeline'))).toEqual({ kind: 'one' });
    for (const t of ['piperun', 'pipepart', 'instrument', 'support'] as const) expect(multiplicity(t, PIPELINE, st(t)).kind).toBe('many');
  });
  it('Piperun base', () => {
    expect(multiplicity('piperun', PIPERUN, st('piperun'))).toEqual({ kind: 'one' }); // composite key is unique
    expect(multiplicity('pipeline', PIPERUN, st('pipeline'))).toEqual({ kind: 'one' }); // parent row
    expect(multiplicity('support', PIPERUN, st('support')).kind).toBe('many');
    expect(multiplicity('pipepart', PIPERUN, st('pipepart')).kind).toBe('many');
    expect(multiplicity('instrument', PIPERUN, st('instrument'))).toMatchObject({ kind: 'unavailable' });
  });
  it('Pipe Part needs the Piperun report as base', () => {
    expect(multiplicity('pipepart', { report: 'support', level: 'piperun' }, st('pipepart'))).toMatchObject({ kind: 'unavailable' });
  });
});

describe('base choice', () => {
  it('both bases usable with the samples; missing report explained', () => {
    const v = views();
    expect(BASE_CHOICES.map((c) => baseProblem(c.base, v))).toEqual([null, null]);
    expect(baseProblem(PIPELINE, v.filter((x) => x.type !== 'pipeline'))).toBe('尚未載入此報表');
  });
  it('first selection adds the key columns', () => {
    const v = views();
    expect(names(setBase(emptyPlan(), v, PIPELINE))).toEqual(['pipeline.Pipeline:none']);
    expect(names(setBase(emptyPlan(), v, PIPERUN))).toEqual(['piperun.Pipeline:none', 'piperun.Piperun:none']);
  });
  it('an existing list is kept when the base changes, aggregations are fixed up', () => {
    const v = views();
    let s = setBase(emptyPlan(), v, PIPELINE);
    s = addOutput(s, v, 'piperun', 'Piperun'); // many under Pipeline -> distinctJoin
    expect(s.outputs[1]).toMatchObject({ agg: 'distinctJoin', label: 'Piperun（不重複值串接）' });
    s = setBase(s, v, PIPERUN); // under Piperun the same column is one -> plain value
    expect(s.outputs.map((o) => o.agg)).toEqual(['none', 'none']);
    expect(s.outputs[1].label).toBe('Piperun');
    s = setBase(s, v, PIPELINE);
    expect(s.outputs.map((o) => o.agg)).toEqual(['none', 'distinctJoin']);
  });
});

describe('editing outputs', () => {
  const v = views();
  const start = () => setBase(emptyPlan(), v, PIPELINE);

  it('adds with default aggregation and label; unavailable columns are refused', () => {
    let s = addOutput(start(), v, 'support', 'SupportOid');
    expect(s.outputs[1]).toMatchObject({ id: 'o2', source: 'support', column: 'SupportOid', agg: 'distinctJoin', label: 'SupportOid（不重複值串接）' });
    const p = setBase(emptyPlan(), v, PIPERUN);
    expect(addOutput(p, v, 'instrument', 'Instrument_Tag')).toBe(p);
    expect(addOutput(emptyPlan(), v, 'support', 'SupportOid').outputs).toEqual([]); // no base yet
  });

  it('the same column can be added twice with different aggregations', () => {
    let s = addOutput(addOutput(start(), v, 'support', 'SupportOid'), v, 'support', 'SupportOid');
    s = setAgg(s, v, 'o2', 'count');
    expect(s.outputs.slice(1).map((o) => [o.id, o.agg, o.label])).toEqual([
      ['o2', 'count', 'SupportOid（計數）'], ['o3', 'distinctJoin', 'SupportOid（不重複值串接）'],
    ]);
    expect(removeColumn(s, 'support', 'SupportOid').outputs).toHaveLength(1);
  });

  it('typed labels survive an aggregation change; clearing restores the default', () => {
    let s = addOutput(start(), v, 'support', 'SupportOid');
    s = setLabel(s, 'o2', '支撐數');
    s = setAgg(s, v, 'o2', 'count');
    expect(s.outputs[1]).toMatchObject({ label: '支撐數', agg: 'count', labelEdited: true });
    s = setLabel(s, 'o2', '  ');
    expect(s.outputs[1]).toMatchObject({ label: 'SupportOid（計數）', labelEdited: false });
  });

  it('sum guesses the unit column; the user can change or clear it; leaving sum drops it', () => {
    let s = addOutput(start(), v, 'pipepart', 'LENGTH(Pipe Part)');
    s = setAgg(s, v, 'o2', 'sum');
    expect(s.outputs[1].unitColumn).toBe('LENGTH_UNIT');
    s = setUnit(s, 'o2', null);
    s = setAgg(s, v, 'o2', 'max');
    expect(s.outputs[1].unitColumn).toBeNull(); // explicit "no unit" is remembered
    s = setAgg(s, v, 'o2', 'count');
    expect(s.outputs[1]).not.toHaveProperty('unitColumn');
  });

  it('moves and removes', () => {
    let s = start();
    for (const c of ['Piperun', 'SequenceNumber']) s = addOutput(s, v, 'piperun', c);
    expect(s.outputs.map((o) => o.id)).toEqual(['o1', 'o2', 'o3']);
    expect(moveOutput(s, 'o3', 0).outputs.map((o) => o.id)).toEqual(['o3', 'o1', 'o2']);
    expect(moveOutput(s, 'o1', 2).outputs.map((o) => o.id)).toEqual(['o2', 'o3', 'o1']);
    expect(moveOutput(s, 'o1', 99).outputs.map((o) => o.id)).toEqual(['o2', 'o3', 'o1']);
    expect(moveOutput(s, 'zz', 0)).toBe(s);
    expect(removeOutput(s, 'o2').outputs.map((o) => o.id)).toEqual(['o1', 'o3']);
  });

  it('reports duplicate labels', () => {
    let s = start();
    s = addOutput(s, v, 'pipeline', 'Pipeline');
    expect(duplicateLabels(s)).toEqual(['Pipeline']);
  });
});

describe('problems and plan export', () => {
  const v = views();
  it('flags outputs whose source disappeared or no longer fits', () => {
    let s = addOutput(setBase(emptyPlan(), v, PIPELINE), v, 'instrument', 'Instrument_Tag');
    const o = s.outputs[1];
    expect(outputProblem(o, s.base, v)).toBeNull();
    expect(outputProblem(o, s.base, v.filter((x) => x.type !== 'instrument'))).toBe('來源報表未載入');
    expect(outputProblem(o, PIPERUN, v)).toContain('Instrument');
    expect(outputProblem({ ...o, column: 'Nope' }, s.base, v)).toContain('Nope');
    expect(outputProblem(o, null, v)).toBe('尚未選擇基準報表');
    s = normalize(s, v);
    expect(s.outputs[1].agg).toBe('distinctJoin');
  });

  it('toJoinPlan drops UI-only fields', () => {
    const s = addOutput(setBase(emptyPlan(), v, PIPELINE), v, 'support', 'SupportOid');
    const plan = toJoinPlan(s)!;
    expect(plan.base).toEqual(PIPELINE);
    expect(plan.outputs[1]).not.toHaveProperty('labelEdited');
    expect(plan.outputs[1]).toMatchObject({ id: 'o2', source: 'support', column: 'SupportOid', label: 'SupportOid（不重複值串接）', agg: 'distinctJoin' });
    expect(toJoinPlan(emptyPlan())).toBeNull();
  });
});

describe('settings conversion and separator', () => {
  const v = views();
  it('plan -> settings -> plan keeps everything; saved labels count as typed', async () => {
    const { planToSettings, planFromSettings, setSeparator } = await import('../src/ui/plan');
    let s = setBase(emptyPlan(), v, PIPELINE);
    s = addOutput(s, v, 'support', 'SupportOid');
    s = setAgg(s, v, 'o2', 'count');
    s = setSeparator(s, ' / ');
    const saved = planToSettings(s);
    expect(saved.separator).toBe(' / ');
    expect(saved.outputs[1]).not.toHaveProperty('labelEdited');
    const back = planFromSettings(JSON.parse(JSON.stringify(saved)));
    expect(back.base).toEqual(PIPELINE);
    expect(back.outputs.map((o) => [o.id, o.agg, o.label, o.labelEdited])).toEqual([
      ['o1', 'none', 'Pipeline', true], ['o2', 'count', 'SupportOid（計數）', true],
    ]);
    expect(back.separator).toBe(' / ');
    // new ids never collide with loaded ones
    expect(addOutput(back, v, 'piperun', 'Piperun').outputs[2].id).toBe('o3');
  });
  it('foreign ids still give a safe next id; an empty separator removes the setting', async () => {
    const { planFromSettings, setSeparator } = await import('../src/ui/plan');
    const p = planFromSettings({ base: PIPELINE, outputs: [{ id: 'abc', source: 'pipeline', column: 'Pipeline', label: 'P', agg: 'none' }] });
    expect(p.outputs.some((o) => o.id === `o${p.nextId}`)).toBe(false);
    expect(setSeparator({ ...p, separator: 'x' }, '')).not.toHaveProperty('separator');
    expect(toJoinPlan(setSeparator(p, '|'))?.separator).toBe('|');
  });
});
