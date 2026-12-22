import { readCsv } from '../core/csv';
import { buildTable } from '../core/csv/table';
import { readWorkbook, type Sheet } from '../core/xlsx/read';
import { guessHeaderRow } from '../core/schema/headerRow';
import { analyzeReport } from '../core/keys/analyze';
import { guessConfig } from '../core/schema/keyGuess';
import { detectReportType } from '../core/schema/reportType';
import { matchPipeParts } from '../core/aggregate/link';
import { linkRelations, runJoin } from '../core/aggregate/plan';
import { planComparisons, type ReportInput } from '../core/join/check';
import { checkSheet } from '../core/export/checkExport';
import { joinSheets } from '../core/export/joinExport';
import { countMatches, pipePartSheets } from '../core/export/pipePartExport';
import { buildXlsx } from '../core/export/xlsx';
import type { Comparison, ReportConfig, ReportLink, ReportStats, ReportType, Table } from '../core/types';
import { CHECK_PREVIEW_LIMIT, JOIN_PREVIEW_ROWS, MAX_SHEETS, type FileSummary, type PipePartSummary, type WorkerRequest, type WorkerResponse } from './protocol';

/** Raw cells of loaded worksheets, kept so that the header row can be changed. */
const sheets = new Map<number, { label: string; sheet: Sheet }>();
const post = (m: WorkerResponse) => (self as unknown as Worker).postMessage(m);
const tables = new Map<number, Table>();
/** Full results of the latest check, kept for export. */
let lastComparisons = new Map<string, Comparison>();

function addTable(fileId: number, name: string, table: Table, source: Pick<FileSummary, 'encoding' | 'decodeErrors' | 'header'>): FileSummary {
  tables.set(fileId, table);
  const detected = detectReportType(table.columns);
  return {
    fileId,
    name,
    ...source,
    columns: table.columns,
    droppedColumns: table.droppedColumns,
    rowCount: table.rows.length,
    trailingBlankRows: table.trailingBlankRows,
    warnings: table.warnings,
    detected,
    guess: guessConfig(detected.type, table.columns),
  };
}

function addSheet(fileId: number, headerRow: number): FileSummary {
  const { label, sheet } = sheets.get(fileId)!;
  const max = sheet.grid.length;
  const row = Math.min(Math.max(0, headerRow), max - 1);
  return addTable(fileId, label, buildTable(sheet.grid, sheet.warnings, row), { encoding: null, decodeErrors: false, header: { row: row + 1, max } });
}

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

function pipePartSummary({ pipepart, piperun }: Partial<Record<ReportType, ReportInput>>, links?: ReportLink[]): PipePartSummary {
  if (!pipepart || !piperun) return null;
  const m = matchPipeParts(pipepart, piperun, links);
  return typeof m === 'string' ? { error: m } : countMatches(m);
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  try {
    if (req.type === 'readCsv') {
      const r = readCsv(new Uint8Array(req.buffer), req.encoding);
      const summary = addTable(req.fileId, req.name, r.table, { encoding: r.encoding, decodeErrors: r.decodeErrors });
      post({ type: 'readCsv', fileId: req.fileId, summary });
    } else if (req.type === 'readXlsx') {
      const wb = readWorkbook(new Uint8Array(req.buffer));
      if (wb.sheets.length === 0) throw new Error('檔案裡沒有可讀取的工作表');
      const summaries = wb.sheets.slice(0, MAX_SHEETS).map((s, i) => {
        const id = req.fileId + i;
        sheets.set(id, { label: `${req.name}［${s.name}］`, sheet: s });
        return addSheet(id, guessHeaderRow(s.grid));
      });
      post({ type: 'readXlsx', fileId: req.fileId, summaries, hidden: wb.hidden });
    } else if (req.type === 'setHeaderRow') {
      post({ type: 'readCsv', fileId: req.fileId, summary: addSheet(req.fileId, req.headerRow - 1) });
    } else if (req.type === 'analyze') {
      const stats: Record<number, ReportStats> = {};
      for (const [id, cfg] of Object.entries(req.configs)) {
        const t = tables.get(Number(id));
        if (t) stats[Number(id)] = analyzeReport(t, cfg);
      }
      const { reports } = selectReports(req.configs);
      const links = req.links ?? [];
      post({
        type: 'analyze',
        token: req.token,
        stats,
        linkRelations: {
          pipeline: linkRelations({ report: 'pipeline', level: 'pipeline' }, reports, links),
          piperun: linkRelations({ report: 'piperun', level: 'piperun' }, reports, links),
        },
      });
    } else if (req.type === 'remove') {
      tables.delete(req.fileId);
      sheets.delete(req.fileId);
    } else if (req.type === 'check') {
      const { reports, notes } = selectReports(req.configs);
      const plan = planComparisons(reports, req.links);
      lastComparisons = new Map(plan.comparisons.map((c) => [c.id, c]));
      post({
        type: 'check',
        token: req.token,
        notes: notes.concat(plan.notes),
        pipePart: pipePartSummary(reports, req.links),
        comparisons: plan.comparisons.map((c) => ({
          id: c.id, level: c.level, keyHeader: c.keyHeader, a: c.a, b: c.b, common: c.common,
          onlyACount: c.onlyA.length, onlyBCount: c.onlyB.length,
          previewA: c.onlyA.slice(0, CHECK_PREVIEW_LIMIT), previewB: c.onlyB.slice(0, CHECK_PREVIEW_LIMIT),
        })),
      });
    } else if (req.type === 'join') {
      const { reports } = selectReports(req.configs);
      const outcome = runJoin(req.plan, reports, req.links);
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
      const outcome = runJoin(req.plan, selectReports(req.configs).reports, req.links);
      if (!outcome.ok) post({ type: 'joinData', token: req.token, ok: false, errors: outcome.errors });
      else {
        const r = outcome.result;
        post({ type: 'joinData', token: req.token, ok: true, columns: r.columns, rows: r.rows, meta: r.meta, flagCounts: r.flagCounts, notes: r.notes });
      }
    } else if (req.type === 'exportJoin') {
      const outcome = runJoin(req.plan, selectReports(req.configs).reports, req.links);
      if (!outcome.ok) post({ type: 'exportJoin', token: req.token, ok: false, errors: outcome.errors });
      else {
        const bytes = buildXlsx(joinSheets(outcome.result, req.plan, req.rowOrder ?? undefined));
        post({ type: 'exportJoin', token: req.token, ok: true, fileName: req.fileName, bytes });
      }
    } else if (req.type === 'exportPipePart') {
      const { pipepart, piperun } = selectReports(req.configs).reports;
      const m = pipepart && piperun ? matchPipeParts(pipepart, piperun, req.links) : '需要同時載入 Pipe Part Length 與 Piperun 報表';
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
