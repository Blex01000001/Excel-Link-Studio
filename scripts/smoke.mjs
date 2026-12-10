// Browser smoke test of the BUILT file (dist/index.html): opens it from file://, runs the four steps
// on samples/, checks the key numbers and that nothing but local file/blob URLs was ever requested.
// Needs Playwright with Chromium (not a project dependency):  npm run build && npm run smoke
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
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

const SAMPLES = ['Pipeline', 'Piperun', 'Pipe_Part_Length', 'Instrument', 'Piping_Support'].map((n) => `samples/${n}_Report_sample.csv`);
const failures = [];
const check = (name, ok, detail = '') => { console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ' ' + detail}`); if (!ok) failures.push(name); };

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1200, height: 1000 } })).newPage();
const requests = [], errors = [];
page.on('request', (r) => requests.push(r.url()));
page.on('pageerror', (e) => errors.push(String(e)));
page.on('dialog', (d) => { errors.push('dialog: ' + d.message()); void d.dismiss(); });

await page.goto('file://' + file);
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

check('only local file / blob requests', requests.every((u) => u.startsWith('file:') || u.startsWith('blob:')), requests.filter((u) => !u.startsWith('file:') && !u.startsWith('blob:')).join());
check('no page errors', errors.length === 0, errors.join());
await browser.close();
if (failures.length) { console.error(`\n${failures.length} check(s) failed`); process.exit(1); }
console.log('\nsmoke test passed');
