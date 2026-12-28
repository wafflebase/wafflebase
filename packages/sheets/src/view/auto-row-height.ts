import { parseRef } from '../model/core/coordinates';
import type { CellStyle, Grid } from '../model/core/types';
import type { AxisIndex } from '../model/workbook/axis-index';
import { cellFontSizePx } from './cell-font';
import {
  CellFontSize,
  CellPaddingY,
  DefaultCellHeight,
  getTextBlockHeight,
} from './layout';

/**
 * `autoRowHeight` returns the height a row needs to show `lineCount` lines of
 * text of `fontSize` px.
 *
 * Only explicit newlines are counted by the callers, matching what the
 * painter draws: it splits `cell.v` on `\n` and never soft-wraps.
 */
export function autoRowHeight(
  lineCount: number,
  fontSize: number = CellFontSize,
): number {
  return Math.max(
    DefaultCellHeight,
    Math.ceil(getTextBlockHeight(Math.max(1, lineCount), fontSize) + 2 * CellPaddingY),
  );
}

/**
 * `computeAutoRowHeights` returns the content height of every row in `grid`
 * that needs more than the default, keyed by 1-based row index.
 *
 * This is the "fit to data" rule rows follow when they carry no explicit
 * height: a row is as tall as its tallest cell, whichever writer put the
 * value there. Rows in `skipRows` are excluded — the caller passes the rows
 * whose height is somebody else's decision (a manually sized row, or the
 * anchor of a merge that spans several rows, where the text is laid out
 * against the block rather than the row).
 *
 * `fontSizeAt` gives a cell's font size in points when a style outside the
 * cells sets one (`Sheet.getFontSizeLookup`). Cells that hold nothing do not
 * count: a column styled large would otherwise size every row of the sheet.
 */
export function computeAutoRowHeights(
  grid: Grid,
  skipRows?: ReadonlySet<number>,
  fontSizeAt?: (
    row: number,
    col: number,
    cellStyle?: CellStyle,
  ) => number | undefined,
): Map<number, number> {
  const heights = new Map<number, number>();

  for (const [sref, cell] of grid) {
    if (!cell.v) {
      continue;
    }
    const multiline = cell.v.includes('\n');
    if (!multiline && !fontSizeAt && cell.s?.fs === undefined) {
      continue;
    }
    const { r, c } = parseRef(sref);
    if (skipRows?.has(r)) {
      continue;
    }
    const fs = fontSizeAt ? fontSizeAt(r, c, cell.s) : cell.s?.fs;
    const height = autoRowHeight(
      multiline ? cell.v.split('\n').length : 1,
      cellFontSizePx({ fs }),
    );
    if (height > (heights.get(r) ?? DefaultCellHeight)) {
      heights.set(r, height);
    }
  }
  return heights;
}

/**
 * `axisTranslator` maps a 1-based index in the axis order `from` to the index
 * the same axis ID has in `to`, or to `undefined` when that ID is gone.
 *
 * On a dense axis, IDs cover only the rows up to the last one ever written, so an index
 * past `from` has no ID to go by, and maps to itself — as does every index
 * when either order is empty. Such a row has no content: writing a cell gives
 * its row an ID.
 */
export function axisTranslator(
  from: AxisIndex,
  to: AxisIndex,
): (index: number) => number | undefined {
  if (from === to || from.empty || to.empty) {
    return (index) => index;
  }
  return (index) => {
    const id = from.idAt(index);
    if (id === undefined || to.idAt(index) === id) {
      return index;
    }
    return to.lastIndexOf(id);
  };
}
