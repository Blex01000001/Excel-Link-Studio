import { describe, it, expect } from 'vitest';
import {
  applyEntry, buildSettings, matchReport, parseSettings, type ReportSetting, type Settings,
} from '../src/core/config/settings';

const entry = (over: Partial<ReportSetting> = {}): ReportSetting => ({
  type: 'support',
  headerSignature: ['CAT.', 'LINE NO.', 'Piperun'],
  keyColumns: { pipeline: 'LINE NO.', piperun: 'Piperun' },
  matchColumns: { npd: null, class: null },
  ...over,
});
const settings = (): Settings =>
  buildSettings([entry()], {
    base: { report: 'pipeline', level: 'pipeline' },
    outputs: [
      { id: 'o1', source: 'pipeline', column: 'Pipeline', label: 'Pipeline', agg: 'none' },
      { id: 'o2', source: 'pipepart', column: 'LENGTH(Pipe Part)', label: '管長', agg: 'sum', unitColumn: 'LENGTH_UNIT' },
    ],
    separator: ' / ',
  });

describe('parseSettings', () => {
  it('round-trips through JSON unchanged', () => {
    const s = settings();
    const r = parseSettings(JSON.stringify(s));
    expect(r).toEqual({ ok: true, settings: s });
  });

  it('keeps a saved "no unit" (null) and an absent unit apart', () => {
    const s = settings();
    s.plan.outputs[1].unitColumn = null;
    const r = parseSettings(JSON.stringify(s));
    expect(r.ok && r.settings.plan.outputs[1].unitColumn).toBeNull();
    expect(r.ok && 'unitColumn' in r.settings.plan.outputs[0]).toBe(false);
  });

  it('a plan without base is fine', () => {
    const s = settings();
    s.plan.base = null;
    expect(parseSettings(JSON.stringify(s))).toMatchObject({ ok: true });
  });

  it.each([
    ['not json', '{oops', '不是有效的 JSON'],
    ['wrong app', JSON.stringify({ app: 'other' }), '不是 Excel Link Studio'],
    ['array', '[]', '不是 Excel Link Studio'],
    ['newer version', JSON.stringify({ ...settings(), version: 99 }), '不支援的設定檔版本：99'],
    ['no reports', JSON.stringify({ ...settings(), reports: undefined }), '缺少 reports'],
    ['no plan', JSON.stringify({ ...settings(), plan: undefined }), '缺少 plan'],
  ])('rejects %s', (_n, text, msg) => {
    const r = parseSettings(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(msg);
  });

  it('names the path of a bad field', () => {
    const bad = (mut: (s: Settings) => void) => {
      const s = settings();
      mut(s);
      const r = parseSettings(JSON.stringify(s));
      return r.ok ? 'ok' : r.error;
    };
    expect(bad((s) => { s.plan.outputs[1].agg = 'median' as never; })).toBe('plan.outputs[1].agg 的值「median」不正確');
    expect(bad((s) => { s.plan.outputs[1].id = 'o1'; })).toBe('plan.outputs[1].id「o1」重複');
    expect(bad((s) => { s.reports[0].type = 'x' as never; })).toBe('reports[0].type 不正確');
    expect(bad((s) => { (s.plan.base as { level: string }).level = 'sheet'; })).toBe('plan.base 不正確');
    expect(bad((s) => { s.reports[0].headerSignature = [1] as never; })).toBe('reports[0].headerSignature 不正確');
  });

  it('ignores unknown extra fields', () => {
    const r = parseSettings(JSON.stringify({ ...settings(), extra: 1 }));
    expect(r.ok).toBe(true);
  });
});

describe('matchReport / applyEntry', () => {
  const entries = [entry(), entry({ type: 'piperun', headerSignature: ['Pipeline', 'Piperun'], keyColumns: { pipeline: 'Pipeline', piperun: 'Piperun' } })];

  it('same column names match exactly, in any order', () => {
    expect(matchReport(entries, ['Piperun', 'CAT.', 'LINE NO.'], 'support')).toMatchObject({ exact: true, entry: { type: 'support' } });
  });

  it('exact match keeps a manual type override', () => {
    const m = matchReport(entries, ['CAT.', 'LINE NO.', 'Piperun'], 'unknown');
    expect(m).toMatchObject({ exact: true, entry: { type: 'support' } });
  });

  it('otherwise falls back to the first entry of the detected type', () => {
    expect(matchReport(entries, ['CAT.', 'LINE NO.', 'Piperun', 'New'], 'support')).toMatchObject({ exact: false });
    expect(matchReport(entries, ['A'], 'instrument')).toBeNull();
    expect(matchReport(entries, ['A'], 'unknown')).toBeNull();
  });

  it('drops saved columns that the report no longer has and lists them', () => {
    const r = applyEntry(entry(), ['CAT.', 'LINE NO.']);
    expect(r.config.keyColumns).toEqual({ pipeline: 'LINE NO.', piperun: null });
    expect(r.missing).toEqual(['Piperun']);
    expect(applyEntry(entry(), ['CAT.', 'LINE NO.', 'Piperun']).missing).toEqual([]);
  });
});
