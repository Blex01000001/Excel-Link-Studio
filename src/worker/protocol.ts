import type {
  ColumnInfo, DetectedEncoding, DroppedColumn, EncodingMode, ReportConfig, ReportStats, TypeDetection,
} from '../core/types';

// The worker owns the parsed tables; the UI only ever receives summaries.
export type WorkerRequest =
  | { type: 'readCsv'; fileId: number; name: string; buffer: ArrayBuffer /* transferred */; encoding: EncodingMode }
  | { type: 'analyze'; token: number; configs: Record<number, ReportConfig> }
  | { type: 'remove'; fileId: number };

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

export type WorkerResponse =
  | { type: 'readCsv'; fileId: number; summary: FileSummary }
  | { type: 'analyze'; token: number; stats: Record<number, ReportStats> }
  | { type: 'error'; fileId?: number; message: string };
