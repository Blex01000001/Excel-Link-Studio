import type { ReportConfig, ReportStats, ReportType } from '../core/types';
import type { EncodingMode } from '../core/types';
import { TYPE_LABEL } from '../core/schema/labels';
import type { FileSummary } from '../worker/protocol';

export { TYPE_LABEL };
const ENC_LABEL: Record<string, string> = { 'utf-8': 'UTF-8', 'utf-8-bom': 'UTF-8 (BOM)', big5: 'Big5' };

export interface CardState {
  summary: FileSummary;
  config: ReportConfig;
  stats: ReportStats | null;
  encodingMode: EncodingMode;
  /** Extra warnings the app computed across reports (e.g. two Pipeline reports). */
  appWarnings: string[];
}

export interface CardHandlers {
  onConfig(fileId: number, cfg: ReportConfig): void;
  onEncoding(fileId: number, mode: EncodingMode): void;
  onHeaderRow(fileId: number, row: number): void;
  onRemove(fileId: number): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function select(label: string, value: string, options: [string, string][], onChange: (v: string) => void): HTMLElement {
  const f = el('div', 'field');
  f.appendChild(el('label', undefined, label));
  const s = el('select');
  for (const [v, t] of options) s.add(new Option(t, v, false, v === value));
  s.onchange = () => onChange(s.value);
  f.appendChild(s);
  return f;
}

function headerRowField(header: { row: number; max: number }, onChange: (row: number) => void): HTMLElement {
  const f = el('div', 'field');
  f.appendChild(el('label', undefined, '欄名在 Excel 第幾列'));
  const i = el('input');
  i.type = 'number';
  i.min = '1';
  i.max = String(header.max);
  i.value = String(header.row);
  i.setAttribute('aria-label', '欄名在 Excel 第幾列');
  i.onchange = () => {
    const row = Math.round(Number(i.value));
    if (row >= 1 && row <= header.max) onChange(row);
    else i.value = String(header.row);
  };
  f.appendChild(i);
  return f;
}

function relationText(s: ReportStats | null): string {
  if (!s) return '計算中…';
  switch (s.relationToPipeline) {
    case 'base': return '基準（每條 Pipeline 一列）';
    case '1:1': return '1:1';
    case '1:N': return `1:N（單一 Pipeline 最多 ${s.pipeline?.maxRowsPerKey} 列）`;
    default: return '無法判斷（未指定 Pipeline 鍵欄）';
  }
}

export function renderCard(st: CardState, h: CardHandlers): HTMLElement {
  const { summary: sm, config: cfg, stats } = st;
  const card = el('div', 'card');

  const head = el('div', 'card-head');
  head.appendChild(el('span', 'name', sm.name));
  const rm = el('button', undefined, '移除');
  rm.onclick = () => h.onRemove(sm.fileId);
  head.appendChild(rm);
  card.appendChild(head);

  card.appendChild(
    el('div', 'meta', `${sm.rowCount.toLocaleString()} 列 × ${sm.columns.length} 欄${sm.encoding ? `｜編碼 ${ENC_LABEL[sm.encoding]}` : ''}${sm.decodeErrors ? '（有無法解碼的字元）' : ''}`),
  );

  const colOpts = (blank: string): [string, string][] => [['', blank], ...sm.columns.map((c): [string, string] => [c.name, c.name])];
  const set = (patch: (c: ReportConfig) => void) => {
    const next: ReportConfig = structuredClone(cfg);
    patch(next);
    h.onConfig(sm.fileId, next);
  };

  const grid = el('div', 'grid');
  const typeOpts = (Object.keys(TYPE_LABEL) as ReportType[]).map((t): [string, string] => [t, TYPE_LABEL[t]]);
  grid.appendChild(select('報表類型', cfg.type, typeOpts, (v) => set((c) => (c.type = v as ReportType))));
  if (sm.header) grid.appendChild(headerRowField(sm.header, (row) => h.onHeaderRow(sm.fileId, row)));
  else {
    grid.appendChild(
      select('編碼', st.encodingMode, [['auto', '自動偵測'], ['utf-8', 'UTF-8'], ['big5', 'Big5']], (v) => h.onEncoding(sm.fileId, v as EncodingMode)),
    );
  }
  grid.appendChild(select('Pipeline 鍵欄（Pipeline / LINE NO.）', cfg.keyColumns.pipeline ?? '', colOpts('（無）'), (v) => set((c) => (c.keyColumns.pipeline = v || null))));
  if (cfg.type === 'piperun' || cfg.type === 'support' || cfg.type === 'unknown') {
    grid.appendChild(select('Piperun 鍵欄', cfg.keyColumns.piperun ?? '', colOpts('（無）'), (v) => set((c) => (c.keyColumns.piperun = v || null))));
  }
  if (cfg.type === 'pipepart' || cfg.type === 'piperun') {
    grid.appendChild(select('NPD 欄（近似對應用）', cfg.matchColumns.npd ?? '', colOpts('（無）'), (v) => set((c) => (c.matchColumns.npd = v || null))));
    grid.appendChild(select('CLASS / SpecName 欄（近似對應用）', cfg.matchColumns.class ?? '', colOpts('（無）'), (v) => set((c) => (c.matchColumns.class = v || null))));
  }
  card.appendChild(grid);

  const rel = el('div', 'note');
  rel.append('與 Pipeline 的關係：', el('span', 'badge rel', relationText(stats)));
  if (cfg.type === 'support' && stats?.piperun) {
    rel.append('　與 Piperun 的關係：', el('span', 'badge rel', stats.piperun.relation === '1:1' ? '1:1' : `1:N（單一 Piperun 最多 ${stats.piperun.maxRowsPerKey} 列）`));
  }
  card.appendChild(rel);

  if (stats?.pipeline) {
    card.appendChild(el('div', 'note meta', `Pipeline 不重複值 ${stats.pipeline.distinct.toLocaleString()} 個`));
  }
  const warns = [...(sm.detected.ambiguous ? ['類型判斷有歧義，請確認報表類型'] : []), ...sm.warnings, ...(stats?.warnings ?? []), ...st.appWarnings];
  if (cfg.type === 'unknown') warns.unshift('無法辨識報表類型，請手動選擇');
  for (const w of warns) card.appendChild(el('div', 'note warn', '⚠ ' + w));

  if (sm.droppedColumns.length || sm.trailingBlankRows) {
    const d = el('details');
    d.appendChild(
      el('summary', undefined, `已忽略 ${sm.droppedColumns.length} 個整欄皆空的欄${sm.trailingBlankRows ? `、${sm.trailingBlankRows} 個結尾空白列` : ''}`),
    );
    d.appendChild(el('div', undefined, sm.droppedColumns.map((c) => c.originalName || `（第 ${c.index + 1} 欄，無欄名）`).join('、') || '—'));
    card.appendChild(d);
  }
  const cols = el('details');
  cols.appendChild(el('summary', undefined, `欄位（${sm.columns.length}）`));
  cols.appendChild(el('div', undefined, sm.columns.map((c) => c.name).join(' ｜ ')));
  card.appendChild(cols);
  return card;
}
