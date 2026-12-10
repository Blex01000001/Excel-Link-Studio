import EngineWorker from './worker/engine.worker?worker&inline';
import type { WorkerRequest, WorkerResponse } from './worker/protocol';
import type { EncodingMode } from './core/types';

// Stage 1 harness: drop CSVs, see what the reader produced. Replaced by the real step-1 cards in stage 2.
const app = document.getElementById('app')!;
app.innerHTML = `
  <h1>Excel Link Studio</h1>
  <div id="drop" style="border:2px dashed #888;padding:24px;text-align:center">把 CSV 拖到這裡</div>
  <div id="list"></div>`;

const worker = new EngineWorker();
let seq = 0;
const files = new Map<number, { file: File; encoding: EncodingMode; el: HTMLElement }>();

function load(id: number) {
  const f = files.get(id)!;
  f.file.arrayBuffer().then((buffer) => {
    const req: WorkerRequest = { id, type: 'readCsv', name: f.file.name, buffer, encoding: f.encoding };
    worker.postMessage(req, [buffer]);
  });
}

worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
  const res = e.data;
  const f = files.get(res.id);
  if (!f) return;
  if (!res.ok) { f.el.textContent = `${f.file.name}：${res.message}`; return; }
  const t = res.table;
  f.el.innerHTML = '';
  const h = document.createElement('div');
  h.textContent =
    `${res.name}｜${t.rows.length} 列 × ${t.columns.length} 欄｜編碼 ${res.encoding}` +
    (res.decodeErrors ? '（有無法解碼的字元）' : '') +
    (t.droppedColumns.length ? `｜忽略空欄：${t.droppedColumns.map((d) => d.originalName || `#${d.index + 1}`).join(', ')}` : '') +
    (t.warnings.length ? `｜警告：${t.warnings.join('; ')}` : '');
  const sel = document.createElement('select');
  for (const m of ['auto', 'utf-8', 'big5'] as const) sel.add(new Option(m === 'auto' ? '自動偵測' : m, m, false, m === f.encoding));
  sel.onchange = () => { f.encoding = sel.value as EncodingMode; load(res.id); };
  const cols = document.createElement('div');
  cols.textContent = t.columns.map((c) => c.name).join(' | ');
  f.el.append(h, sel, cols);
};

const drop = document.getElementById('drop')!;
const list = document.getElementById('list')!;
drop.ondragover = (e) => e.preventDefault();
drop.ondrop = (e) => {
  e.preventDefault();
  for (const file of Array.from(e.dataTransfer?.files ?? [])) {
    const el = document.createElement('div');
    el.style.cssText = 'border:1px solid #888;margin:8px 0;padding:8px';
    el.textContent = `${file.name} 讀取中…`;
    list.appendChild(el);
    const id = ++seq;
    files.set(id, { file, encoding: 'auto', el });
    load(id);
  }
};
