import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';

const FILES = [
  'Pipeline_Report_sample.csv',
  'Piperun_Report_sample.csv',
  'Pipe_Part_Length_Report_sample.csv',
  'Instrument_Report_sample.csv',
  'Piping_Support_Report_sample.csv',
];

describe('samples/', () => {
  it.each(FILES)('%s exists and is non-empty', (f) => {
    const p = `samples/${f}`;
    expect(existsSync(p)).toBe(true);
    expect(readFileSync(p, 'utf8').length).toBeGreaterThan(0);
  });
});
