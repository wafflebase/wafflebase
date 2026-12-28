import type { CellStyle } from './types';

/** What a cell with no `ff` / `fs` is drawn in, and what clearing writes. */
export const DefaultCellFontFamily = 'Arial';
export const DefaultCellFontSize = 10;

/** The band of `CellStyle.fs`, in points. */
export const MinCellFontSize = 1;
export const MaxCellFontSize = 400;

const MaxFontFamilyLength = 100;

/**
 * A stored or supplied font size as one every reader can trust: clamped to
 * the band and rounded to the half points Excel can hold, or `undefined` for
 * anything that is not a positive number.
 */
export function normalizeCellFontSize(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return undefined;
  }
  const rounded = Math.round(raw * 2) / 2;
  return Math.min(MaxCellFontSize, Math.max(MinCellFontSize, rounded));
}

/**
 * One font family name, or `undefined`. A list keeps its first name, and the
 * characters that could break out of a CSS or canvas font string are dropped:
 * the name can come from a file, the API or another client.
 */
export function normalizeCellFontFamily(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const name = raw
    .split(',')[0]
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"'\\;{}<>]/g, '')
    .trim()
    .slice(0, MaxFontFamilyLength)
    .trim();
  return name || undefined;
}

/**
 * The value a style patch may store for `key`. Only the font keys are
 * checked here; `undefined` means the patch says nothing about the key.
 */
export function sanitizeStyleValue(
  key: keyof CellStyle,
  value: CellStyle[keyof CellStyle],
): CellStyle[keyof CellStyle] {
  if (key === 'fs') return normalizeCellFontSize(value);
  if (key === 'ff') return normalizeCellFontFamily(value);
  return value;
}
