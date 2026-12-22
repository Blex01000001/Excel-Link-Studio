import { normalizeKey } from '../keys/normalize';
import { TYPE_LABEL } from '../schema/labels';
import type { ColumnPair, ReportConfig, ReportLink, ReportType, Table } from '../types';

/** Report pairs whose columns can be linked. The first one of each pair is the base when it is used in step 3. */
export const LINK_PAIRS: readonly (readonly [ReportType, ReportType])[] = [
  ['pipeline', 'piperun'], ['pipeline', 'pipepart'], ['pipeline', 'instrument'], ['pipeline', 'support'],
  ['piperun', 'support'], ['piperun', 'pipepart'], ['piperun', 'instrument'],
];

/** The columns that are matched when the user has not chosen any; '' where the report's column is not set. */
export function autoPairs(a: ReportType, b: ReportType, ca: ReportConfig, cb: ReportConfig): ColumnPair[] {
  if (a === 'piperun' && b === 'instrument') return []; // Instrument reports have no Piperun
  const pair = (x: string | null, y: string | null): ColumnPair => ({ a: x ?? '', b: y ?? '' });
  const out = [pair(ca.keyColumns.pipeline, cb.keyColumns.pipeline)];
  if (a === 'piperun' && b === 'support') out.push(pair(ca.keyColumns.piperun, cb.keyColumns.piperun));
  if (a === 'piperun' && b === 'pipepart') {
    out.push(pair(ca.matchColumns.npd, cb.matchColumns.npd), pair(ca.matchColumns.class, cb.matchColumns.class));
  }
  return out;
}

export const findLink = (links: ReportLink[], a: ReportType, b: ReportType): ReportLink | undefined =>
  links.find((l) => l.a === a && l.b === b);

/** Replace (or with null: remove) the user's pairs of one link. */
export function setLink(links: ReportLink[], a: ReportType, b: ReportType, pairs: ColumnPair[] | null): ReportLink[] {
  const rest = links.filter((l) => !(l.a === a && l.b === b));
  return pairs ? [...rest, { a, b, pairs }] : rest;
}

export const isComplete = (p: ColumnPair): boolean => p.a !== '' && p.b !== '';

export interface LinkColumns {
  /** Column indexes in the first / second report asked for; same length, at least one. */
  a: number[];
  b: number[];
  names: ColumnPair[];
}

interface Side { type: ReportType; table: Table }

/**
 * Column indexes of the user's link between two reports, in the order asked for.
 * null = the user has not changed this link; string = it cannot be used. Half-filled pairs are ignored.
 */
export function customColumns(links: ReportLink[], a: Side, b: Side): LinkColumns | string | null {
  const direct = findLink(links, a.type, b.type);
  const link = direct ?? findLink(links, b.type, a.type);
  if (!link) return null;
  const names = link.pairs.filter(isComplete).map((p) => (direct ? p : { a: p.b, b: p.a }));
  const what = `「${TYPE_LABEL[link.a]} ⇄ ${TYPE_LABEL[link.b]}」`;
  if (names.length === 0) return `${what}尚未指定對應欄位，請在步驟 2 選擇`;
  const missing: string[] = [];
  const find = (s: Side, name: string) => {
    const i = s.table.columns.findIndex((c) => c.name === name);
    if (i < 0) missing.push(`${TYPE_LABEL[s.type]} 報表的「${name}」`);
    return i;
  };
  const cols = { a: names.map((p) => find(a, p.a)), b: names.map((p) => find(b, p.b)), names };
  return missing.length ? `${what}的對應欄位找不到：${[...new Set(missing)].join('、')}` : cols;
}

/** Key parts of a row, or null when one of them is blank (blank never matches anything). */
export function keyParts(row: string[], cols: number[]): string[] | null {
  const parts = cols.map((i) => normalizeKey(row[i]));
  return parts.includes('') ? null : parts;
}

export const joinParts = (parts: string[]): string => parts.join('\u0001');
