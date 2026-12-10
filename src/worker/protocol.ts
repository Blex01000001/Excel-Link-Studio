import type {
  CheckLevel, ColumnInfo, DetectedEncoding, DroppedColumn, EncodingMode, KeyItem, ReportConfig, ReportStats, ReportType, TypeDetection,
} from '../core/types';
import type { Side } from '../core/export/checkExport';

// The worker owns the parsed tables; the UI only ever receives summaries.
export type WorkerRequest =
  | { type: 'readCsv'; fileId: number; name: string; buffer: ArrayBuffer /* transferred */; encoding: EncodingMode }
  | { type: 'analyze'; token: number; configs: Record<number, ReportConfig> }
  | { type: 'remove'; fileId: number }
  /** Compare keys between reports (uses the first report of each type, by file id). */
  | { type: 'check'; token: number; configs: Record<number, ReportConfig> }
  /** Build one xlsx with a sheet per target; targets refer to comparisons from the latest check. */
  | { type: 'exportCheck'; token: number; targets: { comparisonId: string; side: Side }[]; fileName: string };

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
export const CHECK_PREVIEW_LIMIT = 200;

export type WorkerResponse =
  | { type: 'readCsv'; fileId: number; summary: FileSummary }
  | { type: 'analyze'; token: number; stats: Record<number, ReportStats> }
  | { type: 'check'; token: number; comparisons: ComparisonSummary[]; notes: string[] }
  | { type: 'exportCheck'; token: number; fileName: string; bytes: Uint8Array }
  | { type: 'error'; fileId?: number; message: string };
