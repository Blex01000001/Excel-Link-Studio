import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { aggregate, formatCell, parseNumber } from '../src/core/aggregate/funcs';
import { guessUnitColumn } from '../src/core/schema/keyGuess';
import { readCsv } from '../src/core/csv';

describe('parseNumber', () => {
  it.each([['1200', 1200], ['-3.5', -3.5], ['1,200', 1200], [' 7 ', 7], ['0.75', 0.75]])('%s', (s, n) => expect(parseNumber(s)).toBe(n));
  it.each(['', 'abc', '12 MM', '1e5', '1.', '.5', '1,20', '01-02'])('%j is not a number', (s) => expect(parseNumber(s)).toBeNull());
});

describe('aggregate', () => {
  it('count counts linked rows, 0 when none', () => {
    expect(aggregate('count', ['a', '', 'c'], null)).toEqual({ v: 3 });
    expect(aggregate('count', [], null)).toEqual({ v: 0 });
  });
  it('first / none take the first row in file order', () => {
    expect(aggregate('first', ['x', 'y'], null)).toEqual({ v: 'x' });
    expect(aggregate('none', ['', 'y'], null)).toEqual({ v: '' });
    expect(aggregate('first', [], null)).toEqual({ v: '' });
  });
  it('distinctJoin: distinct, non-blank, in order, with the separator', () => {
    expect(aggregate('distinctJoin', ['b', 'a', 'b', '', ' '], null)).toEqual({ v: 'b, a' });
    expect(aggregate('distinctJoin', ['b', 'a'], null, '|')).toEqual({ v: 'b|a' });
    expect(aggregate('distinctJoin', [], null)).toEqual({ v: '' });
  });
  it('keeps text values like 01 and D201ND as they are', () => {
    expect(aggregate('distinctJoin', ['01', 'D201ND', '01'], null)).toEqual({ v: '01, D201ND' });
    expect(aggregate('first', ['01'], null)).toEqual({ v: '01' });
  });
  it('sum / max / min on numbers, blanks skipped, float noise removed', () => {
    expect(aggregate('sum', ['6000', '2400', '', '600', '100'], null)).toEqual({ v: 9100 });
    expect(aggregate('sum', ['0.1', '0.2'], null)).toEqual({ v: 0.3 });
    expect(aggregate('max', ['9', '10', '2'], null)).toEqual({ v: 10 });
    expect(aggregate('min', ['9', '10', '2'], null)).toEqual({ v: 2 });
  });
  it('no values -> empty text (not 0) for sum / max / min', () => {
    expect(aggregate('sum', [], null)).toEqual({ v: '' });
    expect(aggregate('max', ['', ' '], null)).toEqual({ v: '' });
  });
  it('sum with a non-numeric value is flagged; max / min fall back to text', () => {
    expect(aggregate('sum', ['1', 'x'], null)).toEqual({ v: '含非數字值', flag: 'nonNumeric' });
    expect(aggregate('max', ['2026/12/1 10:00', '2026/12/2 09:30'], null)).toEqual({ v: '2026/12/2 09:30' });
    expect(aggregate('min', ['b', 'a'], null)).toEqual({ v: 'a' });
  });
  it('units: one unit is returned, several are flagged, case ignored', () => {
    expect(aggregate('sum', ['1200', '350'], ['MM', 'mm'])).toEqual({ v: 1550, unit: 'MM' });
    expect(aggregate('sum', ['1200', '350'], ['MM', 'M'])).toEqual({ v: '單位不一致', flag: 'mixedUnit' });
    expect(aggregate('sum', ['1200', '350'], ['MM', ''])).toMatchObject({ flag: 'mixedUnit' });
    expect(aggregate('sum', ['1200'], [''])).toEqual({ v: 1200 }); // no unit at all
    expect(aggregate('sum', ['1200', ''], ['MM', 'M'])).toEqual({ v: 1200, unit: 'MM' }); // blank value's unit ignored
  });
  it('sum / max / min over 300,000 values (regression: call stack overflow)', () => {
    const values = Array.from({ length: 300000 }, (_, i) => String(i % 1000));
    expect(aggregate('max', values, null)).toEqual({ v: 999 });
    expect(aggregate('min', values, null)).toEqual({ v: 0 });
    expect(aggregate('sum', values, null)).toEqual({ v: 300 * 499500 });
    expect(aggregate('count', values, null)).toEqual({ v: 300000 });
  });
  it('negative numbers and a single value', () => {
    expect(aggregate('max', ['-5', '-2', '-9'], null)).toEqual({ v: -2 });
    expect(aggregate('min', ['-5', '-2', '-9'], null)).toEqual({ v: -9 });
    expect(aggregate('max', ['7'], null)).toEqual({ v: 7 });
  });
  it('formatCell', () => {
    expect(formatCell(9100, 'MM')).toBe('9100 MM');
    expect(formatCell(3)).toBe('3');
  });
});

describe('guessUnitColumn', () => {
  const cols = (f: string) => readCsv(new Uint8Array(readFileSync(`samples/${f}_Report_sample.csv`))).table.columns;
  it('pairs value and unit columns by name', () => {
    expect(guessUnitColumn(cols('Pipe_Part_Length'), 'LENGTH(Pipe Part)')).toBe('LENGTH_UNIT');
    expect(guessUnitColumn(cols('Piping_Support'), 'NPD')).toBe('NPDUnit');
    expect(guessUnitColumn(cols('Instrument'), 'NPD')).toBe('NPDUnitType');
  });
  it('returns null when nothing fits', () => {
    expect(guessUnitColumn(cols('Piping_Support'), 'X (mm)')).toBeNull();
    expect(guessUnitColumn(cols('Pipeline'), 'Pipeline')).toBeNull();
  });
});
