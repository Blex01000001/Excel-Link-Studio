import './style.css';
import EngineWorker from '../worker/engine.worker?worker&inline';
import { MAX_SHEETS, type LinkRelations, type WorkerRequest, type WorkerResponse } from '../worker/protocol';
import type { EncodingMode, ReportConfig, ReportLink, ReportStats } from '../core/types';
import { TYPE_LABEL } from '../core/schema/labels';
import { renderCard, type CardState } from './reportCard';
import { renderCheck, type CheckState } from './checkView';
import { renderLinks } from './linkView';
import { findLink, setLink } from '../core/join/links';
import * as P from './plan';
import { renderStep3, type JoinStatus } from './step3';
import { renderStep4 } from './step4';
import {
  applyEntry, buildSettings, matchReport, parseSettings, type ReportSetting, type Settings,
} from '../core/config/settings';
import type { FileSummary } from '../worker/protocol';

const STEPS = ['1 報表', '2 欄位對應與檢查', '3 選欄位', '4 預覽與匯出'];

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
    <div class="topbar"><h1>Excel Link Studio</h1>
      <div class="tools"><button id="saveSettings">儲存設定</button><button id="loadSettings">載入設定…</button>
        <input id="settingsInput" type="file" accept=".json,application/json" hidden></div></div>
    <div id="notice"></div>
    <div class="steps" id="steps"></div>
    <div id="panel1"><div class="drop" id="drop">把 Smart 3D 匯出的 Excel（.xlsx）或 CSV 拖到這裡
      <button id="pick">選擇檔案…</button><input id="input" type="file" accept=".xlsx,.xlsm,.csv,text/csv" multiple hidden></div>
    <div class="cards" id="cards"></div></div>
    <div id="panel2" hidden></div>
    <div id="panel3" hidden></div>
    <div id="panel4" hidden></div>`;
  const stepsEl = root.querySelector<HTMLElement>('#steps')!;
  const panel1 = root.querySelector<HTMLElement>('#panel1')!;
  const panel2 = root.querySelector<HTMLElement>('#panel2')!;
  const panel3 = root.querySelector<HTMLElement>('#panel3')!;
  const panel4 = root.querySelector<HTMLElement>('#panel4')!;
  const noticeEl = root.querySelector<HTMLElement>('#notice')!;
  let step = 0;
  let check: CheckState | null = null;
  /** Column pairs the user chose in step 2; report pairs that are not listed use the automatic columns. */
  let links: ReportLink[] = [];
  let linkRelations: LinkRelations = { pipeline: {}, piperun: {} };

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
      out.push({ type: t, fileName: f.summary.name, columns: f.summary.columns, config: f.config, stats: f.stats,
        links: { pipeline: linkRelations.pipeline[t], piperun: linkRelations.piperun[t] },
      });
    }
    return out;
  }

  // ---- notices & settings ----
  function notify(lines: string[], warn = false) {
    noticeEl.replaceChildren();
    if (lines.length === 0) return;
    const box = document.createElement('div');
    box.className = `notice${warn ? ' warn' : ''}`;
    const x = document.createElement('button');
    x.className = 'mini x';
    x.textContent = '✕';
    x.onclick = () => noticeEl.replaceChildren();
    box.appendChild(x);
    for (const l of lines) box.appendChild(Object.assign(document.createElement('div'), { textContent: l }));
    noticeEl.appendChild(box);
  }

  /** Settings loaded by the user; applied to the files loaded now and to those dropped later. */
  let pendingSettings: Settings | null = null;

  /** Config for a report according to the pending settings, or null if none fits. */
  function configFromSettings(sm: FileSummary): { config: ReportConfig; entry: ReportSetting; lines: string[] } | null {
    if (!pendingSettings) return null;
    const names = sm.columns.map((c) => c.name);
    const m = matchReport(pendingSettings.reports, names, sm.detected.type);
    if (!m) return null;
    const { config, missing } = applyEntry(m.entry, names);
    const lines: string[] = [];
    if (!m.exact) lines.push(`「${sm.name}」的欄位與儲存設定時不同，已依報表類型套用鍵欄`);
    if (missing.length) lines.push(`「${sm.name}」找不到設定中的欄位：${missing.join('、')}`);
    return { config, entry: m.entry, lines };
  }

  function reportSettings(): ReportSetting[] {
    return views().map((v) => ({
      type: v.type,
      headerSignature: v.columns.map((c) => c.name),
      keyColumns: v.config.keyColumns,
      matchColumns: v.config.matchColumns,
    }));
  }

  function saveSettings() {
    const reports = reportSettings();
    if (reports.length === 0 && plan.outputs.length === 0) { notify(['還沒有可儲存的內容：請先載入報表或選擇欄位'], true); return; }
    const text = JSON.stringify(buildSettings(reports, P.planToSettings(plan), links), null, 2);
    download(new TextEncoder().encode(text), 'excel-link-settings.json', 'application/json');
    notify([`已儲存設定：${reports.length} 份報表的鍵欄對應、${plan.outputs.length} 個輸出欄位（只含欄名，不含資料）`]);
  }

  function loadSettings(text: string) {
    const r = parseSettings(text);
    if (!r.ok) { notify([`無法載入設定：${r.error}`], true); return; }
    pendingSettings = r.settings;
    const lines: string[] = [];
    const used = new Set<ReportSetting>();
    let applied = 0;
    for (const f of files.values()) {
      const c = configFromSettings(f.summary);
      if (!c) { lines.push(`「${f.summary.name}」沒有對應的設定，維持自動猜測`); continue; }
      f.config = c.config;
      f.stats = null;
      used.add(c.entry);
      applied++;
      lines.push(...c.lines);
    }
    for (const e of r.settings.reports) if (!used.has(e)) lines.push(`設定中的「${TYPE_LABEL[e.type]}」報表尚未載入，載入後會自動套用`);
    links = r.settings.links ?? [];
    plan = P.planFromSettings(r.settings.plan);
    notify(
      [`已載入設定：${applied} 份報表套用鍵欄對應，${plan.outputs.length} 個輸出欄位`, ...lines],
      lines.length > 0,
    );
    render();
    analyze();
  }

  const currentConfigs = (): Record<number, ReportConfig> => {
    const configs: Record<number, ReportConfig> = {};
    for (const [id, f] of files) configs[id] = f.config;
    return configs;
  };

  // ---- step 4 ----
  let step4: ReturnType<typeof renderStep4> | null = null;
  let dataToken = 0;
  let exportJoinToken = 0;

  function goStep(i: number) {
    if (step === 3 && i !== 3) { step4?.destroy(); step4 = null; }
    step = i;
    if (i === 3) {
      step4 = renderStep4({
        onSaveSettings: saveSettings,
        onExport: (rowOrder, fileName) => {
          const jp = P.toJoinPlan(plan);
          if (jp) send({ type: 'exportJoin', token: ++exportJoinToken, plan: jp, configs: currentConfigs(), links, rowOrder, fileName });
        },
      });
      panel4.replaceChildren(step4.root);
      const jp = P.toJoinPlan(plan);
      if (jp) {
        step4.setData('loading');
        send({ type: 'joinData', token: ++dataToken, plan: jp, configs: currentConfigs(), links });
      }
    }
    renderAll();
  }

  function sendJoin() {
    const jp = P.toJoinPlan(plan);
    if (!jp || jp.outputs.length === 0) {
      joinToken++; // drop any answer still on its way
      joinStatus = null;
      renderSteps();
      step3?.setJoin(null);
      return;
    }
    joinStatus = 'pending';
    renderSteps();
    step3?.setJoin('pending');
    send({ type: 'join', token: ++joinToken, plan: jp, configs: currentConfigs(), links });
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
      setSeparator: (sep) => setPlan(P.setSeparator(plan, sep), false),
    },
  };

  function renderSteps() {
    stepsEl.replaceChildren(
      ...STEPS.map((label, i) => {
        const joinOk = typeof joinStatus === 'object' && joinStatus !== null && joinStatus.ok;
        const enabled = i === 0 || ((i === 1 || i === 2) && files.size > 0) || (i === 3 && joinOk);
        const s = document.createElement('span');
        s.className = `step ${i === step ? 'active' : enabled ? 'clickable' : 'todo disabled'}`;
        s.textContent = label;
        if (enabled) s.onclick = () => goStep(i);
        return s;
      }),
    );
  }
  function renderPanels() {
    panel1.hidden = step !== 0;
    panel2.hidden = step !== 1;
    panel3.hidden = step !== 2;
    panel4.hidden = step !== 3;
    if (step === 1) {
      const editor = renderLinks(views(), links, { onPairs });
      const customPipePart = findLink(links, 'piperun', 'pipepart') !== undefined;
      panel2.replaceChildren(...(editor ? [editor] : []), renderCheck(check, customPipePart, { onExport, onExportPipePart }));
    }
    if (step === 2) {
      step3 = renderStep3(step3Api);
      panel3.replaceChildren(step3.root);
      step3.setJoin(joinStatus);
      step3.restore();
    }
  }
  function renderAll() {
    if (files.size === 0 || (step === 3 && P.toJoinPlan(plan) === null)) step = 0;
    renderSteps();
    renderPanels();
  }

  let exportToken = 0;
  function onExport(targets: { comparisonId: string; side: 'a' | 'b' }[], fileName: string) {
    send({ type: 'exportCheck', token: ++exportToken, targets, fileName });
  }
  function onExportPipePart(fileName: string) {
    send({ type: 'exportPipePart', token: ++exportToken, configs: currentConfigs(), links, fileName });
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
        return renderCard(f, { onConfig, onEncoding, onHeaderRow, onRemove });
      }),
    );
    renderAll();
  }

  function analyze() {
    const configs: Record<number, ReportConfig> = {};
    for (const [id, f] of files) configs[id] = f.config;
    send({ type: 'analyze', token: ++token, configs, links });
    check = null;
    send({ type: 'check', token, configs, links });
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
  function onPairs(a: ReportLink['a'], b: ReportLink['b'], pairs: ReportLink['pairs'] | null) {
    links = setLink(links, a, b, pairs);
    analyze();
  }
  function onHeaderRow(id: number, headerRow: number) {
    send({ type: 'setHeaderRow', fileId: id, headerRow });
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
    void src.file.arrayBuffer().then((buffer) => {
      const name = src.file.name;
      if (isWorkbook(name)) send({ type: 'readXlsx', fileId: id, name, buffer }, [buffer]);
      else send({ type: 'readCsv', fileId: id, name, buffer, encoding: src.encodingMode }, [buffer]);
    });
  }

  /** Show reports the worker has read. Re-reading (e.g. a new encoding) restarts from the guess, or from the loaded settings if any. */
  function addReports(summaries: FileSummary[]): string[] {
    const lines: string[] = [];
    for (const summary of summaries) {
      const src = sources.get(summary.fileId);
      if (!src) continue; // removed while loading
      const fromSettings = configFromSettings(summary);
      lines.push(...(fromSettings?.lines ?? []));
      files.set(summary.fileId, {
        summary, config: fromSettings?.config ?? summary.guess, stats: null, encodingMode: src.encodingMode, appWarnings: [],
      });
    }
    render();
    analyze();
    return lines;
  }

  worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
    const m = e.data;
    if (m.type === 'readCsv') {
      const lines = addReports([m.summary]);
      if (lines.length) notify(lines, true);
    } else if (m.type === 'readXlsx') {
      const src = sources.get(m.fileId);
      if (!src) return;
      for (const sm of m.summaries) sources.set(sm.fileId, src);
      const lines = addReports(m.summaries);
      if (m.hidden.length) lines.push(`「${src.file.name}」的隱藏工作表未載入：${m.hidden.join('、')}`);
      if (lines.length) notify(lines, true);
    } else if (m.type === 'analyze') {
      if (m.token !== token) return; // a newer analysis is already on its way
      linkRelations = m.linkRelations;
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
      check = { comparisons: m.comparisons, pipePart: m.pipePart, notes: m.notes };
      if (step === 1) renderPanels();
    } else if (m.type === 'exportCheck') {
      download(m.bytes, m.fileName);
    } else if (m.type === 'join') {
      if (m.token !== joinToken) return;
      joinStatus = m;
      renderSteps(); // step 4 is only reachable while the plan computes cleanly
      if (step === 2) step3?.setJoin(m);
    } else if (m.type === 'joinData') {
      if (m.token === dataToken) step4?.setData(m.ok ? m : { errors: m.errors });
    } else if (m.type === 'exportJoin' || m.type === 'exportPipePart') {
      if (m.ok) download(m.bytes, m.fileName);
      else notify(m.errors, true);
    } else {
      const name = m.fileId === undefined ? undefined : sources.get(m.fileId)?.file.name;
      notify([name ? `無法讀取「${name}」：${m.message}` : `處理失敗：${m.message}`], true);
    }
  };

  function addFiles(list: FileList | File[]) {
    for (const file of Array.from(list)) {
      const id = nextId + 1;
      nextId += isWorkbook(file.name) ? MAX_SHEETS : 1;
      sources.set(id, { file, encodingMode: 'auto' });
      read(id);
    }
  }

  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer) addFiles(e.dataTransfer.files); };
  input.onchange = () => { if (input.files) addFiles(input.files); input.value = ''; };
  root.querySelector<HTMLButtonElement>('#saveSettings')!.onclick = saveSettings;
  const settingsInput = root.querySelector<HTMLInputElement>('#settingsInput')!;
  root.querySelector<HTMLButtonElement>('#loadSettings')!.onclick = () => settingsInput.click();
  settingsInput.onchange = () => {
    const f = settingsInput.files?.[0];
    settingsInput.value = '';
    if (f) void f.text().then(loadSettings);
  };
  renderAll();
}

const isWorkbook = (name: string): boolean => /\.(xlsx|xlsm|xls)$/i.test(name);

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function download(bytes: Uint8Array, fileName: string, mime = XLSX_MIME): void {
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
