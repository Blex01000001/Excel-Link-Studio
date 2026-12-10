import { readCsv } from '../core/csv';
import { analyzeReport } from '../core/keys/analyze';
import { guessConfig } from '../core/schema/keyGuess';
import { detectReportType } from '../core/schema/reportType';
import { planComparisons, type ReportInput } from '../core/join/check';
import { checkSheet } from '../core/export/checkExport';
import { buildXlsx } from '../core/export/xlsx';
import type { Comparison, ReportStats, ReportType, Table } from '../core/types';
import { CHECK_PREVIEW_LIMIT, type WorkerRequest, type WorkerResponse } from './protocol';

const post = (m: WorkerResponse) => (self as unknown as Worker).postMessage(m);
const tables = new Map<number, Table>();
/** Full results of the latest check, kept for export. */
let lastComparisons = new Map<string, Comparison>();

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
    } else if (req.type === 'check') {
      const reports: Partial<Record<ReportType, ReportInput>> = {};
      const ids = Object.keys(req.configs).map(Number).sort((a, b) => a - b); // first dropped wins
      const notes: string[] = [];
      for (const id of ids) {
        const cfg = req.configs[id];
        const table = tables.get(id);
        if (!table) continue;
        if (cfg.type === 'unknown') notes.push('有未辨識類型的報表，未參與比對');
        else if (!reports[cfg.type]) reports[cfg.type] = { type: cfg.type, table, config: cfg };
      }
      const plan = planComparisons(reports);
      lastComparisons = new Map(plan.comparisons.map((c) => [c.id, c]));
      post({
        type: 'check',
        token: req.token,
        notes: [...new Set(notes)].concat(plan.notes),
        comparisons: plan.comparisons.map((c) => ({
          id: c.id, level: c.level, a: c.a, b: c.b, common: c.common,
          onlyACount: c.onlyA.length, onlyBCount: c.onlyB.length,
          previewA: c.onlyA.slice(0, CHECK_PREVIEW_LIMIT), previewB: c.onlyB.slice(0, CHECK_PREVIEW_LIMIT),
        })),
      });
    } else if (req.type === 'exportCheck') {
      const sheets = req.targets.flatMap((t) => {
        const c = lastComparisons.get(t.comparisonId);
        return c ? [checkSheet(c, t.side)] : [];
      });
      if (sheets.length === 0) throw new Error('沒有可匯出的內容，請重新整理比對結果');
      const bytes = buildXlsx(sheets);
      post({ type: 'exportCheck', token: req.token, fileName: req.fileName, bytes });
    }
  } catch (err) {
    post({ type: 'error', fileId: 'fileId' in req ? req.fileId : undefined, message: err instanceof Error ? err.message : String(err) });
  }
};
