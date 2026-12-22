/** One column kept after cleaning. `index` is the position in the original file (0-based). */
export interface ColumnInfo {
  index: number;
  /** Final unique name used everywhere in the app. */
  name: string;
  /** Header text as it appeared in the file (trimmed, may be empty). */
  originalName: string;
  /** True when the name was generated because the header was blank. */
  autoNamed: boolean;
}

export interface DroppedColumn {
  index: number;
  originalName: string;
}

/** A parsed report. Every cell is a string; `rows[r][c]` lines up with `columns[c]`. */
export interface Table {
  columns: ColumnInfo[];
  rows: string[][];
  /** Columns removed because every data cell was empty. */
  droppedColumns: DroppedColumn[];
  /** Number of blank rows removed from the end of the file. */
  trailingBlankRows: number;
  /** Excel row number of `rows[0]` (2 when the header is the first row of the file). */
  firstDataRow: number;
  /** Parser complaints (e.g. unbalanced quotes), human readable. */
  warnings: string[];
}

export type EncodingMode = 'auto' | 'utf-8' | 'big5';
export type DetectedEncoding = 'utf-8' | 'utf-8-bom' | 'big5';

export interface DecodeResult {
  text: string;
  encoding: DetectedEncoding;
  /** True when bytes could not be decoded cleanly (only possible with a forced encoding). */
  hadErrors: boolean;
}

// ---- report typing / key mapping (stage 2) ----

export type ReportType = 'pipeline' | 'piperun' | 'pipepart' | 'instrument' | 'support' | 'unknown';

/**
 * Which columns of a report play which role. Values are column names (ColumnInfo.name), null = none.
 * Saved into the settings JSON later, so it only contains names, never data.
 */
export interface ReportConfig {
  type: ReportType;
  keyColumns: {
    /** "Pipeline" or "LINE NO." */
    pipeline: string | null;
    /** "Piperun" (Piperun and Support reports) */
    piperun: string | null;
  };
  /** Columns used for the approximate Pipe Part -> Piperun match (LINE NO. + NPD + CLASS/SpecName). */
  matchColumns: { npd: string | null; class: string | null };
}

export interface TypeDetection {
  type: ReportType;
  /** Winning score; 0 when nothing matched. */
  score: number;
  /** True when two types scored the same, so `type` fell back to 'unknown'. */
  ambiguous: boolean;
}

export type Relation = '1:1' | '1:N';

export interface KeyStats {
  column: string;
  /** Rows whose key is blank (ignored for matching). */
  blankRows: number;
  distinct: number;
  maxRowsPerKey: number;
  relation: Relation;
}

export interface ReportStats {
  rowCount: number;
  /** Pipeline key statistics; null when no pipeline column is set. */
  pipeline: KeyStats | null;
  /** (Pipeline, Piperun) composite key statistics; null unless both columns are set. */
  piperun: KeyStats | null;
  /** 'base' for the Pipeline report itself. */
  relationToPipeline: 'base' | Relation | 'unknown';
  warnings: string[];
}

/** Two columns that hold the same value: `a` in the first report of a link, `b` in the second ('' = not chosen yet). */
export interface ColumnPair {
  a: string;
  b: string;
}

/** Column pairs chosen by the user for two reports; they replace the automatic key columns between these two. */
export interface ReportLink {
  a: ReportType;
  b: ReportType;
  pairs: ColumnPair[];
}

/** What a user-defined link gives per base row: the most source rows on one base row, or why it cannot be used. */
export type LinkRelation = { max: number } | { error: string };

// ---- join check (stage 3) ----

/** One key that exists on one side only. `parts` lines up with Comparison.keyHeader. */
export interface KeyItem {
  parts: string[];
  /** Number of rows carrying this key in the report it was found in. */
  rowCount: number;
  /** Excel row numbers (header = row 1) of those rows. */
  excelRows: number[];
  /** 'case': the other report has the same text with different letter case. */
  hint?: 'case';
}

export type CheckLevel = 'pipeline' | 'piperun';

export interface Comparison {
  id: string;
  level: CheckLevel;
  /** Names of the compared key parts, e.g. [Pipeline, Piperun]. */
  keyHeader: string[];
  a: { type: ReportType; label: string };
  b: { type: ReportType; label: string };
  common: number;
  onlyA: KeyItem[];
  onlyB: KeyItem[];
}

// ---- aggregation / join plan (stage 4) ----

export type AggKind = 'none' | 'count' | 'sum' | 'max' | 'min' | 'first' | 'distinctJoin';

/** One column of the output table. */
export interface OutputColumn {
  id: string;
  /** Report the column comes from (first report of that type). */
  source: ReportType;
  /** Column name inside that report. */
  column: string;
  /** Header in the output. */
  label: string;
  /** 'none' = plain value (first row), used for columns that are 1:1 with the base row. */
  agg: AggKind;
  /** Column in the same report holding the unit (e.g. LENGTH_UNIT); used by sum / max / min. */
  unitColumn?: string | null;
}

export interface JoinPlan {
  /** One output row per distinct key of `report` at `level`. */
  base: { report: ReportType; level: CheckLevel };
  outputs: OutputColumn[];
  /** Separator for distinctJoin; default ', '. */
  separator?: string;
}

export type CellFlag = 'ambiguous' | 'mixedUnit' | 'nonNumeric';

/** Extra info for a cell, kept sparse (most cells have none). */
export interface CellMeta {
  row: number;
  col: number;
  unit?: string;
  flag?: CellFlag;
}

export interface JoinResult {
  columns: { id: string; label: string; agg: AggKind }[];
  /** rows[r][c]: numbers only for count / sum / numeric max / min, everything else text. */
  rows: (string | number)[][];
  /** Base key of every output row ([Pipeline] or [Pipeline, Piperun]). */
  keys: string[][];
  meta: CellMeta[];
  /** Per output column id: how many cells carry each flag. */
  flagCounts: Record<string, Partial<Record<CellFlag, number>>>;
  notes: string[];
}

export type JoinOutcome = { ok: true; result: JoinResult } | { ok: false; errors: string[] };
