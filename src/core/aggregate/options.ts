import type { AggKind, JoinPlan, LinkRelation, ReportStats, ReportType } from '../types';

export const AGG_LABEL: Record<AggKind, string> = {
  none: '直接取值',
  count: '計數',
  sum: '加總',
  max: '最大',
  min: '最小',
  first: '第一筆',
  distinctJoin: '不重複值串接',
};

/** Choices offered for a column that has several source rows per output row. */
export const MANY_AGGS: AggKind[] = ['count', 'sum', 'max', 'min', 'first', 'distinctJoin'];

/** Aggregations that can carry a unit. */
export const UNIT_AGGS: ReadonlySet<AggKind> = new Set<AggKind>(['sum', 'max', 'min']);

/**
 * How many source rows feed one output row:
 *  one         at most one -> plain value, no aggregation to choose
 *  many        possibly several -> the user must pick an aggregation
 *  unavailable cannot be linked to this base at all
 */
export type Multiplicity = { kind: 'one' } | { kind: 'many' } | { kind: 'unavailable'; reason: string };

/** `custom` = the user linked the columns of `source` and the base by hand. */
export function multiplicity(source: ReportType, base: JoinPlan['base'], stats: ReportStats | null, custom?: LinkRelation): Multiplicity {
  if (custom && source !== base.report) {
    if ('error' in custom) return { kind: 'unavailable', reason: custom.error };
    if (source === 'pipepart' && base.level === 'piperun') return { kind: 'many' };
    return custom.max <= 1 ? { kind: 'one' } : { kind: 'many' };
  }
  if (base.level === 'pipeline') {
    if (stats && !stats.pipeline) return { kind: 'unavailable', reason: '尚未指定 Pipeline 鍵欄' };
    return stats?.pipeline && stats.pipeline.maxRowsPerKey <= 1 ? { kind: 'one' } : { kind: 'many' };
  }
  // level piperun
  switch (source) {
    case 'pipeline':
      if (stats && !stats.pipeline) return { kind: 'unavailable', reason: '尚未指定 Pipeline 鍵欄' };
      return { kind: 'one' }; // parent Pipeline row
    case 'pipepart':
      return base.report === 'piperun'
        ? { kind: 'many' }
        : { kind: 'unavailable', reason: 'Pipe Part 只能在以 Piperun 報表為基準時使用' };
    case 'instrument':
      return { kind: 'unavailable', reason: 'Instrument 沒有 Piperun 欄；要使用請在步驟 2 指定 Piperun ⇄ Instrument 的對應欄位' };
    default:
      if (stats && !stats.piperun) return { kind: 'unavailable', reason: '尚未指定 Pipeline / Piperun 鍵欄' };
      return stats?.piperun && stats.piperun.maxRowsPerKey <= 1 ? { kind: 'one' } : { kind: 'many' };
  }
}

export const defaultAgg = (m: Multiplicity): AggKind => (m.kind === 'many' ? 'distinctJoin' : 'none');

export const defaultLabel = (column: string, agg: AggKind): string => (agg === 'none' ? column : `${column}（${AGG_LABEL[agg]}）`);
