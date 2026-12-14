/**
 * A1 reference helpers for the sheets tools (1-based rows and columns).
 * Letter and reference conversion is the sheets engine's own
 * (`@wafflebase/sheets` coordinates); this file only adds the validation and
 * range shape the tools need, so an agent's typo is a clear tool error.
 */
import {
  parseColumnLabel,
  parseRef,
  toColumnLabel,
  toSref,
} from '@wafflebase/sheets';

export interface CellPos {
  row: number;
  col: number;
}

export interface RangeBounds {
  start: CellPos;
  end: CellPos;
}

/** The XLSX grid limits the engine's importer also uses (`xlsx-drawings.ts`). */
const MAX_ROW = 1_048_576;
const MAX_COL = 16_384;

export const columnToLetters = (col: number): string => toColumnLabel(col);

export const lettersToColumn = (letters: string): number =>
  parseColumnLabel(letters);

export function toA1(pos: CellPos): string {
  return toSref({ r: pos.row, c: pos.col });
}

/** Parse `B3` (or `$B$3`). Throws on anything else. */
export function parseA1(ref: string): CellPos {
  const match = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(ref.trim());
  if (!match) {
    throw new Error(`"${ref}" is not an A1 cell reference (e.g. "B3")`);
  }
  const { r: row, c: col } = parseRef(`${match[1].toUpperCase()}${match[2]}`);
  if (row < 1 || row > MAX_ROW || col < 1 || col > MAX_COL) {
    throw new Error(`"${ref}" is outside the sheet`);
  }
  return { row, col };
}

/** Parse `A1:C5` or a single cell `B2`; corners may be given in any order. */
export function parseRange(range: string): RangeBounds {
  const parts = range.trim().split(':');
  if (parts.length > 2 || parts.some((p) => p.length === 0)) {
    throw new Error(`"${range}" is not an A1 range (e.g. "A1:C10")`);
  }
  const a = parseA1(parts[0]);
  const b = parts.length === 2 ? parseA1(parts[1]) : a;
  return {
    start: { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) },
    end: { row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) },
  };
}

export function rangeToA1({ start, end }: RangeBounds): string {
  const a = toA1(start);
  const b = toA1(end);
  return a === b ? a : `${a}:${b}`;
}

export function rangeCellCount({ start, end }: RangeBounds): number {
  return (end.row - start.row + 1) * (end.col - start.col + 1);
}
