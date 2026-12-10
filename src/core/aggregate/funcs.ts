import type { AggKind, CellFlag } from '../types';

export const MARKER: Record<CellFlag, string> = {
  ambiguous: '無法唯一對應',
  mixedUnit: '單位不一致',
  nonNumeric: '含非數字值',
};

export interface AggOutput {
  v: string | number;
  unit?: string;
  flag?: CellFlag;
}

const NUM = /^[+-]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;

/** Strict number parser: plain decimals (optionally with thousands commas); anything else is not a number. */
export function parseNumber(s: string): number | null {
  const t = s.trim();
  return NUM.test(t) ? Number(t.replace(/,/g, '')) : null;
}

/** Removes float noise such as 0.1 + 0.2. */
const clean = (n: number): number => Number(n.toPrecision(15));

/**
 * Aggregate the values of one output column for the rows linked to one base row.
 *  - count        number of linked rows (not of non-blank values)
 *  - first / none value of the first linked row in file order ('' when there is none)
 *  - distinctJoin distinct non-blank values in order of appearance, joined by `sep`
 *  - sum          numbers only; a non-numeric value flags the cell
 *  - max / min    numeric if every value is numeric, otherwise plain text comparison
 * With no linked rows everything is '' except count, which is 0.
 * `units` (parallel to `values`) is checked for sum / max / min: one unit is returned, several flag the cell.
 */
export function aggregate(kind: AggKind, values: string[], units: string[] | null, sep = ', '): AggOutput {
  switch (kind) {
    case 'count':
      return { v: values.length };
    case 'none':
    case 'first':
      return { v: values.length ? values[0] : '' };
    case 'distinctJoin': {
      const seen = new Set<string>();
      for (const v of values) if (v.trim() !== '') seen.add(v);
      return { v: [...seen].join(sep) };
    }
    case 'sum':
    case 'max':
    case 'min':
      return numeric(kind, values, units);
  }
}

function numeric(kind: 'sum' | 'max' | 'min', values: string[], units: string[] | null): AggOutput {
  const idx: number[] = [];
  values.forEach((v, i) => { if (v.trim() !== '') idx.push(i); });
  if (idx.length === 0) return { v: '' };

  const nums = idx.map((i) => parseNumber(values[i]));
  if (nums.some((n) => n === null)) {
    if (kind === 'sum') return { v: MARKER.nonNumeric, flag: 'nonNumeric' };
    // max / min over text (dates, tags, …)
    const texts = idx.map((i) => values[i].trim());
    return { v: texts.reduce((a, b) => ((kind === 'max' ? b > a : b < a) ? b : a)) };
  }

  let unit: string | undefined;
  if (units) {
    const seen = new Map<string, string>(); // lower-case -> first spelling
    for (const i of idx) {
      const u = (units[i] ?? '').trim();
      if (!seen.has(u.toLowerCase())) seen.set(u.toLowerCase(), u);
    }
    if (seen.size > 1) return { v: MARKER.mixedUnit, flag: 'mixedUnit' };
    const only = [...seen.values()][0];
    if (only) unit = only;
  }
  const ns = nums as number[];
  // reduce, not Math.max(...ns): one base row can link to 100,000+ rows and spreading them overflows the stack.
  const v = ns.reduce(kind === 'sum' ? (a, b) => a + b : kind === 'max' ? (a, b) => (b > a ? b : a) : (a, b) => (b < a ? b : a));
  return unit ? { v: clean(v), unit } : { v: clean(v) };
}

/** "9100 MM" style text for display / text exports. */
export function formatCell(v: string | number, unit?: string): string {
  return unit ? `${v} ${unit}` : String(v);
}
