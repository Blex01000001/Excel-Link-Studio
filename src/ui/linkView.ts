import { autoPairs, findLink, isComplete, LINK_PAIRS } from '../core/join/links';
import { TYPE_LABEL } from '../core/schema/labels';
import type { ColumnPair, ReportLink, ReportType } from '../core/types';
import type { ReportView } from './plan';

export interface LinkHandlers {
  /** `null` = back to the automatic columns. */
  onPairs(a: ReportType, b: ReportType, pairs: ColumnPair[] | null): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function columnSelect(v: ReportView, value: string, onChange: (name: string) => void): HTMLSelectElement {
  const s = el('select');
  s.setAttribute('aria-label', `${TYPE_LABEL[v.type]} 的欄位`);
  s.add(new Option('— 請選擇欄位 —', '', false, value === ''));
  if (value && !v.columns.some((c) => c.name === value)) s.add(new Option(`（找不到）${value}`, value, false, true));
  for (const c of v.columns) s.add(new Option(c.name, c.name, false, c.name === value));
  s.onchange = () => onChange(s.value);
  return s;
}

function linkCard(a: ReportView, b: ReportView, links: ReportLink[], h: LinkHandlers): HTMLElement {
  const custom = findLink(links, a.type, b.type);
  const pairs = custom?.pairs ?? autoPairs(a.type, b.type, a.config, b.config);
  const change = (next: ColumnPair[]) => h.onPairs(a.type, b.type, next);

  const card = el('div', 'link');
  card.dataset.link = `${a.type}-${b.type}`;
  const head = card.appendChild(el('div', 'side-head'));
  const title = head.appendChild(el('div'));
  title.append(el('strong', undefined, `${TYPE_LABEL[a.type]} ⇄ ${TYPE_LABEL[b.type]} `), el('span', custom ? 'badge rel' : 'badge', custom ? '自行指定' : '自動'));
  if (custom) {
    const reset = el('button', undefined, '還原自動');
    reset.onclick = () => h.onPairs(a.type, b.type, null);
    head.appendChild(reset);
  }

  const grid = card.appendChild(el('div', 'pairs'));
  if (pairs.length) grid.append(el('span', 'meta', a.fileName), el('span'), el('span', 'meta', b.fileName), el('span'));
  pairs.forEach((p, i) => {
    const edit = (patch: Partial<ColumnPair>) => change(pairs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    const rm = el('button', 'mini', '✕');
    rm.title = '移除這組對應';
    rm.onclick = () => change(pairs.filter((_, j) => j !== i));
    grid.append(
      columnSelect(a, p.a, (name) => edit({ a: name })), el('span', 'eq', '＝'), columnSelect(b, p.b, (name) => edit({ b: name })), rm,
    );
  });

  const add = el('button', undefined, '＋ 加一組對應欄位');
  add.onclick = () => change([...pairs, { a: '', b: '' }]);
  card.appendChild(add);

  if (!pairs.some(isComplete)) {
    card.appendChild(el('div', custom ? 'note warn' : 'note meta', '尚未指定對應欄位，這兩份報表目前不會串接'));
  } else if (custom && !pairs.every(isComplete)) {
    card.appendChild(el('div', 'note warn', '⚠ 有一組還沒選完，選好兩邊之前不會使用'));
  }
  return card;
}

/** Editor for "this column of report A = that column of report B", one block per pair of loaded reports. */
export function renderLinks(views: ReportView[], links: ReportLink[], h: LinkHandlers): HTMLElement | null {
  const view = (t: ReportType) => views.find((v) => v.type === t);
  const cards = LINK_PAIRS.flatMap(([ta, tb]) => {
    const a = view(ta), b = view(tb);
    return a && b ? [linkCard(a, b, links, h)] : [];
  });
  if (cards.length === 0) return null;
  const root = el('div', 'card');
  root.id = 'links';
  root.append(
    el('div', 'name', '欄位對應：哪一欄對應哪一欄'),
    el('div', 'meta', '先自動帶入，可直接改選。有多組時，每一組的值都相同才算對應；下方檢查與步驟 3、4 都依這裡的設定。'),
  );
  const list = root.appendChild(el('div', 'links'));
  list.append(...cards);
  return root;
}
