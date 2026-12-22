import { SHORT_LABEL, TYPE_LABEL } from '../schema/labels';
import type { CheckLevel, Comparison, KeyItem, ReportConfig, ReportLink, ReportType, Table } from '../types';
import { customColumns, findLink, joinParts, keyParts } from './links';

export interface ReportInput {
  type: ReportType;
  table: Table;
  config: ReportConfig;
}

interface Entry {
  parts: string[];
  excelRows: number[];
}

/** Key -> entry, in order of first appearance. */
function indexKeys(table: Table, cols: number[]): Map<string, Entry> {
  const map = new Map<string, Entry>();
  table.rows.forEach((row, i) => {
    const parts = keyParts(row, cols);
    if (!parts) return;
    const key = joinParts(parts);
    const e = map.get(key);
    if (e) e.excelRows.push(i + table.firstDataRow);
    else map.set(key, { parts, excelRows: [i + table.firstDataRow] });
  });
  return map;
}

/** Automatic key columns for a level; null when one of them is not set. */
function autoColumns(r: ReportInput, level: CheckLevel): number[] | null {
  const names = level === 'piperun' ? [r.config.keyColumns.pipeline, r.config.keyColumns.piperun] : [r.config.keyColumns.pipeline];
  const cols = names.map((n) => r.table.columns.findIndex((c) => c.name === n));
  return cols.includes(-1) ? null : cols;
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

/**
 * Keys present in only one of the two reports, matched by the user's column pairs if there are any,
 * else by the key columns of `level`. Returns null if a report lacks the needed key columns.
 */
export function compareReports(a: ReportInput, b: ReportInput, level: CheckLevel, links: ReportLink[] = []): Comparison | string | null {
  const custom = customColumns(links, a, b);
  if (typeof custom === 'string') return custom;
  const ca = custom ? custom.a : autoColumns(a, level);
  const cb = custom ? custom.b : autoColumns(b, level);
  if (!ca || !cb) return null;
  const ia = indexKeys(a.table, ca);
  const ib = indexKeys(b.table, cb);
  const onlyA = only(ia, ib);
  const onlyB = only(ib, ia);
  return {
    id: `${a.type}-${b.type}-${level}`,
    level,
    keyHeader: custom
      ? custom.names.map((p) => (p.a === p.b ? p.a : `${p.a} = ${p.b}`))
      : level === 'piperun' ? ['Pipeline', 'Piperun'] : ['Pipeline'],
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
 *  Piperun vs Support ((Pipeline, Piperun) composite key),
 *  Piperun vs Instrument only when the user linked their columns.
 */
export function planComparisons(reports: Partial<Record<ReportType, ReportInput>>, links: ReportLink[] = []): { comparisons: Comparison[]; notes: string[] } {
  const comparisons: Comparison[] = [];
  const notes: string[] = [];
  const push = (c: Comparison | string | null, a: ReportType, b: ReportType, what: string) => {
    if (typeof c === 'string') notes.push(c);
    else if (c) comparisons.push(c);
    else notes.push(`「${TYPE_LABEL[a]}」或「${TYPE_LABEL[b]}」尚未指定${what}鍵欄，無法比對`);
  };

  const p = reports.pipeline;
  if (!p) notes.push('尚未載入 Pipeline 報表，無法做以 Pipeline 為主的比對');
  for (const t of ['piperun', 'pipepart', 'instrument', 'support'] as const) {
    const r = reports[t];
    if (p && r) push(compareReports(p, r, 'pipeline', links), 'pipeline', t, ' Pipeline ');
  }
  if (reports.piperun && reports.support) {
    push(compareReports(reports.piperun, reports.support, 'piperun', links), 'piperun', 'support', ' Pipeline / Piperun ');
  }
  if (reports.piperun && reports.instrument && findLink(links, 'piperun', 'instrument')) {
    push(compareReports(reports.piperun, reports.instrument, 'piperun', links), 'piperun', 'instrument', '');
  }
  if (comparisons.length === 0 && notes.length === 0) notes.push('至少需要兩份可比對的報表');
  return { comparisons, notes };
}

export const sheetLabel = (t: ReportType): string => SHORT_LABEL[t];
