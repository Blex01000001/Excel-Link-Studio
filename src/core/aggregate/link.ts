import { compositeKey, normalizeKey } from '../keys/normalize';
import type { ReportInput } from '../join/check';
import { customColumns, findLink, joinParts, keyParts, type LinkColumns } from '../join/links';
import { TYPE_LABEL } from '../schema/labels';
import type { CheckLevel, ReportLink } from '../types';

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
 *
 * Column pairs chosen by the user (`links`) replace these rules between the two reports.
 */
export function buildLink(source: ReportInput, base: ReportInput, level: CheckLevel, links: ReportLink[] = []): Link | string {
  if (source.type !== base.type && !(source.type === 'pipepart' && level === 'piperun')) {
    const custom = customColumns(links, base, source);
    if (typeof custom === 'string') return custom;
    if (custom) return buildCustomLink(source, base, level, custom);
  }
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
  if (source.type === 'pipepart') return buildPipePartLink(source, base, links);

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

/** Rows of `source` whose chosen columns equal those of the base row(s) with the same base key. */
function buildCustomLink(source: ReportInput, base: ReportInput, level: CheckLevel, cols: LinkColumns): Link | string {
  const keyNames = level === 'piperun' ? [base.config.keyColumns.pipeline, base.config.keyColumns.piperun] : [base.config.keyColumns.pipeline];
  const keyCols = keyNames.map((n) => colIndex(base, n));
  if (keyCols.includes(-1)) return `基準報表「${TYPE_LABEL[base.type]}」尚未指定鍵欄`;

  const sourceRows = new Map<string, number[]>();
  source.table.rows.forEach((r, i) => { const p = keyParts(r, cols.b); if (p) push(sourceRows, joinParts(p), i); });

  // Base key -> the distinct link values on its rows (normally one), and how many base keys use each value.
  const valuesOf = new Map<string, Set<string>>();
  const uses = new Map<string, number>();
  for (const r of base.table.rows) {
    const key = keyParts(r, keyCols), value = keyParts(r, cols.a);
    if (!key || !value) continue;
    const k = joinParts(key), v = joinParts(value);
    let set = valuesOf.get(k);
    if (!set) valuesOf.set(k, (set = new Set()));
    if (!set.has(v)) { set.add(v); uses.set(v, (uses.get(v) ?? 0) + 1); }
  }

  const notes: string[] = [];
  // A Pipeline row shared by its Piperuns is expected; for other reports the same row would be counted repeatedly.
  if (source.type !== 'pipeline') {
    let repeated = 0;
    for (const [v, rows] of sourceRows) if ((uses.get(v) ?? 0) > 1) repeated += rows.length;
    if (repeated) notes.push(`${repeated} 列 ${TYPE_LABEL[source.type]} 同時對應到多個輸出列，會在每一列重複計入（可在步驟 2 加選對應欄位來區分）`);
  }
  return {
    notes,
    get: (p) => {
      const rows = [...(valuesOf.get(joinParts(p)) ?? [])].flatMap((v) => sourceRows.get(v) ?? []);
      return { rows: rows.sort((x, y) => x - y), ambiguous: 0 };
    },
  };
}

/** A Piperun that a Pipe Part row fits. */
export interface RunCandidate {
  /** Composite (Pipeline, Piperun) key. */
  key: string;
  piperun: string;
  /** Excel row numbers (header = row 1) of this run in the Piperun report. */
  excelRows: number[];
}

export type NoMatchReason =
  | { kind: 'blank'; fields: string[] }
  /** The Piperun report has no run of this Pipeline at all. */
  | { kind: 'noPipeline' }
  /** The Pipeline has runs, but none with this NPD + CLASS. */
  | { kind: 'noSpec' }
  /** User-chosen columns: no run has the same values. */
  | { kind: 'noMatch' };

/** Result for one Pipe Part row: 1 candidate = assigned, several = ambiguous, 0 = fits none. */
export interface PipePartMatch {
  candidates: RunCandidate[];
  reason?: NoMatchReason;
}

/**
 * Approximate match of every Pipe Part row (same order as the table) to the Piperuns with the same
 * Pipeline + NPD + CLASS/SpecName, or the same values in the columns the user paired. The join and the detail export both use this, so they always agree.
 * Returns an error string when a needed column is not set.
 */
export function matchPipeParts(pp: ReportInput, runs: ReportInput, links: ReportLink[] = []): PipePartMatch[] | string {
  const custom = customColumns(links, runs, pp);
  if (typeof custom === 'string') return custom;
  const bPl = colIndex(runs, runs.config.keyColumns.pipeline);
  const bPr = colIndex(runs, runs.config.keyColumns.piperun);
  let runCols: number[], partCols: number[], fieldNames: string[];
  if (custom) {
    if (bPl < 0 || bPr < 0) return 'Piperun 報表需指定 Pipeline、Piperun 鍵欄才能對應 Pipe Part';
    runCols = custom.a;
    partCols = custom.b;
    fieldNames = custom.names.map((n) => n.b);
  } else {
    runCols = [bPl, colIndex(runs, runs.config.matchColumns.npd), colIndex(runs, runs.config.matchColumns.class)];
    partCols = [
      colIndex(pp, pp.config.keyColumns.pipeline), colIndex(pp, pp.config.matchColumns.npd), colIndex(pp, pp.config.matchColumns.class),
    ];
    fieldNames = ['Pipeline', 'NPD', 'CLASS'];
    if (partCols[0] < 0) return `「${TYPE_LABEL[pp.type]}」報表尚未指定 Pipeline 鍵欄`;
    if (bPr < 0 || runCols.includes(-1)) return 'Piperun 報表需指定 Pipeline、Piperun、NPD、SpecName 欄才能對應 Pipe Part';
    if (partCols.includes(-1)) return 'Pipe Part 報表需指定 NPD、CLASS 欄才能對應 Piperun';
  }

  // Values of the matched columns -> the distinct Piperuns that carry them
  const runsOf = new Map<string, RunCandidate[]>();
  const pipelines = new Set<string>();
  runs.table.rows.forEach((r, i) => {
    const a = cell(r, bPl), p = cell(r, bPr), values = keyParts(r, runCols);
    if (a && p) pipelines.add(a);
    if (!a || !p || !values) return;
    const k = joinParts(values);
    const key = compositeKey(a, p);
    const excelRow = i + runs.table.firstDataRow;
    let list = runsOf.get(k);
    if (!list) runsOf.set(k, (list = []));
    const known = list.find((x) => x.key === key);
    if (known) known.excelRows.push(excelRow);
    else list.push({ key, piperun: p, excelRows: [excelRow] });
  });

  return pp.table.rows.map((r) => {
    const values = keyParts(r, partCols);
    if (!values) return { candidates: [], reason: { kind: 'blank', fields: fieldNames.filter((_, i) => !cell(r, partCols[i])) } };
    const candidates = runsOf.get(joinParts(values));
    if (candidates) return { candidates };
    return { candidates: [], reason: { kind: custom ? 'noMatch' : pipelines.has(values[0]) ? 'noSpec' : 'noPipeline' } };
  });
}

function buildPipePartLink(pp: ReportInput, base: ReportInput, links: ReportLink[]): Link | string {
  if (base.type !== 'piperun') return 'Pipe Part 只能在以 Piperun 報表為基準時對應到 Piperun';
  const matches = matchPipeParts(pp, base, links);
  if (typeof matches === 'string') return matches;

  const assigned = new Map<string, number[]>();
  const ambiguous = new Map<string, number>();
  let unmatched = 0;
  let ambiguousRows = 0;
  matches.forEach(({ candidates }, i) => {
    if (candidates.length === 0) unmatched++;
    else if (candidates.length === 1) push(assigned, candidates[0].key, i);
    else {
      ambiguousRows++;
      for (const run of candidates) ambiguous.set(run.key, (ambiguous.get(run.key) ?? 0) + 1);
    }
  });

  const custom = findLink(links, 'piperun', 'pipepart') !== undefined;
  const notes: string[] = [];
  if (unmatched) notes.push(`${unmatched} 列 Pipe Part 找不到${custom ? '對應欄位相同' : '相同 Pipeline + NPD + CLASS '}的 Piperun，未計入`);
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
