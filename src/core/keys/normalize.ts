/** Separator for composite keys; cannot appear in report text. */
export const KEY_SEP = '\u0001';

/** Key matching rule: only surrounding whitespace is ignored; case is significant. */
export const normalizeKey = (v: string): string => v.trim();

export const compositeKey = (a: string, b: string): string => normalizeKey(a) + KEY_SEP + normalizeKey(b);
