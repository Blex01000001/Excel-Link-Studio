import { compositeKey, normalizeKey } from '../keys/normalize';
import type { ReportInput } from '../join/check';
import { TYPE_LABEL } from '../schema/labels';
import type { CellFlag, CellMeta, JoinOutcome, JoinPlan, LinkRelation, ReportLink, ReportType } from '../types';
import { aggregate, MARKER } from './funcs';
import { buildLink, type Link } from './link';

type Reports = Partial<Record<ReportType, ReportInput>>;

const colIndex = (r: ReportInput, name: string) => r.table.columns.findIndex((c) => c.name === name);

/** Distinct base keys (first-appearance order). Rows with a blank key part are ignored. */
function baseKeys(base: ReportInput, level: JoinPlan['base']['level']): string[][] | string {
  const pi = base.config.keyColumns.pipeline === null ? -1 : colIndex(base, base.config.keyColumns.pipeline);
  const ri = base.config.keyColumns.piperun === null ? -1 : colIndex(base, base.config.keyColumns.piperun);
  if (pi < 0) return `基準報表「${TYPE_LABEL[base.type]}」尚未指定 Pipeline 鍵欄`;
  if (level === 'piperun' && ri < 0) return `基準報表「${TYPE_LABEL[base.type]}」尚未指定 Piperun 鍵欄`;
  const seen = new Set<string>();
  const keys: string[][] = [];
  for (const r of base.table.rows) {
    const parts = level === 'piperun' ? [normalizeKey(r[pi]), normalizeKey(r[ri])] : [normalizeKey(r[pi])];
    if (parts.some((p) => p === '')) continue;
    const k = parts.length === 2 ? compositeKey(parts[0], parts[1]) : parts[0];
    if (!seen.has(k)) { seen.add(k); keys.push(parts); }
  }
  return keys;
}

/** For every report the user linked to a base: how many of its rows can meet on one output row. */
export function linkRelations(base: JoinPlan['base'], reports: Reports, links: ReportLink[]): Partial<Record<ReportType, LinkRelation>> {
  const out: Partial<Record<ReportType, LinkRelation>> = {};
  const b = reports[base.report];
  const keys = b ? baseKeys(b, base.level) : '';
  if (!b || typeof keys === 'string') return out;
  for (const l of links) {
    const type = l.a === base.report ? l.b : l.b === base.report ? l.a : null;
    const source = type && reports[type];
    if (!type || !source) continue;
    const link = buildLink(source, b, base.level, links);
    if (typeof link === 'string') { out[type] = { error: link }; continue; }
    let max = 0;
    for (const k of keys) max = Math.max(max, link.get(k).rows.length);
    out[type] = { max };
  }
  return out;
}

/**
 * Build the output table: one row per base key; each output column is the chosen aggregate of the
 * source rows linked to that key. Fails (with messages) instead of producing a partly wrong table.
 */
export function runJoin(plan: JoinPlan, reports: Reports, links: ReportLink[] = []): JoinOutcome {
  const errors: string[] = [];
  const base = reports[plan.base.report];
  if (!base) return { ok: false, errors: [`找不到基準報表「${TYPE_LABEL[plan.base.report]}」`] };
  if (plan.outputs.length === 0) return { ok: false, errors: ['尚未選擇任何輸出欄位'] };

  const keys = baseKeys(base, plan.base.level);
  if (typeof keys === 'string') return { ok: false, errors: [keys] };

  // One link per source report, shared by all its columns.
  const linkOf = new Map<ReportType, Link>();
  for (const o of plan.outputs) {
    const src = reports[o.source];
    if (!src) { errors.push(`欄位「${o.label}」的來源報表「${TYPE_LABEL[o.source]}」未載入`); continue; }
    if (colIndex(src, o.column) < 0) errors.push(`欄位「${o.label}」：${TYPE_LABEL[o.source]} 報表沒有「${o.column}」欄`);
    if (o.unitColumn && colIndex(src, o.unitColumn) < 0) errors.push(`欄位「${o.label}」：找不到單位欄「${o.unitColumn}」`);
    if (!linkOf.has(o.source)) {
      const l = buildLink(src, base, plan.base.level, links);
      if (typeof l === 'string') errors.push(l);
      else linkOf.set(o.source, l);
    }
  }
  if (errors.length) return { ok: false, errors: [...new Set(errors)] };

  const cols = plan.outputs.map((o) => ({
    o,
    link: linkOf.get(o.source)!,
    src: reports[o.source]!,
    vi: colIndex(reports[o.source]!, o.column),
    ui: o.unitColumn ? colIndex(reports[o.source]!, o.unitColumn) : -1,
  }));

  const rows: (string | number)[][] = [];
  const meta: CellMeta[] = [];
  const flagCounts: Record<string, Partial<Record<CellFlag, number>>> = {};

  keys.forEach((parts, r) => {
    const out: (string | number)[] = [];
    cols.forEach((c, ci) => {
      const linked = c.link.get(parts);
      let res;
      if (linked.ambiguous) {
        res = { v: MARKER.ambiguous, flag: 'ambiguous' as CellFlag };
      } else {
        const values = linked.rows.map((i) => c.src.table.rows[i][c.vi]);
        const units = c.ui >= 0 ? linked.rows.map((i) => c.src.table.rows[i][c.ui]) : null;
        res = aggregate(c.o.agg, values, units, plan.separator);
      }
      out.push(res.v);
      if (res.unit || res.flag) {
        meta.push({ row: r, col: ci, ...(res.unit ? { unit: res.unit } : {}), ...(res.flag ? { flag: res.flag } : {}) });
        if (res.flag) {
          const fc = (flagCounts[c.o.id] ??= {});
          fc[res.flag] = (fc[res.flag] ?? 0) + 1;
        }
      }
    });
    rows.push(out);
  });

  const notes = [...new Set([...linkOf.values()].flatMap((l) => l.notes))];
  return {
    ok: true,
    result: {
      columns: plan.outputs.map((o) => ({ id: o.id, label: o.label, agg: o.agg })),
      rows,
      keys,
      meta,
      flagCounts,
      notes,
    },
  };
}
