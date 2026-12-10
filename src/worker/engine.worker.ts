import { readCsv } from '../core/csv';
import type { WorkerRequest, WorkerResponse } from './protocol';

const post = (m: WorkerResponse) => (self as unknown as Worker).postMessage(m);

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  try {
    if (req.type === 'readCsv') {
      const r = readCsv(new Uint8Array(req.buffer), req.encoding);
      post({ id: req.id, type: 'readCsv', ok: true, name: req.name, ...r });
    }
  } catch (err) {
    post({ id: req.id, type: 'error', ok: false, message: err instanceof Error ? err.message : String(err) });
  }
};
