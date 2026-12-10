import type { DetectedEncoding, EncodingMode, Table } from '../types';
import { decodeBytes } from './decode';
import { parseCsv } from './parse';

export interface ReadCsvResult {
  table: Table;
  encoding: DetectedEncoding;
  /** True when the chosen encoding produced undecodable bytes. */
  decodeErrors: boolean;
}

export function readCsv(bytes: Uint8Array, mode: EncodingMode = 'auto'): ReadCsvResult {
  const d = decodeBytes(bytes, mode);
  return { table: parseCsv(d.text), encoding: d.encoding, decodeErrors: d.hadErrors };
}

export { decodeBytes, parseCsv };
