import type { DecodeResult, EncodingMode } from '../types';

/**
 * Bytes -> text.
 *  auto  : UTF-8 BOM -> UTF-8; strictly valid UTF-8 -> UTF-8; otherwise Big5.
 *  utf-8 : forced UTF-8 (invalid bytes become U+FFFD, reported via hadErrors).
 *  big5  : forced Big5.
 */
export function decodeBytes(bytes: Uint8Array, mode: EncodingMode = 'auto'): DecodeResult {
  const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;

  if (mode === 'big5') return decodeWith(bytes, 'big5', 'big5');

  if (mode === 'utf-8') return decodeWith(bytes, 'utf-8', hasBom ? 'utf-8-bom' : 'utf-8');

  // auto
  if (hasBom) return decodeWith(bytes, 'utf-8', 'utf-8-bom');
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: stripBom(text), encoding: 'utf-8', hadErrors: false };
  } catch {
    return decodeWith(bytes, 'big5', 'big5');
  }
}

function decodeWith(
  bytes: Uint8Array,
  label: 'utf-8' | 'big5',
  encoding: DecodeResult['encoding'],
): DecodeResult {
  const text = new TextDecoder(label).decode(bytes); // non-fatal; strips a UTF-8 BOM itself
  return { text: stripBom(text), encoding, hadErrors: text.includes('�') };
}

function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}
