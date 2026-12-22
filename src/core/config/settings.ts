import type { AggKind, JoinPlan, OutputColumn, ReportConfig, ReportLink, ReportType } from '../types';
import { LINK_PAIRS } from '../join/links';

/**
 * Settings file. It stores names only (reports' columns, the plan), never report data,
 * so it can be shared and reused for the next batch of exports.
 */
export const SETTINGS_APP = 'excel-link-studio';
export const SETTINGS_VERSION = 1;

export interface ReportSetting {
  type: ReportType;
  /** Column names the report had when saved; used to recognise the same report layout. */
  headerSignature: string[];
  keyColumns: ReportConfig['keyColumns'];
  matchColumns: ReportConfig['matchColumns'];
}

export interface Settings {
  app: typeof SETTINGS_APP;
  version: number;
  reports: ReportSetting[];
  /** Column pairs chosen by the user; absent in files saved before this existed. */
  links?: ReportLink[];
  plan: {
    base: JoinPlan['base'] | null;
    outputs: OutputColumn[];
    separator?: string;
  };
}

const TYPES: ReportType[] = ['pipeline', 'piperun', 'pipepart', 'instrument', 'support', 'unknown'];
const AGGS: AggKind[] = ['none', 'count', 'sum', 'max', 'min', 'first', 'distinctJoin'];
const LEVELS = ['pipeline', 'piperun'];

export function buildSettings(reports: ReportSetting[], plan: Settings['plan'], links: ReportLink[] = []): Settings {
  return { app: SETTINGS_APP, version: SETTINGS_VERSION, reports, ...(links.length ? { links } : {}), plan };
}

export type ParseResult = { ok: true; settings: Settings } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const nameOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';

/** Parse and check a settings file; the error names the first thing that is wrong. */
export function parseSettings(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: '不是有效的 JSON 檔案' };
  }
  const bad = (msg: string): ParseResult => ({ ok: false, error: msg });
  if (!isObj(raw) || raw.app !== SETTINGS_APP) return bad('這不是 Excel Link Studio 的設定檔');
  if (typeof raw.version !== 'number' || raw.version > SETTINGS_VERSION) return bad(`不支援的設定檔版本：${String(raw.version)}`);
  if (!Array.isArray(raw.reports)) return bad('缺少 reports');
  if (!isObj(raw.plan)) return bad('缺少 plan');

  const reports: ReportSetting[] = [];
  for (const [i, r] of raw.reports.entries()) {
    const at = `reports[${i}]`;
    if (!isObj(r) || !TYPES.includes(r.type as ReportType)) return bad(`${at}.type 不正確`);
    if (!Array.isArray(r.headerSignature) || !r.headerSignature.every((x) => typeof x === 'string')) return bad(`${at}.headerSignature 不正確`);
    const k = r.keyColumns, m = r.matchColumns;
    if (!isObj(k) || !nameOrNull(k.pipeline) || !nameOrNull(k.piperun)) return bad(`${at}.keyColumns 不正確`);
    if (!isObj(m) || !nameOrNull(m.npd) || !nameOrNull(m.class)) return bad(`${at}.matchColumns 不正確`);
    reports.push({
      type: r.type as ReportType,
      headerSignature: r.headerSignature as string[],
      keyColumns: { pipeline: k.pipeline, piperun: k.piperun },
      matchColumns: { npd: m.npd, class: m.class },
    });
  }

  const links: ReportLink[] = [];
  if (raw.links !== undefined) {
    if (!Array.isArray(raw.links)) return bad('links 不正確');
    for (const [i, l] of raw.links.entries()) {
      const pairs: unknown = isObj(l) ? l.pairs : null;
      if (
        !isObj(l) || !LINK_PAIRS.some(([a, b]) => a === l.a && b === l.b) || links.some((x) => x.a === l.a && x.b === l.b) ||
        !Array.isArray(pairs) || !pairs.every((x) => isObj(x) && typeof x.a === 'string' && typeof x.b === 'string')
      ) return bad(`links[${i}] 不正確`);
      links.push({ a: l.a as ReportType, b: l.b as ReportType, pairs: pairs.map((x) => ({ a: x.a, b: x.b })) });
    }
  }

  const p = raw.plan;
  let base: Settings['plan']['base'] = null;
  if (p.base !== null && p.base !== undefined) {
    if (!isObj(p.base) || !TYPES.includes(p.base.report as ReportType) || !LEVELS.includes(p.base.level as string)) return bad('plan.base 不正確');
    base = { report: p.base.report as ReportType, level: p.base.level as 'pipeline' | 'piperun' };
  }
  if (!Array.isArray(p.outputs)) return bad('plan.outputs 不正確');
  const outputs: OutputColumn[] = [];
  const ids = new Set<string>();
  for (const [i, o] of p.outputs.entries()) {
    const at = `plan.outputs[${i}]`;
    if (!isObj(o)) return bad(`${at} 不正確`);
    if (typeof o.id !== 'string' || o.id === '') return bad(`${at}.id 不正確`);
    if (ids.has(o.id)) return bad(`${at}.id「${o.id}」重複`);
    ids.add(o.id);
    if (!TYPES.includes(o.source as ReportType)) return bad(`${at}.source 不正確`);
    if (typeof o.column !== 'string' || typeof o.label !== 'string') return bad(`${at}.column / label 不正確`);
    if (!AGGS.includes(o.agg as AggKind)) return bad(`${at}.agg 的值「${String(o.agg)}」不正確`);
    if (o.unitColumn !== undefined && !nameOrNull(o.unitColumn)) return bad(`${at}.unitColumn 不正確`);
    outputs.push({
      id: o.id, source: o.source as ReportType, column: o.column, label: o.label, agg: o.agg as AggKind,
      ...(o.unitColumn !== undefined ? { unitColumn: o.unitColumn } : {}),
    });
  }
  if (p.separator !== undefined && typeof p.separator !== 'string') return bad('plan.separator 不正確');

  return {
    ok: true,
    settings: {
      app: SETTINGS_APP,
      version: raw.version,
      reports,
      ...(links.length ? { links } : {}),
      plan: { base, outputs, ...(typeof p.separator === 'string' ? { separator: p.separator } : {}) },
    },
  };
}

export interface MatchedReport {
  entry: ReportSetting;
  /** True when the column names are exactly the ones saved. */
  exact: boolean;
}

/**
 * Which saved entry fits a loaded report: the one with the same column names, else the first one of
 * the report's detected type.
 */
export function matchReport(entries: ReportSetting[], columnNames: string[], detectedType: ReportType): MatchedReport | null {
  const set = new Set(columnNames);
  const exact = entries.find((e) => e.headerSignature.length === set.size && e.headerSignature.every((n) => set.has(n)));
  if (exact) return { entry: exact, exact: true };
  const byType = detectedType === 'unknown' ? undefined : entries.find((e) => e.type === detectedType);
  return byType ? { entry: byType, exact: false } : null;
}

/** Saved columns that the loaded report does not have are dropped (null) and listed in `missing`. */
export function applyEntry(entry: ReportSetting, columnNames: string[]): { config: ReportConfig; missing: string[] } {
  const have = new Set(columnNames);
  const missing: string[] = [];
  const keep = (n: string | null): string | null => {
    if (n === null) return null;
    if (have.has(n)) return n;
    missing.push(n);
    return null;
  };
  return {
    config: {
      type: entry.type,
      keyColumns: { pipeline: keep(entry.keyColumns.pipeline), piperun: keep(entry.keyColumns.piperun) },
      matchColumns: { npd: keep(entry.matchColumns.npd), class: keep(entry.matchColumns.class) },
    },
    missing,
  };
}
