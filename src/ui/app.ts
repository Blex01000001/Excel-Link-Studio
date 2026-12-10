import './style.css';
import EngineWorker from '../worker/engine.worker?worker&inline';
import type { WorkerRequest, WorkerResponse } from '../worker/protocol';
import type { EncodingMode, ReportConfig, ReportStats } from '../core/types';
import { TYPE_LABEL } from '../core/schema/labels';
import { renderCard, type CardState } from './reportCard';
import { renderCheck, type CheckState } from './checkView';
import * as P from './plan';
import { renderStep3, type JoinStatus } from './step3';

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
    <div id="panel2" hidden></div>
    <div id="panel3" hidden></div>`;
  const stepsEl = root.querySelector<HTMLElement>('#steps')!;
  const panel1 = root.querySelector<HTMLElement>('#panel1')!;
  const panel2 = root.querySelector<HTMLElement>('#panel2')!;
  const panel3 = root.querySelector<HTMLElement>('#panel3')!;
  let step = 0;
  let check: CheckState | null = null;

  // ---- step 3 state ----
  let plan = P.emptyPlan();
  let joinStatus: JoinStatus = null;
  let joinToken = 0;
  let step3: ReturnType<typeof renderStep3> | null = null;

  /** First report of each type (lowest file id), as step 3 sees them. Matches the worker's choice. */
  function views(): P.ReportView[] {
    const out: P.ReportView[] = [];
    for (const [, f] of [...files.entries()].sort((a, b) => a[0] - b[0])) {
      const t = f.config.type;
      if (t === 'unknown' || out.some((v) => v.type === t)) continue;
      out.push({ type: t, fileName: f.summary.name, columns: f.summary.columns, config: f.config, stats: f.stats });
    }
    return out;
  }

  function sendJoin() {
    const jp = P.toJoinPlan(plan);
    if (!jp || jp.outputs.length === 0) {
      joinToken++; // drop any answer still on its way
      joinStatus = null;
      step3?.setJoin(null);
      return;
    }
    const configs: Record<number, ReportConfig> = {};
    for (const [id, f] of files) configs[id] = f.config;
    joinStatus = 'pending';
    step3?.setJoin('pending');
    send({ type: 'join', token: ++joinToken, plan: jp, configs });
  }

  function setPlan(next: P.PlanState, rerender = true) {
    plan = next;
    if (rerender && step === 2) renderPanels();
    sendJoin();
  }
  const step3Api: Parameters<typeof renderStep3>[0] = {
    getPlan: () => plan,
    getViews: views,
    update: (next, rerender) => setPlan(next, rerender),
    actions: {
      setBase: (id) => {
        const choice = P.BASE_CHOICES.find((c) => P.baseId(c.base) === id);
        if (choice) setPlan(P.setBase(plan, views(), choice.base));
      },
      add: (src, col) => setPlan(P.addOutput(plan, views(), src, col)),
      removeColumn: (src, col) => setPlan(P.removeColumn(plan, src, col)),
      remove: (id) => setPlan(P.removeOutput(plan, id)),
      move: (id, to) => setPlan(P.moveOutput(plan, id, to)),
      setAgg: (id, agg) => setPlan(P.setAgg(plan, views(), id, agg)),
      setLabel: (id, label) => setPlan(P.setLabel(plan, id, label), false),
      setUnit: (id, unit) => setPlan(P.setUnit(plan, id, unit)),
    },
  };

  function renderSteps() {
    stepsEl.replaceChildren(
      ...STEPS.map((label, i) => {
        const enabled = i === 0 || ((i === 1 || i === 2) && files.size > 0);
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
    panel3.hidden = step !== 2;
    if (step === 1) panel2.replaceChildren(renderCheck(check, { onExport }));
    if (step === 2) {
      step3 = renderStep3(step3Api);
      panel3.replaceChildren(step3.root);
      step3.setJoin(joinStatus);
      step3.restore();
    }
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
    sendJoin();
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
      // Relations may have changed (e.g. a key column was changed): refit aggregations, recompute if needed.
      const fitted = P.normalize(plan, views());
      const changed = JSON.stringify(fitted.outputs) !== JSON.stringify(plan.outputs);
      plan = fitted;
      render();
      if (changed) sendJoin();
    } else if (m.type === 'check') {
      if (m.token !== token) return;
      check = { comparisons: m.comparisons, notes: m.notes };
      if (step === 1) renderPanels();
    } else if (m.type === 'exportCheck') {
      download(m.bytes, m.fileName);
    } else if (m.type === 'join') {
      if (m.token !== joinToken) return;
      joinStatus = m;
      if (step === 2) step3?.setJoin(m);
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
