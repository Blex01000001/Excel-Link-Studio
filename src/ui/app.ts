import './style.css';
import EngineWorker from '../worker/engine.worker?worker&inline';
import type { WorkerRequest, WorkerResponse } from '../worker/protocol';
import type { EncodingMode, ReportConfig, ReportStats } from '../core/types';
import { TYPE_LABEL } from '../core/schema/labels';
import { renderCard, type CardState } from './reportCard';
import { renderCheck, type CheckState } from './checkView';

const STEPS = ['1 報表', '2 串接檢查', '3 選欄位', '4 預覽與匯出'];

/** A dropped file and how to decode it; exists from the moment of the drop. */
interface Source {
  file: File;
  encodingMode: EncodingMode;
}

export function startApp(root: HTMLElement): void {
  const worker = new EngineWorker();
  const sources = new Map<number, Source>();
  /** Only files the worker has already read; these are what the cards show. */
  const files = new Map<number, CardState>();
  let nextId = 0;
  let token = 0;

  root.innerHTML = `
    <h1>Excel Link Studio</h1>
    <div class="steps" id="steps"></div>
    <div id="panel1"><div class="drop" id="drop">把 Smart 3D 匯出的 CSV 拖到這裡
      <button id="pick">選擇檔案…</button><input id="input" type="file" accept=".csv,text/csv" multiple hidden></div>
    <div class="cards" id="cards"></div></div>
    <div id="panel2" hidden></div>`;
  const stepsEl = root.querySelector<HTMLElement>('#steps')!;
  const panel1 = root.querySelector<HTMLElement>('#panel1')!;
  const panel2 = root.querySelector<HTMLElement>('#panel2')!;
  let step = 0;
  let check: CheckState | null = null;

  function renderSteps() {
    stepsEl.replaceChildren(
      ...STEPS.map((label, i) => {
        const enabled = i === 0 || (i === 1 && files.size > 0);
        const s = document.createElement('span');
        s.className = `step ${i === step ? 'active' : enabled ? 'clickable' : 'todo disabled'}`;
        s.textContent = label;
        if (enabled) s.onclick = () => { step = i; renderAll(); };
        return s;
      }),
    );
  }
  function renderPanels() {
    panel1.hidden = step !== 0;
    panel2.hidden = step !== 1;
    if (step === 1) panel2.replaceChildren(renderCheck(check, { onExport }));
  }
  function renderAll() {
    if (files.size === 0) step = 0;
    renderSteps();
    renderPanels();
  }

  let exportToken = 0;
  function onExport(targets: { comparisonId: string; side: 'a' | 'b' }[], fileName: string) {
    send({ type: 'exportCheck', token: ++exportToken, targets, fileName });
  }
  const drop = root.querySelector<HTMLElement>('#drop')!;
  const input = root.querySelector<HTMLInputElement>('#input')!;
  const cardsEl = root.querySelector<HTMLElement>('#cards')!;
  root.querySelector<HTMLButtonElement>('#pick')!.onclick = () => input.click();

  const send = (m: WorkerRequest, transfer: Transferable[] = []) => worker.postMessage(m, transfer);

  function render() {
    // Two reports of the same type: only the first one will be used by later steps.
    const firstOfType = new Map<string, number>();
    // Cards follow the drop order, not the order in which the worker finished reading.
    const ordered = [...files.entries()].sort((a, b) => a[0] - b[0]);
    for (const [id, f] of ordered) if (f.config.type !== 'unknown' && !firstOfType.has(f.config.type)) firstOfType.set(f.config.type, id);
    cardsEl.replaceChildren(
      ...ordered.map(([, f]) => {
        f.appWarnings = [];
        const first = firstOfType.get(f.config.type);
        if (f.config.type !== 'unknown' && first !== f.summary.fileId) {
          f.appWarnings.push(`已有另一份「${TYPE_LABEL[f.config.type]}」報表（${files.get(first!)!.summary.name}），之後的步驟只會使用第一份`);
        }
        return renderCard(f, { onConfig, onEncoding, onRemove });
      }),
    );
    renderAll();
  }

  function analyze() {
    const configs: Record<number, ReportConfig> = {};
    for (const [id, f] of files) configs[id] = f.config;
    send({ type: 'analyze', token: ++token, configs });
    check = null;
    send({ type: 'check', token, configs });
    if (step === 1) renderPanels();
  }

  function onConfig(id: number, cfg: ReportConfig) {
    const f = files.get(id);
    if (!f) return;
    f.config = cfg;
    f.stats = null;
    render();
    analyze();
  }
  function onEncoding(id: number, mode: EncodingMode) {
    const src = sources.get(id);
    if (src) { src.encodingMode = mode; read(id); }
  }
  function onRemove(id: number) {
    files.delete(id);
    sources.delete(id);
    send({ type: 'remove', fileId: id });
    render();
    analyze();
  }

  function read(id: number) {
    const src = sources.get(id)!;
    void src.file.arrayBuffer().then((buffer) =>
      send({ type: 'readCsv', fileId: id, name: src.file.name, buffer, encoding: src.encodingMode }, [buffer]),
    );
  }

  worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
    const m = e.data;
    if (m.type === 'readCsv') {
      const src = sources.get(m.fileId);
      if (!src) return; // removed while loading
      // Re-reading (e.g. a new encoding) restarts from the guess.
      files.set(m.fileId, { summary: m.summary, config: m.summary.guess, stats: null, encodingMode: src.encodingMode, appWarnings: [] });
      render();
      analyze();
    } else if (m.type === 'analyze') {
      if (m.token !== token) return; // a newer analysis is already on its way
      for (const [id, s] of Object.entries(m.stats)) {
        const f = files.get(Number(id));
        if (f) f.stats = s as ReportStats;
      }
      render();
    } else if (m.type === 'check') {
      if (m.token !== token) return;
      check = { comparisons: m.comparisons, notes: m.notes };
      if (step === 1) renderPanels();
    } else if (m.type === 'exportCheck') {
      download(m.bytes, m.fileName);
    } else if (m.type === 'join') {
      // Step 3 (stage 5) will consume join results.
    } else {
      alert(`處理失敗：${m.message}`);
    }
  };

  function addFiles(list: FileList | File[]) {
    for (const file of Array.from(list)) {
      const id = ++nextId;
      sources.set(id, { file, encodingMode: 'auto' });
      read(id);
    }
  }

  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer) addFiles(e.dataTransfer.files); };
  input.onchange = () => { if (input.files) addFiles(input.files); input.value = ''; };
  renderAll();
}

function download(bytes: Uint8Array, fileName: string): void {
  const blob = new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
