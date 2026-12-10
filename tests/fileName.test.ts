import { describe, it, expect } from 'vitest';
import { hasNonAscii, safeBaseName } from '../src/core/export/fileName';

describe('safeBaseName', () => {
  it.each([
    ['result', 'result'],
    ['  my report  ', 'my report'],
    ['a/b\\c:d*e?f"g<h>i|j', 'a_b_c_d_e_f_g_h_i_j'],
    ['report.xlsx', 'report'],
    ['REPORT.XLSX', 'REPORT'],
    ['name...', 'name'],
    ['', 'excel-link-result'],
    ['   ', 'excel-link-result'],
    ['...', 'excel-link-result'],
    ['管線結果', '管線結果'],
  ])('%j -> %j', (raw, out) => expect(safeBaseName(raw)).toBe(out));
  it('limits the length', () => expect(safeBaseName('x'.repeat(300))).toHaveLength(100));
});

describe('hasNonAscii', () => {
  it('detects Chinese and accents only', () => {
    expect(hasNonAscii('result 2')).toBe(false);
    expect(hasNonAscii('管線')).toBe(true);
    expect(hasNonAscii('été')).toBe(true);
  });
});
