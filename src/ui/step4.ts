import { TabulatorFull as Tabulator } from 'tabulator-tables';
import tabulatorCss from 'tabulator-tables/dist/css/tabulator.min.css?inline';
import { formatCell } from '../core/aggregate/funcs';
import { hasNonAscii, safeBaseName } from '../core/export/fileName';
import { noteLines } from '../core/export/joinExport';
import type { CellMeta, JoinResult } from '../core/types';

export type Step4Data = Pick<JoinResult, 'columns' | 'rows' | 'meta' | 'flagCounts' | 'notes'> | { errors: string[] } | 'loading';

export interface Step4Api {
  /** `rowOrder` null = every row in base order; otherwise the original row indexes shown in the table, in table order. */
  onExport(rowOrder: number[] | null, fileName: string): void;
  onSaveSettings(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

let cssAdded = false;
const addCss = () => {
  if (cssAdded) return;
  cssAdded = true;
  const s = document.createElement('style');
  s.textContent = tabulatorCss;
  document.head.appendChild(s);
};

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const collator = new Intl.Collator('zh-Hant', { numeric: true });
const empty = (v: unknown) => v === '' || v === null || v === undefined;

/** numbers (by value) < text (natural order) < empty; empty cells stay at the bottom in both directions. */
function sorter(a: unknown, b: unknown, _ar: unknown, _br: unknown, _c: unknown, dir: string): number {
  const rank = (v: unknown) => (empty(v) ? 2 : typeof v === 'number' ? 0 : 1);
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return dir === 'desc' && (ra === 2 || rb === 2) ? rb - ra : ra - rb;
  if (ra === 0) return (a as number) - (b as number);
  if (ra === 1) return collator.compare(String(a), String(b));
  return 0;
}

export function renderStep4(api: Step4Api): { root: HTMLElement; setData(d: Step4Data): void; destroy(): void } {
  addCss();
  const root = el('div', 'step4');
  const bar = el('div', 'card');
  const row = el('div', 'bar-row');
  const nameLabel = el('label', undefined, '檔名 ');
  const name = el('input');
  name.type = 'text';
  name.value = 'excel-link-result';
  const nameHint = el('span', 'meta');
  nameHint.hidden = true;
  nameHint.textContent = '若下載後檔名不正確，請改用英數字檔名';
  name.oninput = () => { nameHint.hidden = !hasNonAscii(name.value); };
  nameLabel.append(name, '.xlsx ', nameHint);
  const visibleLabel = el('label', 'check');
  const visibleOnly = el('input');
  visibleOnly.type = 'checkbox';
  visibleLabel.append(visibleOnly, ' 依目前的篩選與排序匯出（只匯出表格中看到的列，順序同表格）');
  const exportBtn = el('button', undefined, '匯出 xlsx');
  exportBtn.disabled = true;
  const saveBtn = el('button', undefined, '儲存設定（JSON）');
  saveBtn.onclick = () => api.onSaveSettings();
  row.append(nameLabel, visibleLabel, exportBtn, saveBtn);
  bar.appendChild(row);
  const info = el('div', 'meta');
  bar.appendChild(info);
  const warnings = el('div');
  bar.appendChild(warnings);
  root.appendChild(bar);

  const host = el('div', 'tab-host');
  root.appendChild(host);

  let table: Tabulator | null = null;
  const destroy = () => { table?.destroy(); table = null; };

  const setData = (d: Step4Data) => {
    destroy();
    host.replaceChildren();
    warnings.replaceChildren();
    exportBtn.disabled = true;
    if (d === 'loading') { info.textContent = '計算中…'; return; }
    if ('errors' in d) {
      info.textContent = '';
      for (const e of d.errors) warnings.appendChild(el('div', 'note warn', '⚠ ' + e));
      return;
    }
    const total = d.rows.length;
    info.textContent = `共 ${total.toLocaleString()} 列 × ${d.columns.length} 欄｜點欄名排序，欄名下方輸入文字篩選`;
    for (const n of noteLines(d as JoinResult)) warnings.appendChild(el('div', 'note warn', '⚠ ' + n));

    if (Object.values(d.flagCounts).some((f) => f.ambiguous)) warnings.appendChild(el('div', 'meta', '「無法唯一對應」的 Pipe Part 明細可在步驟 2 匯出'));

    const meta = new Map<string, CellMeta>(d.meta.map((m) => [`${m.row}:${m.col}`, m]));
    const data = d.rows.map((r, i) => {
      const o: Record<string, string | number> = { _i: i };
      r.forEach((v, j) => { o[`c${j}`] = v; });
      return o;
    });
    table = new Tabulator(host, {
      data,
      maxHeight: '520px', // shrink to the content for short tables
      layout: 'fitDataFill',
      placeholder: '沒有符合的列',
      columns: d.columns.map((c, j) => ({
        title: c.label,
        titleFormatter: () => escapeHtml(c.label),
        field: `c${j}`,
        headerFilter: 'input',
        sorter,
        formatter: (cell) => {
          const v = cell.getValue() as string | number;
          const m = meta.get(`${(cell.getData() as { _i: number })._i}:${j}`);
          const e = cell.getElement();
          e.classList.toggle('flag', !!m?.flag);
          e.style.textAlign = typeof v === 'number' ? 'right' : '';
          return escapeHtml(formatCell(v, m?.unit));
        },
      })),
    });
    table.on('dataFiltered', (_f, rows) => {
      info.textContent = `顯示 ${rows.length.toLocaleString()} / ${total.toLocaleString()} 列｜點欄名排序，欄名下方輸入文字篩選`;
    });
    exportBtn.disabled = false;
    exportBtn.onclick = () => {
      const order = visibleOnly.checked && table ? table.getRows('active').map((r) => (r.getData() as { _i: number })._i) : null;
      api.onExport(order, `${safeBaseName(name.value)}.xlsx`);
    };
  };
  return { root, setData, destroy };
}
