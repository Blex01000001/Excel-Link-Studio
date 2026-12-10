import type { DetectedEncoding, EncodingMode, Table } from '../core/types';

// Messages exchanged between the UI thread and the engine worker.
export type WorkerRequest = {
  id: number;
  type: 'readCsv';
  name: string;
  /** Transferred (not copied) to the worker. */
  buffer: ArrayBuffer;
  encoding: EncodingMode;
};

export type WorkerResponse =
  | { id: number; type: 'readCsv'; ok: true; name: string; table: Table; encoding: DetectedEncoding; decodeErrors: boolean }
  | { id: number; type: 'error'; ok: false; message: string };
