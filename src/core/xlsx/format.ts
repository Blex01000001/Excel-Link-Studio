/** How a number cell is turned into text; everything not listed here is shown as a plain number. */
export type NumberKind = 'general' | 'date' | 'elapsed' | { zeroPad: number };

const DATE_IDS = (id: number) => (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47 && id !== 46) || (id >= 50 && id <= 58);

/** `code` is the custom format of the workbook, undefined for the built-in ids. */
export function numberKind(id: number, code: string | undefined): NumberKind {
  if (code === undefined) return id === 46 ? 'elapsed' : DATE_IDS(id) ? 'date' : 'general';
  // Only the first section (positive numbers), without literals, escaped characters and [colour] / [locale] parts.
  const bare = code.replace(/"[^"]*"/g, '').replace(/[\\_*]./g, '').split(';')[0];
  if (/\[(h+|m+|s+)\]/i.test(bare)) return 'elapsed';
  const f = bare.replace(/\[[^\]]*\]/g, '');
  if (/^0{2,}$/.test(f)) return { zeroPad: f.length };
  if (/general/i.test(f)) return 'general';
  return /[ymdhs]/i.test(f) ? 'date' : 'general';
}

const two = (n: number) => String(n).padStart(2, '0');
const DAY = 86400;

function clock(seconds: number, withSeconds: boolean): string {
  const h = Math.floor(seconds / 3600), m = Math.floor(seconds / 60) % 60, s = seconds % 60;
  return `${h}:${two(m)}${withSeconds || s ? ':' + two(s) : ''}`;
}

/** 2026/12/1 or 2026/12/1 10:00, the way the CSV exports write dates. */
function dateText(serial: number, date1904: boolean): string {
  const total = Math.round(serial * DAY);
  const days = Math.floor(total / DAY), secs = total % DAY;
  if (days === 0 && !date1904) return clock(secs, false);
  // Excel counts a 1900-02-29 that never existed, so serials before it are off by one.
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days < 60 ? 31 : 30);
  const d = new Date(epoch + days * DAY * 1000);
  const date = `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  return secs ? `${date} ${clock(secs, false)}` : date;
}

/** Text of a numeric cell. Values are cut to the 15 digits Excel shows (0.30000000000000004 -> 0.3). */
export function numberText(raw: string, kind: NumberKind, date1904: boolean): string {
  const n = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(n)) return raw;
  if (kind === 'date' && n >= 0 && n < 2958466) return dateText(n, date1904);
  if (kind === 'elapsed' && n >= 0) return clock(Math.round(n * DAY), false);
  const text = String(Number(n.toPrecision(15)));
  if (typeof kind === 'object' && /^\d+$/.test(text)) return text.padStart(kind.zeroPad, '0');
  return text;
}
