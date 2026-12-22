import type {
  AggKind, CellMeta, CellFlag, CheckLevel, ColumnInfo, DetectedEncoding, DroppedColumn, EncodingMode, JoinPlan, KeyItem, ReportConfig, ReportStats, ReportType, TypeDetection,
} from '../core/types';
import type { Side } from '../core/export/checkExport';
import type { PipePartCounts } from '../core/export/pipePartExport';

// The worker owns the parsed tables; the UI only ever receives summaries.
export type WorkerRequest =
  | { type: 'readCsv'; fileId: number; name: string; buffer: ArrayBuffer /* transferred */; encoding: EncodingMode }
  | { type: 'analyze'; token: number; configs: Record<number, ReportConfig> }
  | { type: 'remove'; fileId: number }
  /** Compare keys between reports (uses the first report of each type, by file id). */
  | { type: 'check'; token: number; configs: Record<number, ReportConfig> }
  /** Build the output table for a plan; the full result stays in the worker. */
  | { type: 'join'; token: number; plan: JoinPlan; configs: Record<number, ReportConfig> }
  /** Full output table for the step 4 preview (the join is recomputed: the worker keeps no stale result). */
  | { type: 'joinData'; token: number; plan: JoinPlan; configs: Record<number, ReportConfig> }
  /** xlsx of the output table; `rowOrder` = original row indexes to export, in order (e.g. filtered / sorted preview). */
  | { type: 'exportJoin'; token: number; plan: JoinPlan; configs: Record<number, ReportConfig>; rowOrder: number[] | null; fileName: string }
  /** Build one xlsx with a sheet per target; targets refer to comparisons from the latest check. */
  | { type: 'exportCheck'; token: number; targets: { comparisonId: string; side: Side }[]; fileName: string }
  /** xlsx listing the Pipe Part rows that fit several Piperuns or none (recomputed, like exportJoin). */
  | { type: 'exportPipePart'; token: number; configs: Record<number, ReportConfig>; fileName: string };

export interface FileSummary {
  fileId: number;
  name: string;
  encoding: DetectedEncoding;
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

export type WorkerResponse =
  | { type: 'readCsv'; fileId: number; summary: FileSummary }
  | { type: 'analyze'; token: number; stats: Record<number, ReportStats> }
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
