import type {
  AggKind, CellMeta, CellFlag, CheckLevel, ColumnInfo, DetectedEncoding, DroppedColumn, EncodingMode, JoinPlan, KeyItem, LinkRelation, ReportConfig, ReportLink, ReportStats, ReportType, TypeDetection,
} from '../core/types';
import type { Side } from '../core/export/checkExport';
import type { PipePartCounts } from '../core/export/pipePartExport';

// The worker owns the parsed tables; the UI only ever receives summaries.
export type WorkerRequest =
  | { type: 'readCsv'; fileId: number; name: string; buffer: ArrayBuffer /* transferred */; encoding: EncodingMode }
  /** Every visible sheet becomes a report of its own; their ids are fileId, fileId + 1, … (at most MAX_SHEETS). */
  | { type: 'readXlsx'; fileId: number; name: string; buffer: ArrayBuffer /* transferred */ }
  /** Re-read a worksheet with another header row (1-based Excel row); answered with `readCsv`. */
  | { type: 'setHeaderRow'; fileId: number; headerRow: number }
  | { type: 'analyze'; token: number; configs: Record<number, ReportConfig>; links?: ReportLink[] }
  | { type: 'remove'; fileId: number }
  /** Compare keys between reports (uses the first report of each type, by file id). */
  | { type: 'check'; token: number; configs: Record<number, ReportConfig>; links?: ReportLink[] }
  /** Build the output table for a plan; the full result stays in the worker. */
  | { type: 'join'; token: number; plan: JoinPlan; configs: Record<number, ReportConfig>; links?: ReportLink[] }
  /** Full output table for the step 4 preview (the join is recomputed: the worker keeps no stale result). */
  | { type: 'joinData'; token: number; plan: JoinPlan; configs: Record<number, ReportConfig>; links?: ReportLink[] }
  /** xlsx of the output table; `rowOrder` = original row indexes to export, in order (e.g. filtered / sorted preview). */
  | { type: 'exportJoin'; token: number; plan: JoinPlan; configs: Record<number, ReportConfig>; links?: ReportLink[]; rowOrder: number[] | null; fileName: string }
  /** Build one xlsx with a sheet per target; targets refer to comparisons from the latest check. */
  | { type: 'exportCheck'; token: number; targets: { comparisonId: string; side: Side }[]; fileName: string }
  /** xlsx listing the Pipe Part rows that fit several Piperuns or none (recomputed, like exportJoin). */
  | { type: 'exportPipePart'; token: number; configs: Record<number, ReportConfig>; links?: ReportLink[]; fileName: string };

/** Ids reserved per dropped .xlsx file. */
export const MAX_SHEETS = 256;

export interface FileSummary {
  fileId: number;
  name: string;
  /** null for a worksheet. */
  encoding: DetectedEncoding | null;
  /** Worksheets only: the row used as header and the last row it may be moved to (1-based Excel rows). */
  header?: { row: number; max: number };
  decodeErrors: boolean;
  columns: ColumnInfo[];
  droppedColumns: DroppedColumn[];
  rowCount: number;
  trailingBlankRows: number;
  warnings: string[];
  detected: TypeDetection;
  guess: ReportConfig;
}

/** Preview of a comparison: counts plus the first items of each side (the full lists stay in the worker). */
export interface ComparisonSummary {
  id: string;
  level: CheckLevel;
  keyHeader: string[];
  a: { type: ReportType; label: string };
  b: { type: ReportType; label: string };
  common: number;
  onlyACount: number;
  onlyBCount: number;
  previewA: KeyItem[];
  previewB: KeyItem[];
}
/** Pipe Part -> Piperun approximate match; null when one of the two reports is not loaded. */
export type PipePartSummary = PipePartCounts | { error: string } | null;
export const CHECK_PREVIEW_LIMIT = 200;
export const JOIN_PREVIEW_ROWS = 100;

/** Reports linked by hand, per base report. */
export type LinkRelations = Record<'pipeline' | 'piperun', Partial<Record<ReportType, LinkRelation>>>;

export type WorkerResponse =
  | { type: 'readCsv'; fileId: number; summary: FileSummary }
  | { type: 'readXlsx'; fileId: number; summaries: FileSummary[]; hidden: string[] }
  | { type: 'analyze'; token: number; stats: Record<number, ReportStats>; linkRelations: LinkRelations }
  | { type: 'check'; token: number; comparisons: ComparisonSummary[]; pipePart: PipePartSummary; notes: string[] }
  | {
      type: 'join';
      token: number;
      ok: true;
      columns: { id: string; label: string }[];
      rowCount: number;
      previewRows: (string | number)[][];
      previewMeta: CellMeta[];
      flagCounts: Record<string, Partial<Record<CellFlag, number>>>;
      notes: string[];
    }
  | { type: 'join'; token: number; ok: false; errors: string[] }
  | {
      type: 'joinData';
      token: number;
      ok: true;
      columns: { id: string; label: string; agg: AggKind }[];
      rows: (string | number)[][];
      meta: CellMeta[];
      flagCounts: Record<string, Partial<Record<CellFlag, number>>>;
      notes: string[];
    }
  | { type: 'joinData'; token: number; ok: false; errors: string[] }
  | { type: 'exportJoin'; token: number; ok: true; fileName: string; bytes: Uint8Array }
  | { type: 'exportJoin'; token: number; ok: false; errors: string[] }
  | { type: 'exportCheck'; token: number; fileName: string; bytes: Uint8Array }
  | { type: 'exportPipePart'; token: number; ok: true; fileName: string; bytes: Uint8Array }
  | { type: 'exportPipePart'; token: number; ok: false; errors: string[] }
  | { type: 'error'; fileId?: number; message: string };
