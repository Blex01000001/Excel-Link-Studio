import type { KeyStats, ReportConfig, ReportStats, Table } from '../types';
import { compositeKey, normalizeKey } from './normalize';

function keyStats(column: string, keys: (string | null)[]): KeyStats {
  const counts = new Map<string, number>();
  let blankRows = 0;
  for (const k of keys) {
    if (k === null) blankRows++;
    else counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let max = 0;
  for (const n of counts.values()) if (n > max) max = n;
  return { column, blankRows, distinct: counts.size, maxRowsPerKey: max, relation: max > 1 ? '1:N' : '1:1' };
}

/**
 * Per-report key statistics. 1:1 / 1:N is decided from the report itself: if one Pipeline value
 * shows up on several rows, the report is 1:N to Pipeline (the Pipeline report is the 1 side).
 */
export function analyzeReport(table: Table, cfg: ReportConfig): ReportStats {
  const warnings: string[] = [];
  const idx = (name: string | null) => (name === null ? -1 : table.columns.findIndex((c) => c.name === name));
  const pi = idx(cfg.keyColumns.pipeline);
  const ri = idx(cfg.keyColumns.piperun);
  const cell = (r: string[], i: number) => normalizeKey(r[i]) || null;

  const pipeline = pi < 0 ? null : keyStats(table.columns[pi].name, table.rows.map((r) => cell(r, pi)));
  const piperun =
    pi < 0 || ri < 0
      ? null
      : keyStats(
          `${table.columns[pi].name} + ${table.columns[ri].name}`,
          table.rows.map((r) => (cell(r, pi) && cell(r, ri) ? compositeKey(r[pi], r[ri]) : null)),
        );

  if (pipeline && pipeline.blankRows > 0) warnings.push(`${pipeline.blankRows} 列的 Pipeline 鍵為空，不會參與串接`);
  if (cfg.type === 'pipeline' && pipeline && pipeline.maxRowsPerKey > 1) warnings.push('Pipeline 報表內有重複的 Pipeline 值');
  if (cfg.type === 'piperun' && piperun && piperun.maxRowsPerKey > 1) warnings.push('Piperun 報表內有重複的 (Pipeline, Piperun)');
  if (piperun && cfg.type === 'support' && piperun.blankRows > 0) warnings.push(`${piperun.blankRows} 列的 Pipeline 或 Piperun 為空`);

  return {
    rowCount: table.rows.length,
    pipeline,
    piperun,
    relationToPipeline: cfg.type === 'pipeline' ? 'base' : pipeline ? pipeline.relation : 'unknown',
    warnings,
  };
}
