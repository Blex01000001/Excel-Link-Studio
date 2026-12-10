/** Base name (no extension) safe for Windows / macOS: forbidden characters become "_"; blank falls back. */
export function safeBaseName(raw: string, fallback = 'excel-link-result'): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\.xlsx$/i, '')
    .replace(/[. ]+$/, ''); // Windows drops trailing dots and spaces
  return cleaned === '' ? fallback : cleaned.slice(0, 100);
}

/** Some environments drop non-ASCII download names (the file arrives as "download"). */
export const hasNonAscii = (s: string): boolean => /[^\x20-\x7e]/.test(s);
