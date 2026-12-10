import * as XLSX from 'xlsx';
import { TabulatorFull as Tabulator } from 'tabulator-tables';
import tabulatorCss from 'tabulator-tables/dist/css/tabulator.min.css?inline';
import EngineWorker from './worker/engine.worker?worker&inline';
import type { WorkerResponse } from './worker/protocol';

// Stage 0 smoke page: confirms Worker, Papa Parse, SheetJS and Tabulator are all bundled.
const style = document.createElement('style');
style.textContent = tabulatorCss;
document.head.appendChild(style);

const app = document.getElementById('app')!;
app.innerHTML = '<h1>Excel Link Studio</h1><p id="status">載入中…</p><div id="grid"></div>';

const worker = new EngineWorker();
worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
  const rows = JSON.parse(e.data.payload) as string[][];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Smoke');
  document.getElementById('status')!.textContent =
    `Worker OK / Papa Parse OK / SheetJS OK（${rows.length} 列，保留 01 與 3"）`;
  new Tabulator('#grid', {
    data: rows.map((r) => ({ a: r[0], b: r[1] })),
    columns: [{ title: 'A', field: 'a' }, { title: 'B', field: 'b' }],
    layout: 'fitColumns',
  });
};
worker.postMessage({ id: 1, type: 'ping', payload: '01,"3""-LNG"\nD201ND,x' });
