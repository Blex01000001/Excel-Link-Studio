import Papa from 'papaparse';
import type { WorkerRequest, WorkerResponse } from './protocol';

// Stage 0: prove that a worker can be inlined and can use bundled libraries.
self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  if (req.type === 'ping') {
    const rows = Papa.parse<string[]>(req.payload, { header: false }).data;
    const res: WorkerResponse = { id: req.id, type: 'pong', payload: JSON.stringify(rows) };
    (self as unknown as Worker).postMessage(res);
  }
};
