import { checkFileName, type Side } from '../core/export/checkExport';
import { PIPE_PART_FILE_NAME } from '../core/export/pipePartExport';
import type { KeyItem } from '../core/types';
import { CHECK_PREVIEW_LIMIT, type ComparisonSummary, type PipePartSummary } from '../worker/protocol';

export interface CheckState {
  comparisons: ComparisonSummary[];
  pipePart: PipePartSummary;
  notes: string[];
}

export interface CheckHandlers {
  onExport(targets: { comparisonId: string; side: Side }[], fileName: string): void;
  onExportPipePart(fileName: string): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function itemsTable(c: ComparisonSummary, items: KeyItem[], total: number): HTMLElement {
  const wrap = el('div', 'list');
  const t = el('table');
  const head = el('tr');
  for (const h of c.level === 'piperun' ? ['Pipeline', 'Piperun'] : ['Pipeline']) head.appendChild(el('th', undefined, h));
  for (const h of ['列數', 'Excel 列號', '提示']) head.appendChild(el('th', undefined, h));
  t.appendChild(head);
  for (const it of items) {
    const tr = el('tr');
    for (const p of it.parts) tr.appendChild(el('td', 'key', p));
    tr.appendChild(el('td', undefined, String(it.rowCount)));
    const rows = it.excelRows.length > 8 ? it.excelRows.slice(0, 8).join(', ') + ' …' : it.excelRows.join(', ');
    tr.appendChild(el('td', undefined, rows));
    tr.appendChild(el('td', 'hint', it.hint === 'case' ? '另一邊有相同文字但大小寫不同' : ''));
    t.appendChild(tr);
  }
  wrap.appendChild(t);
  if (total > items.length) wrap.appendChild(el('div', 'meta', `僅顯示前 ${CHECK_PREVIEW_LIMIT} 筆，其餘 ${total - items.length} 筆請匯出查看`));
  return wrap;
}

function side(c: ComparisonSummary, which: Side, h: CheckHandlers): HTMLElement {
  const here = which === 'a' ? c.a : c.b;
  const there = which === 'a' ? c.b : c.a;
  const items = which === 'a' ? c.previewA : c.previewB;
  const total = which === 'a' ? c.onlyACount : c.onlyBCount;
  const box = el('div', 'side');
  const head = el('div', 'side-head');
  head.appendChild(el('strong', undefined, `只在 ${here.label}（${there.label} 沒有）：${total}`));
  const btn = el('button', undefined, '匯出 xlsx');
  btn.disabled = total === 0;
  btn.onclick = () => h.onExport([{ comparisonId: c.id, side: which }], checkFileName(c, which));
  head.appendChild(btn);
  box.appendChild(head);
  box.appendChild(total === 0 ? el('div', 'ok', '✓ 沒有差異') : itemsTable(c, items, total));
  return box;
}

function pipePartCard(p: NonNullable<PipePartSummary>, h: CheckHandlers): HTMLElement {
  const card = el('div', 'card');
  card.id = 'pipePartMatch';
  const head = card.appendChild(el('div', 'side-head'));
  head.appendChild(el('strong', undefined, 'Pipe Part → Piperun 對應'));
  card.appendChild(el('div', 'meta', '以 Pipeline + NPD + CLASS/SpecName 對應；以 Piperun 為基準彙總時，只計入唯一對應的列'));
  if ('error' in p) {
    card.appendChild(el('div', 'note warn', '⚠ ' + p.error));
    return card;
  }
  const btn = el('button', undefined, '匯出明細 xlsx');
  btn.disabled = p.ambiguous + p.unmatched === 0;
  btn.onclick = () => h.onExportPipePart(PIPE_PART_FILE_NAME);
  head.appendChild(btn);
  card.appendChild(el('div', undefined, `唯一對應：${p.matched} 列｜無法唯一對應：${p.ambiguous} 列｜找不到對應：${p.unmatched} 列`));
  if (btn.disabled) card.appendChild(el('div', 'ok', '✓ 全部唯一對應'));
  return card;
}

export function renderCheck(st: CheckState | null, h: CheckHandlers): HTMLElement {
  const root = el('div', 'check');
  if (!st) {
    root.appendChild(el('div', 'pending', '比對中…'));
    return root;
  }
  for (const n of st.notes) root.appendChild(el('div', 'note warn', '⚠ ' + n));

  const all: { comparisonId: string; side: Side }[] = [];
  for (const c of st.comparisons) {
    if (c.onlyACount) all.push({ comparisonId: c.id, side: 'a' });
    if (c.onlyBCount) all.push({ comparisonId: c.id, side: 'b' });
  }
  if (all.length) {
    const bar = el('div', 'bar');
    const b = el('button', undefined, `全部匯出（${all.length} 份差異，一個 xlsx、每份一個工作表）`);
    b.onclick = () => h.onExport(all, 'join-check_all.xlsx');
    bar.appendChild(b);
    root.appendChild(bar);
  }
  root.appendChild(el('div', 'meta', '「只在 Pipeline」只代表該管線在另一份報表沒有資料，不一定是錯誤（例如沒有儀器的管線）。'));

  for (const c of st.comparisons) {
    const card = el('div', 'card');
    const title = c.level === 'piperun' ? '以 (Pipeline, Piperun) 比對' : '以 Pipeline 比對';
    card.appendChild(el('div', 'card-head')).appendChild(el('span', 'name', `${c.a.label} ⇄ ${c.b.label}`));
    card.appendChild(el('div', 'meta', `${title}｜兩邊都有：${c.common}`));
    const cols = el('div', 'sides');
    cols.append(side(c, 'a', h), side(c, 'b', h));
    card.appendChild(cols);
    root.appendChild(card);
  }
  if (st.pipePart) root.appendChild(pipePartCard(st.pipePart, h));
  return root;
}
