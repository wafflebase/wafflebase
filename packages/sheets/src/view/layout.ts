import { Ref } from '../model/core/types';
import { DimensionIndex } from '../model/worksheet/dimensions';

// Cell dimensions
export const DefaultCellWidth = 100;
export const DefaultCellHeight = 23;

// Header dimensions
export const RowHeaderWidth = 50;

// Cell font and padding
export const CellFontSize = 13;
export const CellLineHeight = 1.5;
/**
 * The gap between two lines. It is the same at every size, so that half of it,
 * which is where the in-cell editor starts its text, stays level with the
 * painted text (`CellPaddingY`).
 */
const CellLineGap = CellFontSize * (CellLineHeight - 1);
export const CellPaddingX = 4;
export const CellPaddingY = 5;

// Other constants
export const CellBorderWidth = 0.5;
export const CustomCellBorderWidth = 1.5;
export const HeaderTextAlign = 'center';
export const ScrollIntervalMS = 10;
export const ScrollSpeedMS = 10;

// Freeze handle constants
export const FreezeHandleThickness = 4; // thickness of the rectangular bar handle
export const FreezeHandleHitArea = 10; // hover detection padding beyond the bar

/**
 * Position represents the position of a rectangle.
 */
export type Position = { left: number; top: number };

/**
 * Size represents the size of a rectangle.
 */
export type Size = { width: number; height: number };

/**
 * BoundingRect represents the bounding rectangle of a cell or UI element.
 * It combines position and size properties.
 */
export type BoundingRect = Position & Size;

/** The distance from one line of text of `fontSize` px to the next. */
export function getTextLineHeight(fontSize: number): number {
  return fontSize + CellLineGap;
}

/**
 * Calculates the height of a multi-line text block.
 * @param lineCount The number of lines in the text block
 * @param fontSize The text size in px
 * @returns The total height of the text block
 */
export function getTextBlockHeight(
  lineCount: number,
  fontSize: number = CellFontSize,
): number {
  return (lineCount - 1) * getTextLineHeight(fontSize) + fontSize;
}

/**
 * Resolves a rendered line's left edge from the alignment-dependent text
 * origin the painter draws with.
 *
 * `ctx.textAlign` positions glyphs around `textX`, but anything drawn *along*
 * a line — an underline, a strikethrough, a hyperlink span — needs the left
 * edge instead. Every such caller was deriving it inline, so the same three
 * cases were spelled out once per decoration.
 *
 * @param align The horizontal alignment the line is painted with
 * @param textX The alignment-dependent text origin passed to `fillText`
 * @param lineWidth The measured width of the line
 */
export function toLineStartX(
  align: 'left' | 'center' | 'right',
  textX: number,
  lineWidth: number,
): number {
  if (align === 'center') return textX - lineWidth / 2;
  if (align === 'right') return textX - lineWidth;
  return textX;
}

/**
 * Calculates the bounding rectangle for a cell reference with scroll position
 * @param id The cell reference
 * @param scroll The scroll position
 * @param rowDim Optional row dimension index for variable heights
 * @param colDim Optional column dimension index for variable widths
 * @returns The bounding rectangle
 */
export function toBoundingRect(
  id: Ref,
  scroll = { left: 0, top: 0 },
  rowDim?: DimensionIndex,
  colDim?: DimensionIndex,
): BoundingRect {
  const colOffset = colDim
    ? colDim.getOffset(id.c)
    : (id.c - 1) * DefaultCellWidth;
  const rowOffset = rowDim
    ? rowDim.getOffset(id.r)
    : (id.r - 1) * DefaultCellHeight;
  const width = colDim ? colDim.getSize(id.c) : DefaultCellWidth;
  const height = rowDim ? rowDim.getSize(id.r) : DefaultCellHeight;

  return {
    left: colOffset + RowHeaderWidth - scroll.left,
    top: rowOffset + DefaultCellHeight - scroll.top,
    width,
    height,
  };
}

/**
 * Expands a bounding rectangle to include another bounding rectangle
 * @param start The starting bounding rectangle
 * @param end The ending bounding rectangle
 * @returns The expanded bounding rectangle
 */
export function expandBoundingRect(
  start: BoundingRect,
  end: BoundingRect,
): BoundingRect {
  const left = Math.min(start.left, end.left);
  const top = Math.min(start.top, end.top);
  const right = Math.max(start.left + start.width, end.left + end.width);
  const bottom = Math.max(start.top + start.height, end.top + end.height);

  return {
    left,
    top,
    width: right - left,
    height: bottom - top,
  };
}

/**
 * FreezeState represents the freeze pane configuration.
 */
export type FreezeState = {
  frozenRows: number;
  frozenCols: number;
  frozenWidth: number;
  frozenHeight: number;
  gapX: number;
  gapY: number;
};

/**
 * NoFreeze is the default freeze state with no frozen rows or columns.
 */
export const NoFreeze: FreezeState = {
  frozenRows: 0,
  frozenCols: 0,
  frozenWidth: 0,
  frozenHeight: 0,
  gapX: 0,
  gapY: 0,
};

/**
 * `buildFreezeState` creates a FreezeState from freeze pane configuration.
 */
export function buildFreezeState(
  frozenRows: number,
  frozenCols: number,
  rowDim: DimensionIndex,
  colDim: DimensionIndex,
): FreezeState {
  if (frozenRows === 0 && frozenCols === 0) {
    return NoFreeze;
  }
  return {
    frozenRows,
    frozenCols,
    frozenWidth: frozenCols > 0 ? colDim.getOffset(frozenCols + 1) : 0,
    frozenHeight: frozenRows > 0 ? rowDim.getOffset(frozenRows + 1) : 0,
    gapX: frozenCols > 0 ? FreezeHandleThickness : 0,
    gapY: frozenRows > 0 ? FreezeHandleThickness : 0,
  };
}

/**
 * `toRef` returns the Ref for the given x and y coordinates.
 * @param x The x coordinate (includes scroll offset)
 * @param y The y coordinate (includes scroll offset)
 * @param rowDim Optional row dimension index for variable heights
 * @param colDim Optional column dimension index for variable widths
 */
export function toRef(
  x: number,
  y: number,
  rowDim?: DimensionIndex,
  colDim?: DimensionIndex,
): Ref {
  const row = rowDim
    ? rowDim.findIndex(y - DefaultCellHeight)
    : Math.floor(y / DefaultCellHeight);
  const col = colDim
    ? colDim.findIndex(x - RowHeaderWidth)
    : Math.floor((x + RowHeaderWidth) / DefaultCellWidth);
  return { r: row, c: col };
}

/**
 * `toRefWithFreeze` converts mouse coordinates to a cell Ref, accounting for freeze panes.
 * Points in frozen regions use scroll=0 for that axis; unfrozen regions use scroll offset.
 */
export function toRefWithFreeze(
  x: number,
  y: number,
  scroll: Position,
  rowDim: DimensionIndex,
  colDim: DimensionIndex,
  freeze: FreezeState,
): Ref {
  const inFrozenCols =
    freeze.frozenCols > 0 &&
    x < RowHeaderWidth + freeze.frozenWidth + freeze.gapX;
  const inFrozenRows =
    freeze.frozenRows > 0 &&
    y < DefaultCellHeight + freeze.frozenHeight + freeze.gapY;

  const absX = inFrozenCols
    ? x - RowHeaderWidth
    : x -
      RowHeaderWidth -
      freeze.frozenWidth -
      freeze.gapX +
      colDim.getOffset(freeze.frozenCols + 1) +
      scroll.left;
  const absY = inFrozenRows
    ? y - DefaultCellHeight
    : y -
      DefaultCellHeight -
      freeze.frozenHeight -
      freeze.gapY +
      rowDim.getOffset(freeze.frozenRows + 1) +
      scroll.top;

  const col = colDim.findIndex(absX);
  const row = rowDim.findIndex(absY);
  return { r: Math.max(1, row), c: Math.max(1, col) };
}

/**
 * `toBoundingRectWithFreeze` computes the bounding rectangle for a cell,
 * accounting for freeze panes. Returns the screen position of the cell.
 */
export function toBoundingRectWithFreeze(
  ref: Ref,
  scroll: Position,
  rowDim: DimensionIndex,
  colDim: DimensionIndex,
  freeze: FreezeState,
): BoundingRect {
  const colOffset = colDim.getOffset(ref.c);
  const rowOffset = rowDim.getOffset(ref.r);
  const width = colDim.getSize(ref.c);
  const height = rowDim.getSize(ref.r);

  const inFrozenCols = freeze.frozenCols > 0 && ref.c <= freeze.frozenCols;
  const inFrozenRows = freeze.frozenRows > 0 && ref.r <= freeze.frozenRows;

  const left = inFrozenCols
    ? colOffset + RowHeaderWidth
    : colOffset +
      RowHeaderWidth -
      scroll.left -
      colDim.getOffset(freeze.frozenCols + 1) +
      freeze.frozenWidth +
      freeze.gapX;
  const top = inFrozenRows
    ? rowOffset + DefaultCellHeight
    : rowOffset +
      DefaultCellHeight -
      scroll.top -
      rowDim.getOffset(freeze.frozenRows + 1) +
      freeze.frozenHeight +
      freeze.gapY;

  return { left, top, width, height };
}
