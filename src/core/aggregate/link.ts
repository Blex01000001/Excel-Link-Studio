import { compositeKey, normalizeKey } from '../keys/normalize';
import type { ReportInput } from '../join/check';
import { TYPE_LABEL } from '../schema/labels';
import type { CheckLevel } from '../types';

/** Rows of a source report that belong to one base row. */
export interface LinkedRows {
  rows: number[];
  /** Rows that could not be assigned because they fit several Piperuns ("無法唯一對應"). */
  ambiguous: number;
}

export interface Link {
  /** `parts` = [Pipeline] or [Pipeline, Piperun] of the base row. */
  get(parts: string[]): LinkedRows;
  notes: string[];
}

const NONE: LinkedRows = { rows: [], ambiguous: 0 };
const colIndex = (r: ReportInput, name: string | null): number =>
  name === null ? -1 : r.table.columns.findIndex((c) => c.name === name);
const cell = (row: string[], i: number): string => normalizeKey(row[i]);

function push(map: Map<string, number[]>, key: string, i: number): void {
  const a = map.get(key);
  if (a) a.push(i);
  else map.set(key, [i]);
}

/**
 * How the rows of `source` are assigned to the rows of the base report.
 * Returns an error string when this combination is not supported.
 *
 *  level pipeline : every source with a Pipeline column, grouped by Pipeline.
 *  level piperun  : Piperun / Support    -> grouped by (Pipeline, Piperun)
 *                   Pipeline report      -> the parent Pipeline row(s)
 *                   Pipe Part            -> approximate match Pipeline + NPD + CLASS to Pipeline + Npd + SpecName
 *                   anything else (e.g. Instrument has no Piperun) -> not supported
 */
export function buildLink(source: ReportInput, base: ReportInput, level: CheckLevel): Link | string {
  const pl = colIndex(source, source.config.keyColumns.pipeline);
  if (pl < 0) return `「${TYPE_LABEL[source.type]}」報表尚未指定 Pipeline 鍵欄`;
  const notes: string[] = [];

  if (level === 'pipeline') {
    const map = new Map<string, number[]>();
    source.table.rows.forEach((r, i) => { const k = cell(r, pl); if (k) push(map, k, i); });
    return { notes, get: (p) => ({ rows: map.get(p[0]) ?? [], ambiguous: 0 }) };
  }

  // ---- level piperun ----
  const pr = colIndex(source, source.config.keyColumns.piperun);
  if (source.type === 'pipepart') return buildPipePartLink(source, base, pl);

  if (pr >= 0) {
    const map = new Map<string, number[]>();
    source.table.rows.forEach((r, i) => {
      const a = cell(r, pl), b = cell(r, pr);
      if (a && b) push(map, compositeKey(a, b), i);
    });
    return { notes, get: (p) => ({ rows: map.get(compositeKey(p[0], p[1])) ?? [], ambiguous: 0 }) };
  }

  if (source.type === 'pipeline') {
    const map = new Map<string, number[]>();
    source.table.rows.forEach((r, i) => { const k = cell(r, pl); if (k) push(map, k, i); });
    return { notes, get: (p) => ({ rows: map.get(p[0]) ?? [], ambiguous: 0 }) };
  }

  return `「${TYPE_LABEL[source.type]}」報表沒有 Piperun 欄，無法以 Piperun 為基準取值`;
}

function buildPipePartLink(pp: ReportInput, base: ReportInput, ppPipeline: number): Link | string {
  if (base.type !== 'piperun') return 'Pipe Part 只能在以 Piperun 報表為基準時對應到 Piperun';
  const bPl = colIndex(base, base.config.keyColumns.pipeline);
  const bPr = colIndex(base, base.config.keyColumns.piperun);
  const bNpd = colIndex(base, base.config.matchColumns.npd);
  const bCls = colIndex(base, base.config.matchColumns.class);
  const pNpd = colIndex(pp, pp.config.matchColumns.npd);
  const pCls = colIndex(pp, pp.config.matchColumns.class);
  if ([bPl, bPr, bNpd, bCls].some((i) => i < 0)) return 'Piperun 報表需指定 Pipeline、Piperun、NPD、SpecName 欄才能對應 Pipe Part';
  if (pNpd < 0 || pCls < 0) return 'Pipe Part 報表需指定 NPD、CLASS 欄才能對應 Piperun';

  const trio = (a: string, b: string, c: string) => [a, b, c].join('\u0001');

  // (Pipeline, Npd, SpecName) -> the distinct Piperuns that carry it
  const runsOf = new Map<string, Set<string>>();
  for (const r of base.table.rows) {
    const a = cell(r, bPl), p = cell(r, bPr), n = cell(r, bNpd), c = cell(r, bCls);
    if (!a || !p || !n || !c) continue;
    const k = trio(a, n, c);
    const s = runsOf.get(k);
    if (s) s.add(compositeKey(a, p));
    else runsOf.set(k, new Set([compositeKey(a, p)]));
  }

  const assigned = new Map<string, number[]>();
  const ambiguous = new Map<string, number>();
  let unmatched = 0;
  let ambiguousRows = 0;
  pp.table.rows.forEach((r, i) => {
    const a = cell(r, ppPipeline), n = cell(r, pNpd), c = cell(r, pCls);
    const runs = a && n && c ? runsOf.get(trio(a, n, c)) : undefined;
    if (!runs) unmatched++;
    else if (runs.size === 1) push(assigned, [...runs][0], i);
    else {
      ambiguousRows++;
      for (const run of runs) ambiguous.set(run, (ambiguous.get(run) ?? 0) + 1);
    }
  });

  const notes: string[] = [];
  if (unmatched) notes.push(`${unmatched} 列 Pipe Part 找不到相同 Pipeline + NPD + CLASS 的 Piperun，未計入`);
  if (ambiguousRows) notes.push(`${ambiguousRows} 列 Pipe Part 同時符合多段 Piperun，相關儲存格標示「無法唯一對應」`);
  return {
    notes,
    get: (p) => {
      const k = compositeKey(p[0], p[1]);
      const amb = ambiguous.get(k) ?? 0;
      return amb ? { rows: [], ambiguous: amb } : { rows: assigned.get(k) ?? NONE.rows, ambiguous: 0 };
    },
  };
}
