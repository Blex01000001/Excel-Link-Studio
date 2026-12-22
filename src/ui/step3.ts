import { AGG_LABEL, MANY_AGGS, multiplicity, UNIT_AGGS } from '../core/aggregate/options';
import { formatCell } from '../core/aggregate/funcs';
import { TYPE_LABEL } from '../core/schema/labels';
import type { AggKind, ReportType } from '../core/types';
import type { WorkerResponse } from '../worker/protocol';
import {
  BASE_CHOICES, baseId, baseProblem, duplicateLabels, outputProblem, type OutputItem, type PlanState, type ReportView,
} from './plan';

export type JoinStatus = Extract<WorkerResponse, { type: 'join' }> | 'pending' | null;

export interface Step3Api {
  getPlan(): PlanState;
  getViews(): ReportView[];
  /** `rerender: false` while typing, so the text field keeps focus. */
  update(next: PlanState, rerender?: boolean): void;
  actions: {
    setBase(id: string): void;
    add(source: ReportType, column: string): void;
    removeColumn(source: ReportType, column: string): void;
    remove(id: string): void;
    move(id: string, to: number): void;
    setAgg(id: string, agg: AggKind): void;
    setLabel(id: string, label: string): void;
    setUnit(id: string, unit: string | null): void;
    setSeparator(sep: string): void;
  };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** UI memory that must survive re-renders (every plan change redraws the panel). */
let search = '';
let groupsScroll = 0;
/** Groups the user opened (true) or closed (false) by hand; absent = default. */
const userOpen = new Map<ReportType, boolean>();

export function renderStep3(api: Step3Api): { root: HTMLElement; setJoin(s: JoinStatus): void; restore(): void } {
  const plan = api.getPlan();
  const views = api.getViews();
  const root = el('div', 'step3');

  // ---- base ----
  const baseBox = el('div', 'card');
  baseBox.appendChild(el('div', 'name', '基準報表：決定輸出的一列代表什麼'));
  const bsel = el('select');
  bsel.add(new Option('— 請選擇 —', ''));
  for (const c of BASE_CHOICES) {
    const problem = baseProblem(c.base, views);
    const o = new Option(problem ? `${c.label}（${problem}）` : c.label, baseId(c.base), false, plan.base !== null && baseId(plan.base) === baseId(c.base));
    o.disabled = problem !== null;
    bsel.add(o);
  }
  bsel.onchange = () => api.actions.setBase(bsel.value);
  baseBox.appendChild(bsel);
  const sepLabel = el('label', 'sep', '「不重複值串接」的分隔符號 ');
  const sep = el('input');
  sep.type = 'text';
  sep.size = 4;
  sep.placeholder = ', ';
  sep.value = plan.separator ?? '';
  sep.title = '留空 = 逗號加空格（, ）';
  sep.oninput = () => api.actions.setSeparator(sep.value);
  sepLabel.appendChild(sep);
  baseBox.appendChild(sepLabel);
  root.appendChild(baseBox);

  const cols = el('div', 'cols2');
  root.appendChild(cols);

  // ---- left: columns by report ----
  const left = el('div', 'card');
  left.appendChild(el('div', 'name', '可用欄位（勾選加入輸出）'));
  const q = el('input');
  q.type = 'search';
  q.placeholder = '搜尋欄位…';
  q.value = search;
  left.appendChild(q);
  const groups = el('div', 'groups');
  groups.onscroll = () => { groupsScroll = groups.scrollTop; };
  left.appendChild(groups);

  const drawGroups = () => {
    groups.replaceChildren();
    const needle = search.trim().toLowerCase();
    for (const v of views) {
      const m0 = plan.base ? multiplicity(v.type, plan.base, v.stats, v.links?.[plan.base.report]) : null;
      const unavailable = !plan.base || m0?.kind === 'unavailable';
      const matches = v.columns.filter((c) => !needle || c.name.toLowerCase().includes(needle));
      const d = el('details');
      d.open = userOpen.get(v.type) ?? (!unavailable && (needle !== '' || plan.base?.report === v.type || views.length <= 2));
      const sum = el('summary', undefined, `${TYPE_LABEL[v.type]}（${v.fileName}）`);
      sum.onclick = () => userOpen.set(v.type, !d.open); // d.open is still the state before this click
      d.appendChild(sum);
      if (m0?.kind === 'unavailable') d.appendChild(el('div', 'note warn', m0.reason));
      else if (m0) d.appendChild(el('div', 'meta', m0.kind === 'many' ? '一列對多筆：需選彙總方式' : '一對一：直接取值'));
      if (!plan.base) d.appendChild(el('div', 'meta', '請先選擇基準報表'));
      for (const c of matches) {
        const used = plan.outputs.filter((o) => o.source === v.type && o.column === c.name).length;
        const row = el('label', 'colrow');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.checked = used > 0;
        cb.disabled = unavailable;
        cb.onchange = () => (cb.checked ? api.actions.add(v.type, c.name) : api.actions.removeColumn(v.type, c.name));
        row.append(cb, el('span', 'colname', c.name));
        if (c.autoNamed) row.appendChild(el('span', 'meta', '（無欄名）'));
        if (used > 0 && !unavailable) {
          const more = el('button', 'mini', used > 1 ? `＋（已 ${used}）` : '＋');
          more.title = '再加入一份（例如同一欄位用不同的彙總方式）';
          more.onclick = (e) => { e.preventDefault(); api.actions.add(v.type, c.name); };
          row.appendChild(more);
        }
        d.appendChild(row);
      }
      if (matches.length === 0) d.appendChild(el('div', 'meta', '沒有符合的欄位'));
      groups.appendChild(d);
    }
  };
  q.oninput = () => { search = q.value; drawGroups(); };
  drawGroups();
  cols.appendChild(left);

  // ---- right: outputs ----
  const right = el('div', 'card');
  right.appendChild(el('div', 'name', `輸出欄位（${plan.outputs.length}）`));
  right.appendChild(el('div', 'meta', '拖曳 ⠿ 或用 ↑↓ 排序；可直接改欄名'));
  // Updated in place while typing: redrawing the panel would swallow the user's next click.
  const dupEl = el('div', 'note warn');
  const updateDup = () => {
    const dups = duplicateLabels(api.getPlan());
    dupEl.hidden = dups.length === 0;
    dupEl.textContent = dups.length ? `⚠ 欄名重複：${dups.join('、')}` : '';
  };
  updateDup();
  right.appendChild(dupEl);
  const list = el('ol', 'outputs');
  right.appendChild(list);
  if (plan.outputs.length === 0) list.appendChild(el('li', 'meta', plan.base ? '尚未選擇欄位' : '先選擇基準報表'));

  let dragId: string | null = null;
  plan.outputs.forEach((o, i) => list.appendChild(outputRow(o, i, plan, views, api, updateDup, () => dragId, (id) => { dragId = id; })));
  cols.appendChild(right);

  const status = el('div', 'join-status');
  right.appendChild(status);

  const setJoin = (s: JoinStatus) => {
    status.replaceChildren();
    if (s === null) return;
    if (s === 'pending') { status.appendChild(el('div', 'meta', '計算中…')); return; }
    if (!s.ok) {
      for (const e of s.errors) status.appendChild(el('div', 'note warn', '⚠ ' + e));
      return;
    }
    status.appendChild(el('div', 'ok', `✓ 共 ${s.rowCount.toLocaleString()} 列 × ${s.columns.length} 欄`));
    for (const n of s.notes) status.appendChild(el('div', 'note warn', '⚠ ' + n));
    for (const [id, fc] of Object.entries(s.flagCounts)) {
      const label = s.columns.find((c) => c.id === id)?.label ?? id;
      const parts = [fc.ambiguous && `${fc.ambiguous} 格無法唯一對應`, fc.mixedUnit && `${fc.mixedUnit} 格單位不一致`, fc.nonNumeric && `${fc.nonNumeric} 格含非數字值`].filter(Boolean);
      status.appendChild(el('div', 'note warn', `⚠「${label}」：${parts.join('、')}`));
    }
    if (Object.values(s.flagCounts).some((f) => f.ambiguous)) status.appendChild(el('div', 'meta', '「無法唯一對應」的 Pipe Part 明細可在步驟 2 匯出'));
    status.appendChild(miniPreview(s));
  };
  /** Call once `root` is in the document: scrolling cannot be restored on a detached element. */
  const restore = () => { groups.scrollTop = groupsScroll; };
  return { root, setJoin, restore };
}

function miniPreview(s: Extract<JoinStatus, { ok: true }>): HTMLElement {
  const wrap = el('div', 'list');
  const meta = new Map(s.previewMeta.map((m) => [`${m.row}:${m.col}`, m]));
  const t = el('table');
  const head = el('tr');
  for (const c of s.columns) head.appendChild(el('th', undefined, c.label));
  t.appendChild(head);
  s.previewRows.slice(0, 5).forEach((r, ri) => {
    const tr = el('tr');
    r.forEach((v, ci) => {
      const m = meta.get(`${ri}:${ci}`);
      const td = el('td', m?.flag ? 'flag' : typeof v === 'number' ? 'num' : undefined, formatCell(v, m?.unit));
      tr.appendChild(td);
    });
    t.appendChild(tr);
  });
  wrap.appendChild(t);
  wrap.appendChild(el('div', 'meta', `前 ${Math.min(5, s.rowCount)} 列預覽（完整預覽、排序、匯出在步驟 4）`));
  return wrap;
}

function outputRow(
  o: OutputItem, index: number, plan: PlanState, views: ReportView[], api: Step3Api, onLabelTyped: () => void,
  getDrag: () => string | null, setDrag: (id: string | null) => void,
): HTMLElement {
  const li = el('li', 'out');
  const v = views.find((x) => x.type === o.source);
  const problem = outputProblem(o, plan.base, views);
  if (problem) li.classList.add('bad');

  const handle = el('span', 'handle', '⠿');
  handle.title = '拖曳排序';
  handle.onmousedown = () => { li.draggable = true; };
  handle.onmouseup = () => { li.draggable = false; };
  li.ondragstart = (e) => { setDrag(o.id); e.dataTransfer?.setData('text/plain', o.id); li.classList.add('dragging'); };
  li.ondragend = () => { li.draggable = false; setDrag(null); li.classList.remove('dragging'); };
  li.ondragover = (e) => {
    if (!getDrag()) return;
    e.preventDefault();
    const r = li.getBoundingClientRect();
    li.classList.toggle('drop-before', e.clientY < r.top + r.height / 2);
    li.classList.toggle('drop-after', e.clientY >= r.top + r.height / 2);
  };
  li.ondragleave = () => li.classList.remove('drop-before', 'drop-after');
  li.ondrop = (e) => {
    e.preventDefault();
    const id = getDrag();
    const after = e.clientY >= li.getBoundingClientRect().top + li.getBoundingClientRect().height / 2;
    li.classList.remove('drop-before', 'drop-after');
    if (!id || id === o.id) return;
    const from = plan.outputs.findIndex((x) => x.id === id);
    let to = index + (after ? 1 : 0);
    if (from < to) to--; // removing the dragged item first shifts everything after it
    api.actions.move(id, to);
  };

  const label = el('input', 'label');
  label.type = 'text';
  label.value = o.label;
  label.setAttribute('aria-label', '輸出欄名');
  label.oninput = () => { api.actions.setLabel(o.id, label.value); onLabelTyped(); };

  const src = el('div', 'meta', `${TYPE_LABEL[o.source]} · ${o.column}`);

  const ctrl = el('div', 'ctrl');
  const m = plan.base && v ? multiplicity(o.source, plan.base, v.stats, v.links?.[plan.base.report]) : null;
  if (m?.kind === 'many') {
    const sel = el('select');
    for (const a of MANY_AGGS) sel.add(new Option(AGG_LABEL[a], a, false, a === o.agg));
    sel.onchange = () => api.actions.setAgg(o.id, sel.value as AggKind);
    ctrl.appendChild(sel);
  } else {
    ctrl.appendChild(el('span', 'meta', AGG_LABEL.none));
  }
  if (UNIT_AGGS.has(o.agg) && v) {
    const u = el('select');
    u.title = '單位欄（加總 / 最大 / 最小時，單位不一致會標示）';
    u.add(new Option('（無單位欄）', '', false, !o.unitColumn));
    for (const c of v.columns) u.add(new Option(`單位：${c.name}`, c.name, false, c.name === o.unitColumn));
    u.onchange = () => api.actions.setUnit(o.id, u.value || null);
    ctrl.appendChild(u);
  }

  const btns = el('div', 'btns');
  const up = el('button', 'mini', '↑');
  up.disabled = index === 0;
  up.onclick = () => api.actions.move(o.id, index - 1);
  const down = el('button', 'mini', '↓');
  down.disabled = index === plan.outputs.length - 1;
  down.onclick = () => api.actions.move(o.id, index + 1);
  const rm = el('button', 'mini', '✕');
  rm.title = '移除';
  rm.onclick = () => api.actions.remove(o.id);
  btns.append(up, down, rm);

  const top = el('div', 'out-top');
  top.append(handle, label, btns);
  li.append(top, src, ctrl);
  if (problem) li.appendChild(el('div', 'note warn', '⚠ ' + problem));
  return li;
}
