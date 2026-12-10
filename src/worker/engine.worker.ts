import { readCsv } from '../core/csv';
import { analyzeReport } from '../core/keys/analyze';
import { guessConfig } from '../core/schema/keyGuess';
import { detectReportType } from '../core/schema/reportType';
import type { ReportStats, Table } from '../core/types';
import type { WorkerRequest, WorkerResponse } from './protocol';

const post = (m: WorkerResponse) => (self as unknown as Worker).postMessage(m);
const tables = new Map<number, Table>();

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  try {
    if (req.type === 'readCsv') {
      const r = readCsv(new Uint8Array(req.buffer), req.encoding);
      tables.set(req.fileId, r.table);
      const detected = detectReportType(r.table.columns);
      post({
        type: 'readCsv',
        fileId: req.fileId,
        summary: {
          fileId: req.fileId,
          name: req.name,
          encoding: r.encoding,
          decodeErrors: r.decodeErrors,
          columns: r.table.columns,
          droppedColumns: r.table.droppedColumns,
          rowCount: r.table.rows.length,
          trailingBlankRows: r.table.trailingBlankRows,
          warnings: r.table.warnings,
          detected,
          guess: guessConfig(detected.type, r.table.columns),
        },
      });
    } else if (req.type === 'analyze') {
      const stats: Record<number, ReportStats> = {};
      for (const [id, cfg] of Object.entries(req.configs)) {
        const t = tables.get(Number(id));
        if (t) stats[Number(id)] = analyzeReport(t, cfg);
      }
      post({ type: 'analyze', token: req.token, stats });
    } else if (req.type === 'remove') {
      tables.delete(req.fileId);
    }
  } catch (err) {
    post({ type: 'error', fileId: 'fileId' in req ? req.fileId : undefined, message: err instanceof Error ? err.message : String(err) });
  }
};
