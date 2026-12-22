// Pure state helpers for step 3 (no DOM). All functions return new objects.
import { defaultAgg, defaultLabel, multiplicity, UNIT_AGGS } from '../core/aggregate/options';
import type { Settings } from '../core/config/settings';
import { guessUnitColumn } from '../core/schema/keyGuess';
import type { AggKind, ColumnInfo, JoinPlan, LinkRelation, OutputColumn, ReportConfig, ReportStats, ReportType } from '../core/types';

/** What step 3 knows about a loaded report (the first file of each type). */
export interface ReportView {
  type: ReportType;
  fileName: string;
  columns: ColumnInfo[];
  config: ReportConfig;
  stats: ReportStats | null;
  /** Per base report: result of the column pairs the user chose between this report and that base. */
  links?: Partial<Record<ReportType, LinkRelation>>;
}

export interface OutputItem extends OutputColumn {
  /** True once the user typed a label; the default label is then no longer updated. */
  labelEdited: boolean;
}

export type Base = JoinPlan['base'];

export interface PlanState {
  base: Base | null;
  outputs: OutputItem[];
  nextId: number;
  /** Separator for "distinct values joined"; undefined = default ', '. */
  separator?: string;
}

export const emptyPlan = (): PlanState => ({ base: null, outputs: [], nextId: 1 });

export const setSeparator = (s: PlanState, sep: string): PlanState => {
  const { separator: _old, ...rest } = s;
  return sep === '' ? rest : { ...rest, separator: sep };
};

/** The saveable part of the plan. */
export function planToSettings(s: PlanState): Settings['plan'] {
  return {
    base: s.base,
    outputs: s.outputs.map(({ labelEdited: _drop, ...o }) => o),
    ...(s.separator !== undefined ? { separator: s.separator } : {}),
  };
}

/** Rebuild the editable plan from a settings file; saved labels count as typed by the user. */
export function planFromSettings(p: Settings['plan']): PlanState {
  const nums = p.outputs.map((o) => Number(/^o(\d+)$/.exec(o.id)?.[1] ?? 0));
  return {
    base: p.base,
    outputs: p.outputs.map((o) => ({ ...o, labelEdited: true })),
    nextId: Math.max(0, ...nums) + 1, // ids that do not look like o<number> can never collide with new ones
    ...(p.separator !== undefined ? { separator: p.separator } : {}),
  };
}

export const BASE_CHOICES: { base: Base; label: string }[] = [
  { base: { report: 'pipeline', level: 'pipeline' }, label: '每條 Pipeline 一列（Pipeline 報表）' },
  { base: { report: 'piperun', level: 'piperun' }, label: '每段 Piperun 一列（Piperun 報表）' },
];

export const baseId = (b: Base): string => `${b.report}:${b.level}`;
const view = (views: ReportView[], t: ReportType) => views.find((v) => v.type === t);

/** null = usable; otherwise why not. */
export function baseProblem(b: Base, views: ReportView[]): string | null {
  const v = view(views, b.report);
  if (!v) return '尚未載入此報表';
  if (!v.config.keyColumns.pipeline) return '此報表尚未指定 Pipeline 鍵欄';
  if (b.level === 'piperun' && !v.config.keyColumns.piperun) return '此報表尚未指定 Piperun 鍵欄';
  return null;
}

/** Why an output cannot be built right now, or null. */
export function outputProblem(o: OutputColumn, base: Base | null, views: ReportView[]): string | null {
  if (!base) return '尚未選擇基準報表';
  const v = view(views, o.source);
  if (!v) return '來源報表未載入';
  if (!v.columns.some((c) => c.name === o.column)) return `報表中已沒有「${o.column}」欄`;
  if (o.unitColumn && !v.columns.some((c) => c.name === o.unitColumn)) return `找不到單位欄「${o.unitColumn}」`;
  const m = multiplicity(o.source, base, v.stats, v.links?.[base.report]);
  return m.kind === 'unavailable' ? m.reason : null;
}

function withAgg(item: OutputItem, agg: AggKind, columns: ColumnInfo[]): OutputItem {
  const next: OutputItem = { ...item, agg };
  if (!item.labelEdited) next.label = defaultLabel(item.column, agg);
  if (UNIT_AGGS.has(agg)) next.unitColumn = item.unitColumn === undefined ? guessUnitColumn(columns, item.column) : item.unitColumn;
  else delete next.unitColumn;
  return next;
}

export function addOutput(s: PlanState, views: ReportView[], source: ReportType, column: string): PlanState {
  const v = view(views, source);
  if (!s.base || !v) return s;
  const m = multiplicity(source, s.base, v.stats, v.links?.[s.base.report]);
  if (m.kind === 'unavailable') return s;
  const agg = defaultAgg(m);
  const item = withAgg(
    { id: `o${s.nextId}`, source, column, label: defaultLabel(column, agg), agg, labelEdited: false },
    agg,
    v.columns,
  );
  return { ...s, outputs: [...s.outputs, item], nextId: s.nextId + 1 };
}

export const removeOutput = (s: PlanState, id: string): PlanState => ({ ...s, outputs: s.outputs.filter((o) => o.id !== id) });

export const removeColumn = (s: PlanState, source: ReportType, column: string): PlanState => ({
  ...s,
  outputs: s.outputs.filter((o) => !(o.source === source && o.column === column)),
});

const mapItem = (s: PlanState, id: string, f: (o: OutputItem) => OutputItem): PlanState => ({
  ...s,
  outputs: s.outputs.map((o) => (o.id === id ? f(o) : o)),
});

export const setAgg = (s: PlanState, views: ReportView[], id: string, agg: AggKind): PlanState =>
  mapItem(s, id, (o) => withAgg(o, agg, view(views, o.source)?.columns ?? []));

/** An empty label goes back to the default. */
export const setLabel = (s: PlanState, id: string, label: string): PlanState =>
  mapItem(s, id, (o) => (label.trim() === '' ? { ...o, label: defaultLabel(o.column, o.agg), labelEdited: false } : { ...o, label, labelEdited: true }));

export const setUnit = (s: PlanState, id: string, unit: string | null): PlanState => mapItem(s, id, (o) => ({ ...o, unitColumn: unit }));

/** Move the output `id` so that it ends up at index `to` of the list. */
export function moveOutput(s: PlanState, id: string, to: number): PlanState {
  const from = s.outputs.findIndex((o) => o.id === id);
  if (from < 0) return s;
  const list = [...s.outputs];
  const [it] = list.splice(from, 1);
  list.splice(Math.max(0, Math.min(list.length, to)), 0, it);
  return { ...s, outputs: list };
}

/** After the base or the report statistics changed: fix aggregations that no longer fit. */
export function normalize(s: PlanState, views: ReportView[]): PlanState {
  if (!s.base) return s;
  const base = s.base;
  return {
    ...s,
    outputs: s.outputs.map((o) => {
      const v = view(views, o.source);
      if (!v) return o;
      const m = multiplicity(o.source, base, v.stats, v.links?.[base.report]);
      if (m.kind === 'one' && o.agg !== 'none') return withAgg(o, 'none', v.columns);
      if (m.kind === 'many' && o.agg === 'none') return withAgg(o, defaultAgg(m), v.columns);
      return o;
    }),
  };
}

/** Choose the base. An empty list gets the key column(s) of the base as its first outputs. */
export function setBase(s: PlanState, views: ReportView[], base: Base): PlanState {
  let next = normalize({ ...s, base }, views);
  if (next.outputs.length === 0) {
    const v = view(views, base.report);
    if (v) {
      const cols = [v.config.keyColumns.pipeline, base.level === 'piperun' ? v.config.keyColumns.piperun : null];
      for (const c of cols) if (c) next = addOutput(next, views, base.report, c);
    }
  }
  return next;
}

export function toJoinPlan(s: PlanState): JoinPlan | null {
  if (!s.base) return null;
  return {
    base: s.base,
    outputs: s.outputs.map(({ labelEdited: _drop, ...o }) => o),
    ...(s.separator !== undefined ? { separator: s.separator } : {}),
  };
}

/** Labels used more than once (case-sensitive). */
export function duplicateLabels(s: PlanState): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const o of s.outputs) (seen.has(o.label) ? dup : seen).add(o.label);
  return [...dup];
}
