import { BadRequestException } from '@nestjs/common';
import {
  normalizeRangeStylePatch,
  parseWorksheetCellKey,
  safeWorksheetRecordEntries,
  sparseAxes,
  storedAxisOrder,
} from '@wafflebase/sheets';
import type {
  CellStyle,
  RangeStylePatch,
  WorksheetGridShape,
} from '@wafflebase/sheets';
import { parseCellStyle } from './cell-style';

/**
 * Validate a `{ rangeStyles: RangeStylePatch[] }` body. Each patch is run
 * through the sheets-engine `normalizeRangeStylePatch` (validates the range and
 * the style), which returns `undefined` for an invalid patch; those are
 * rejected with a 400.
 */
export function parseRangeStyles(body: unknown): RangeStylePatch[] {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException(
      'body must be an object { rangeStyles: [...] }',
    );
  }
  const patches = (body as Record<string, unknown>).rangeStyles;
  if (!Array.isArray(patches)) {
    throw new BadRequestException("'rangeStyles' must be an array");
  }
  return patches.map((raw, i) => {
    let normalized: RangeStylePatch | undefined;
    try {
      normalized = normalizeRangeStylePatch(raw as RangeStylePatch);
    } catch {
      // A malformed patch (e.g. a missing `range`) makes the normalizer
      // throw rather than return undefined; treat both as a 400.
      normalized = undefined;
    }
    if (!normalized) {
      throw new BadRequestException(
        `rangeStyles[${i}] is not a valid range style patch`,
      );
    }
    return normalized;
  });
}

/**
 * Validate a `{ style: CellStyle | null }` body for the whole-sheet style.
 * `null` clears it; an object is validated with `parseCellStyle`. An omitted
 * `style` is a 400 rather than a clear: the write merges onto the stored style,
 * so treating a missing (or misspelled) key as "clear" would silently delete
 * the sheet's formatting behind a 200.
 */
export function parseSheetStyle(body: unknown): CellStyle | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException(
      'body must be an object { style: {...} | null }',
    );
  }
  const style = (body as Record<string, unknown>).style;
  if (style === undefined) {
    throw new BadRequestException(
      "'style' must be an object or null (null clears the sheet style)",
    );
  }
  if (style === null) return null;
  return parseCellStyle(style);
}

/**
 * Backstop on the size of one tab's range-style layer when appending. Matches
 * the 10,000 the other bulk v1 routes allow (cells per write, rows per
 * insert) and sits above what an XLSX import leaves on a tab, so it only
 * stops a layer an append would keep growing. PUT can still write a
 * compacted layer of any size.
 */
export const MAX_RANGE_STYLE_PATCHES = 10_000;

/** Upper bound on the patches one append may carry. */
export const MAX_APPENDED_RANGE_STYLES = 100;

/**
 * Validate a `{ rangeStyles: RangeStylePatch[] }` body for appending patches
 * to the layer: 1..MAX_APPENDED_RANGE_STYLES patches, each style checked
 * field by field with `parseCellStyle` (unknown keys are a 400) and then
 * normalized like `parseRangeStyles`.
 */
export function parseRangeStylesAppend(body: unknown): RangeStylePatch[] {
  const patches = parseRangeStyles(body);
  if (patches.length === 0 || patches.length > MAX_APPENDED_RANGE_STYLES) {
    throw new BadRequestException(
      `'rangeStyles' must hold 1 to ${MAX_APPENDED_RANGE_STYLES} patches`,
    );
  }
  return patches.map((patch) => ({
    range: patch.range,
    style: parseCellStyle(patch.style),
  }));
}

/**
 * The indices of `stored` patches that `added` (appended after them) fully
 * shadows: every style key of the stored patch is set by some added patch
 * whose range contains the stored patch's range. This is the rule
 * `pruneShadowedRangeStylePatches` drops a whole patch by (a patch it would
 * only trim is kept), computed directly so it stays O(stored × added): each
 * stored patch is tested against each added range once, after a quick reject
 * against the bounding box of all added ranges. `undefined` entries
 * (unreadable stored patches) are never reported. Ascending order.
 */
export function shadowedRangeStyleIndices(
  stored: Array<RangeStylePatch | undefined>,
  added: RangeStylePatch[],
): number[] {
  const covers = added.map((patch) => ({
    r1: patch.range[0].r,
    c1: patch.range[0].c,
    r2: patch.range[1].r,
    c2: patch.range[1].c,
    keys: Object.keys(patch.style),
  }));
  if (covers.length === 0) return [];
  const bounds = {
    r1: Math.min(...covers.map((a) => a.r1)),
    c1: Math.min(...covers.map((a) => a.c1)),
    r2: Math.max(...covers.map((a) => a.r2)),
    c2: Math.max(...covers.map((a) => a.c2)),
  };

  const out: number[] = [];
  stored.forEach((patch, index) => {
    if (!patch) return;
    const [from, to] = patch.range;
    if (
      from.r < bounds.r1 ||
      from.c < bounds.c1 ||
      to.r > bounds.r2 ||
      to.c > bounds.c2
    ) {
      return;
    }
    const needed = new Set(Object.keys(patch.style));
    for (const cover of covers) {
      if (
        cover.r1 > from.r ||
        cover.c1 > from.c ||
        cover.r2 < to.r ||
        cover.c2 < to.c
      ) {
        continue;
      }
      for (const key of cover.keys) needed.delete(key);
      if (needed.size === 0) {
        out.push(index);
        return;
      }
    }
  });
  return out;
}

/** The per-cell style keys an append rewrites on one stored cell. */
export type CellStyleOverride = {
  /** The cell's key in `worksheet.cells` (`rowId,colId`). */
  key: string;
  style: Partial<CellStyle>;
};

/**
 * The per-cell style values that `added` must rewrite so formatting a range
 * renders as asked. Cell styles sit above range styles
 * (`resolveWorksheetCellStyle`), so a range patch alone cannot turn off a
 * `b: true` a cell sets for itself. The editor's format-selection handles
 * this in `Sheet.applyStylePatchToExistingCells`: every populated cell in the
 * range that sets one of the patch's keys to a different value gets the
 * patch's value. This mirrors it on the stored worksheet: for each stored
 * cell inside some added range, the keys it already sets that the patches
 * (later ones win per key) change. Cells without their own value for a key
 * keep inheriting the range style. O(rows + columns + stored cells × added).
 */
export function cellStyleOverrides(
  ws: WorksheetGridShape,
  added: RangeStylePatch[],
): CellStyleOverride[] {
  if (added.length === 0) return [];
  const rowIndex = new Map<string, number>();
  const colIndex = new Map<string, number>();
  const sparse = sparseAxes(ws);
  if (!sparse) {
    (storedAxisOrder(ws, 'row') ?? []).forEach((id, i) => rowIndex.set(id, i + 1));
    (storedAxisOrder(ws, 'column') ?? []).forEach((id, i) => colIndex.set(id, i + 1));
  }

  const out: CellStyleOverride[] = [];
  for (const [key, cell] of safeWorksheetRecordEntries(ws.cells)) {
    const own = cell?.s;
    if (!own || typeof own !== 'object') continue;
    const { rowId, colId } = parseWorksheetCellKey(key);
    const r = sparse ? sparse.rows.indexOf(rowId) : rowIndex.get(rowId);
    const c = sparse ? sparse.cols.indexOf(colId) : colIndex.get(colId);
    if (r === undefined || c === undefined) continue;

    const next: Partial<Record<keyof CellStyle, unknown>> = {};
    for (const patch of added) {
      const [from, to] = patch.range;
      if (r < from.r || r > to.r || c < from.c || c > to.c) continue;
      for (const k of Object.keys(patch.style) as Array<keyof CellStyle>) {
        if (own[k] !== undefined) next[k] = patch.style[k];
      }
    }
    const style: Partial<Record<keyof CellStyle, unknown>> = {};
    for (const k of Object.keys(next) as Array<keyof CellStyle>) {
      if (next[k] !== undefined && next[k] !== own[k]) style[k] = next[k];
    }
    if (Object.keys(style).length > 0) {
      out.push({ key, style: style as Partial<CellStyle> });
    }
  }
  return out;
}
