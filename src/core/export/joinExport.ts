import { AGG_LABEL } from '../aggregate/options';
import { TYPE_LABEL } from '../schema/labels';
import type { JoinPlan, JoinResult } from '../types';
import { unitNumberFormat, type SheetData } from './xlsx';

export const baseDescription = (b: JoinPlan['base']): string =>
  `${b.level === 'piperun' ? '每段 Piperun 一列' : '每條 Pipeline 一列'}（${TYPE_LABEL[b.report]} 報表）`;

/** Warnings worth keeping next to the exported data. */
export function noteLines(result: JoinResult): string[] {
  const lines = [...result.notes];
  for (const [id, fc] of Object.entries(result.flagCounts)) {
    const label = result.columns.find((c) => c.id === id)?.label ?? id;
    if (fc.ambiguous) lines.push(`欄位「${label}」：${fc.ambiguous} 格無法唯一對應`);
    if (fc.mixedUnit) lines.push(`欄位「${label}」：${fc.mixedUnit} 格單位不一致`);
    if (fc.nonNumeric) lines.push(`欄位「${label}」：${fc.nonNumeric} 格含非數字值`);
  }
  return lines;
}

/**
 * Result sheet (+ a notes sheet when there is something to warn about).
 * `order` lists original row indexes to export, in the order wanted (e.g. the filtered / sorted preview);
 * out-of-range or repeated indexes are ignored. Without it all rows are exported in base order.
 */
export function joinSheets(result: JoinResult, plan: JoinPlan, order?: number[]): SheetData[] {
  let picked: number[];
  if (order) {
    const seen = new Set<number>();
    picked = order.filter((r) => Number.isInteger(r) && r >= 0 && r < result.rows.length && !seen.has(r) && seen.add(r));
  } else {
    picked = result.rows.map((_, i) => i);
  }
  const pos = new Map(picked.map((r, k) => [r, k]));

  const cellFormats: NonNullable<SheetData['cellFormats']> = [];
  for (const m of result.meta) {
    const k = pos.get(m.row);
    const v = result.rows[m.row][m.col];
    if (k !== undefined && m.unit && typeof v === 'number') cellFormats.push({ row: k, col: m.col, z: unitNumberFormat(m.unit, v) });
  }

  const sheets: SheetData[] = [
    { name: '結果', header: result.columns.map((c) => c.label), rows: picked.map((r) => result.rows[r]), cellFormats },
  ];
  const notes = noteLines(result);
  if (notes.length) {
    sheets.push({
      name: '備註',
      header: ['項目', '內容'],
      rows: [['基準', baseDescription(plan.base)], ['輸出列數', String(picked.length)], ...notes.map((n): string[] => ['注意', n])],
    });
  }
  return sheets;
}

/** For the notes sheet / docs: which aggregation each output used. */
export const aggSummary = (plan: JoinPlan): string[] =>
  plan.outputs.map((o) => `${o.label}：${TYPE_LABEL[o.source]}.${o.column}（${AGG_LABEL[o.agg]}）`);
