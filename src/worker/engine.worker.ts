import { readCsv } from '../core/csv';
import { analyzeReport } from '../core/keys/analyze';
import { guessConfig } from '../core/schema/keyGuess';
import { detectReportType } from '../core/schema/reportType';
import { matchPipeParts } from '../core/aggregate/link';
import { runJoin } from '../core/aggregate/plan';
import { planComparisons, type ReportInput } from '../core/join/check';
import { checkSheet } from '../core/export/checkExport';
import { joinSheets } from '../core/export/joinExport';
import { countMatches, pipePartSheets } from '../core/export/pipePartExport';
import { buildXlsx } from '../core/export/xlsx';
import type { Comparison, ReportConfig, ReportStats, ReportType, Table } from '../core/types';
import { CHECK_PREVIEW_LIMIT, JOIN_PREVIEW_ROWS, type PipePartSummary, type WorkerRequest, type WorkerResponse } from './protocol';

const post = (m: WorkerResponse) => (self as unknown as Worker).postMessage(m);
const tables = new Map<number, Table>();
/** Full results of the latest check, kept for export. */
let lastComparisons = new Map<string, Comparison>();

/** First report of each type (lowest file id wins); unknown types are skipped. */
function selectReports(configs: Record<number, ReportConfig>): { reports: Partial<Record<ReportType, ReportInput>>; notes: string[] } {
  const reports: Partial<Record<ReportType, ReportInput>> = {};
  const notes: string[] = [];
  for (const id of Object.keys(configs).map(Number).sort((a, b) => a - b)) {
    const cfg = configs[id];
    const table = tables.get(id);
    if (!table) continue;
    if (cfg.type === 'unknown') notes.push('有未辨識類型的報表，未參與比對');
    else if (!reports[cfg.type]) reports[cfg.type] = { type: cfg.type, table, config: cfg };
  }
  return { reports, notes: [...new Set(notes)] };
}

function pipePartSummary({ pipepart, piperun }: Partial<Record<ReportType, ReportInput>>): PipePartSummary {
  if (!pipepart || !piperun) return null;
  const m = matchPipeParts(pipepart, piperun);
  return typeof m === 'string' ? { error: m } : countMatches(m);
}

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
      const { reports, notes } = selectReports(req.configs);
      const plan = planComparisons(reports);
      lastComparisons = new Map(plan.comparisons.map((c) => [c.id, c]));
      post({
        type: 'check',
        token: req.token,
        notes: notes.concat(plan.notes),
        pipePart: pipePartSummary(reports),
        comparisons: plan.comparisons.map((c) => ({
          id: c.id, level: c.level, a: c.a, b: c.b, common: c.common,
          onlyACount: c.onlyA.length, onlyBCount: c.onlyB.length,
          previewA: c.onlyA.slice(0, CHECK_PREVIEW_LIMIT), previewB: c.onlyB.slice(0, CHECK_PREVIEW_LIMIT),
        })),
      });
    } else if (req.type === 'join') {
      const { reports } = selectReports(req.configs);
      const outcome = runJoin(req.plan, reports);
      if (!outcome.ok) {
        post({ type: 'join', token: req.token, ok: false, errors: outcome.errors });
      } else {
        const r = outcome.result;
        post({
          type: 'join',
          token: req.token,
          ok: true,
          columns: r.columns.map(({ id, label }) => ({ id, label })),
          rowCount: r.rows.length,
          previewRows: r.rows.slice(0, JOIN_PREVIEW_ROWS),
          previewMeta: r.meta.filter((m) => m.row < JOIN_PREVIEW_ROWS),
          flagCounts: r.flagCounts,
          notes: r.notes,
        });
      }
    } else if (req.type === 'joinData') {
      const outcome = runJoin(req.plan, selectReports(req.configs).reports);
      if (!outcome.ok) post({ type: 'joinData', token: req.token, ok: false, errors: outcome.errors });
      else {
        const r = outcome.result;
        post({ type: 'joinData', token: req.token, ok: true, columns: r.columns, rows: r.rows, meta: r.meta, flagCounts: r.flagCounts, notes: r.notes });
      }
    } else if (req.type === 'exportJoin') {
      const outcome = runJoin(req.plan, selectReports(req.configs).reports);
      if (!outcome.ok) post({ type: 'exportJoin', token: req.token, ok: false, errors: outcome.errors });
      else {
        const bytes = buildXlsx(joinSheets(outcome.result, req.plan, req.rowOrder ?? undefined));
        post({ type: 'exportJoin', token: req.token, ok: true, fileName: req.fileName, bytes });
      }
    } else if (req.type === 'exportPipePart') {
      const { pipepart, piperun } = selectReports(req.configs).reports;
      const m = pipepart && piperun ? matchPipeParts(pipepart, piperun) : '需要同時載入 Pipe Part Length 與 Piperun 報表';
      if (typeof m === 'string') post({ type: 'exportPipePart', token: req.token, ok: false, errors: [m] });
      else post({ type: 'exportPipePart', token: req.token, ok: true, fileName: req.fileName, bytes: buildXlsx(pipePartSheets(pipepart!.table, m)) });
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
