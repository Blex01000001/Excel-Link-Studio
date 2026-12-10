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
