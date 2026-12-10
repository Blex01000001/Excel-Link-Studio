import { normalizeKey } from '../keys/normalize';
import { SHORT_LABEL, TYPE_LABEL } from '../schema/labels';
import type { CheckLevel, Comparison, KeyItem, ReportConfig, ReportType, Table } from '../types';

export interface ReportInput {
  type: ReportType;
  table: Table;
  config: ReportConfig;
}

interface Entry {
  parts: string[];
  excelRows: number[];
}

/** Key -> entry, in order of first appearance. null when the needed key columns are not set. */
function indexKeys(r: ReportInput, level: CheckLevel): Map<string, Entry> | null {
  const col = (name: string | null) => (name === null ? -1 : r.table.columns.findIndex((c) => c.name === name));
  const pi = col(r.config.keyColumns.pipeline);
  const ri = level === 'piperun' ? col(r.config.keyColumns.piperun) : -2;
  if (pi < 0 || ri === -1) return null;

  const map = new Map<string, Entry>();
  r.table.rows.forEach((row, i) => {
    const parts = [normalizeKey(row[pi])];
    if (level === 'piperun') parts.push(normalizeKey(row[ri]));
    if (parts.some((p) => p === '')) return; // blank keys never match anything
    const key = parts.join('\u0001');
    const e = map.get(key);
    if (e) e.excelRows.push(i + 2);
    else map.set(key, { parts, excelRows: [i + 2] });
  });
  return map;
}

function only(from: Map<string, Entry>, other: Map<string, Entry>): KeyItem[] {
  const otherLower = new Set([...other.keys()].map((k) => k.toLowerCase()));
  const items: KeyItem[] = [];
  for (const [key, e] of from) {
    if (other.has(key)) continue;
    items.push({
      parts: e.parts,
      rowCount: e.excelRows.length,
      excelRows: e.excelRows,
      ...(otherLower.has(key.toLowerCase()) ? { hint: 'case' as const } : {}),
    });
  }
  return items;
}

/** Keys present in only one of the two reports. Returns null if a report lacks the needed key columns. */
export function compareReports(a: ReportInput, b: ReportInput, level: CheckLevel): Comparison | null {
  const ia = indexKeys(a, level);
  const ib = indexKeys(b, level);
  if (!ia || !ib) return null;
  const onlyA = only(ia, ib);
  const onlyB = only(ib, ia);
  return {
    id: `${a.type}-${b.type}-${level}`,
    level,
    a: { type: a.type, label: TYPE_LABEL[a.type] },
    b: { type: b.type, label: TYPE_LABEL[b.type] },
    common: ia.size - onlyA.length,
    onlyA,
    onlyB,
  };
}

/**
 * Which pairs get compared:
 *  Pipeline vs each of Piperun / Pipe Part / Instrument / Support (Pipeline key),
 *  Piperun vs Support ((Pipeline, Piperun) composite key).
 */
export function planComparisons(reports: Partial<Record<ReportType, ReportInput>>): { comparisons: Comparison[]; notes: string[] } {
  const comparisons: Comparison[] = [];
  const notes: string[] = [];
  const push = (c: Comparison | null, a: ReportType, b: ReportType, what: string) => {
    if (c) comparisons.push(c);
    else notes.push(`「${TYPE_LABEL[a]}」或「${TYPE_LABEL[b]}」尚未指定${what}鍵欄，無法比對`);
  };

  const p = reports.pipeline;
  if (!p) notes.push('尚未載入 Pipeline 報表，無法做以 Pipeline 為主的比對');
  for (const t of ['piperun', 'pipepart', 'instrument', 'support'] as const) {
    const r = reports[t];
    if (p && r) push(compareReports(p, r, 'pipeline'), 'pipeline', t, ' Pipeline ');
  }
  if (reports.piperun && reports.support) {
    push(compareReports(reports.piperun, reports.support, 'piperun'), 'piperun', 'support', ' Pipeline / Piperun ');
  }
  if (comparisons.length === 0 && notes.length === 0) notes.push('至少需要兩份可比對的報表');
  return { comparisons, notes };
}

export const sheetLabel = (t: ReportType): string => SHORT_LABEL[t];
