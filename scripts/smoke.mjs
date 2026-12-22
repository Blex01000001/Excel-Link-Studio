// Browser smoke test of the BUILT file (dist/index.html): opens it from file://, runs the four steps
// on samples/, checks the key numbers and that nothing but the page itself and blob URLs was ever requested.
// With --http it is served from a local server under /Excel-Link-Studio/, like on GitHub Pages.
// Needs Playwright with Chromium (not a project dependency):  npm run build && npm run smoke [-- --http]
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  console.error('Playwright is not installed. Install it (npm i -D playwright && npx playwright install chromium) to run the smoke test.');
  process.exit(2);
}
const file = resolve('dist/index.html');
if (!existsSync(file)) { console.error('dist/index.html not found: run npm run build first'); process.exit(2); }

let pageUrl = 'file://' + file;
let server;
if (process.argv.includes('--http')) {
  const path = '/Excel-Link-Studio/';
  server = createServer((req, res) => {
    if (req.url !== path) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(readFileSync(file));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  pageUrl = `http://127.0.0.1:${server.address().port}${path}`;
}
console.log(`testing ${pageUrl}`);

const SAMPLES = ['Pipeline', 'Piperun', 'Pipe_Part_Length', 'Instrument', 'Piping_Support'].map((n) => `samples/${n}_Report_sample.csv`);
const failures = [];
const check = (name, ok, detail = '') => { console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ' ' + detail}`); if (!ok) failures.push(name); };

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1200, height: 1000 } })).newPage();
const requests = [], errors = [];
page.on('request', (r) => requests.push(r.url()));
page.on('pageerror', (e) => errors.push(String(e)));
page.on('dialog', (d) => { errors.push('dialog: ' + d.message()); void d.dismiss(); });

await page.goto(pageUrl);
await page.setInputFiles('#input', SAMPLES);
await page.waitForFunction(() => document.querySelectorAll('.card').length === 5 && !document.body.innerText.includes('計算中'));
const types = await page.$$eval('#cards .card', (cs) => cs.map((c) => c.querySelector('select').selectedOptions[0].textContent));
check('five reports recognised', types.join() === 'Pipeline,Piperun,Pipe Part Length,Instrument,Piping Support', types.join());

await page.click('.step:nth-child(2)');
await page.waitForSelector('#panel2 .sides');
const check2 = await page.$eval('#panel2', (e) => e.innerText);
for (const k of ['2000A-VT-D201ND-01', '3000A-SW-30001-01', '1000A-N-10002-01']) check(`join check lists ${k}`, check2.includes(k));

await page.click('.step:nth-child(3)');
await page.selectOption('#panel3 .card select', 'pipeline:pipeline');
const add = async (group, col) => {
  const d = page.locator('#panel3 details', { hasText: group }).first();
  await d.evaluate((e) => { e.open = true; });
  await d.locator('.colrow', { hasText: new RegExp('^\\s*' + col.replace(/[()]/g, '\\$&') + '\\s*$') }).locator('input').click();
};
await add('Piping Support', 'SupportOid');
await add('Pipe Part Length', 'LENGTH(Pipe Part)');
await page.locator('#panel3 li.out').nth(1).locator('.ctrl select').first().selectOption('count');
await page.locator('#panel3 li.out').nth(2).locator('.ctrl select').first().selectOption('sum');
await page.waitForFunction(() => document.querySelector('.join-status')?.innerText.includes('✓'));

await page.click('.step:nth-child(4)');
await page.waitForSelector('.tabulator-row');
const rows = await page.$$eval('.tabulator-row', (rs) => rs.map((r) => [...r.querySelectorAll('.tabulator-cell')].map((c) => c.textContent)));
const lng = rows.find((r) => r[0] === '2000A-LNG-20001-01');
check('Pipeline base: 2000A-LNG-20001-01 has 3 supports', lng?.[1] === '3', JSON.stringify(lng));
check('Pipeline base: 2000A-LNG-20001-01 pipe length is 9100 MM', lng?.[2] === '9100 MM', JSON.stringify(lng));

await page.click('.step:nth-child(3)');
await page.selectOption('#panel3 .card select', 'piperun:piperun');
await page.waitForFunction(() => document.querySelector('.join-status')?.innerText.includes('共 6 列'));
const prev = await page.$eval('.join-status', (e) => e.innerText);
check('Piperun base: 6 rows', prev.includes('共 6 列'), prev);

// ---- .xlsx with several sheets, a title row, and columns linked by hand ----
const { default: XLSX } = await import('xlsx');
const wb = XLSX.utils.book_new();
const sheet = (name, rows) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
sheet('Runs', [['Demo title'], ['Pipeline', 'Piperun', 'SpecName', 'Npd'], ['L1', '3"-A', 'S', '3'], ['L1', '2"-A', 'S', '2']]);
sheet('Tags', [['Pipeline', 'Instrument_Tag', 'ReportingType', 'Size'], ['L1', '01', 'x', 3], ['L1', '02', 'x', 2], ['L1', '03', 'x', 2]]);
await page.reload();
await page.setInputFiles('#input', { name: 'demo.xlsx', mimeType: 'application/octet-stream', buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) });
await page.waitForFunction(() => document.querySelectorAll('#cards .card').length === 2 && !document.body.innerText.includes('計算中'));
check('xlsx: header found below the title row', await page.locator('#cards input[type=number]').first().inputValue() === '2');
await page.click('.step:nth-child(2)');
const link = page.locator('[data-link="piperun-instrument"]');
for (const [n, a, b] of [[0, 'Pipeline', 'Pipeline'], [1, 'Npd', 'Size']]) {
  await link.getByText('加一組對應欄位').click();
  await link.locator('select').nth(n * 2).selectOption(a);
  await link.locator('select').nth(n * 2 + 1).selectOption(b);
}
if (process.env.SMOKE_SHOT) await page.screenshot({ path: process.env.SMOKE_SHOT, fullPage: true });
await page.click('.step:nth-child(3)');
await page.selectOption('#panel3 .card select', 'piperun:piperun');
await add('Instrument', 'Instrument_Tag');
await page.waitForFunction(() => document.querySelectorAll('.join-status td').length === 6);
const linked = await page.$$eval('.join-status tr', (rs) => rs.slice(1).map((r) => r.lastElementChild.textContent));
check('xlsx: chosen columns drive the join, leading zeros kept', linked.join('|') === '01|02, 03', linked.join('|'));

const unexpected = requests.filter((u) => u !== pageUrl && !u.startsWith('blob:'));
check('only the page itself and blob URLs requested', unexpected.length === 0, unexpected.join());
const blocked = await page.evaluate(async (url) => {
  const violation = new Promise((done) => {
    document.addEventListener('securitypolicyviolation', (e) => done(e.effectiveDirective), { once: true });
    setTimeout(() => done('none'), 2000);
  });
  await fetch(url).catch(() => {});
  return violation;
}, pageUrl);
check('CSP blocks network requests', blocked === 'connect-src', blocked);
check('no page errors', errors.length === 0, errors.join());
await browser.close();
server?.close();
if (failures.length) { console.error(`\n${failures.length} check(s) failed`); process.exit(1); }
console.log('\nsmoke test passed');
