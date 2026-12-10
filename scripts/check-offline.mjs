// Fails the build if dist/index.html is not a self-contained offline file.
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const file = 'dist/index.html';
if (!existsSync(file)) { console.error(`✗ ${file} not found (run vite build first)`); process.exit(1); }
const files = readdirSync('dist');
let ok = true;
const fail = (m) => { console.error('✗ ' + m); ok = false; };

if (files.length !== 1 || files[0] !== 'index.html') fail(`dist must contain only index.html, found: ${files.join(', ')}`);

const html = readFileSync(file, 'utf8');
if (/<script[^>]+\bsrc=/i.test(html)) fail('external <script src> found');
if (/<link[^>]+\bhref=/i.test(html.replace(/<link[^>]+rel=["']?(icon|shortcut icon)[^>]*>/gi, ''))) fail('external <link href> found');
if (/@import\s+(url\()?["']?https?:/i.test(html)) fail('CSS @import of remote URL found');
if (!/Content-Security-Policy/i.test(html)) fail('CSP meta tag missing');

// Network API calls that would send data out. Library code mentions URLs in comments/strings,
// so only flag actual request primitives.
for (const [name, re] of [
  ['fetch(', /\bfetch\s*\(/], ['XMLHttpRequest', /\bnew\s+XMLHttpRequest\b/],
  ['WebSocket', /\bnew\s+WebSocket\b/], ['sendBeacon', /\.sendBeacon\s*\(/], ['EventSource', /\bnew\s+EventSource\b/],
]) {
  if (re.test(html)) console.warn(`! ${name} appears in bundle (review: may be dead code in a library)`);
}
console.log(`${ok ? '✓' : '✗'} offline check: dist/index.html ${(html.length / 1024).toFixed(0)} KB`);
process.exit(ok ? 0 : 1);
