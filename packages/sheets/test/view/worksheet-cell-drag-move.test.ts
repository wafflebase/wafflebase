import { describe, expect, it, vi } from 'vitest';
import { Worksheet } from '../../src/view/worksheet';
import {
  CellDragThreshold,
  carryPoint,
  carryRange,
  cellCornerInset,
  exceedsCellDragThreshold,
} from '../../src/view/cell-drag-move';
import { DimensionIndex } from '../../src/model/worksheet/dimensions';
import {
  DefaultCellHeight,
  NoFreeze,
  RowHeaderWidth,
  buildFreezeState,
} from '../../src/view/layout';
import type { Range, Ref } from '../../src/model/core/types';

const RowHeight = 20;
const ColWidth = 100;

function dims(hiddenRows: number[] = [], narrowCols: number[] = []) {
  const rowDim = new DimensionIndex(RowHeight);
  const colDim = new DimensionIndex(ColWidth);
  rowDim.setHidden(hiddenRows);
  for (const c of narrowCols) colDim.setSize(c, 5);
  return { rowDim, colDim };
}

function cellCentre(ref: Ref, rowDim: DimensionIndex, colDim: DimensionIndex) {
  return {
    x: colDim.getOffset(ref.c) + colDim.getSize(ref.c) / 2,
    y: rowDim.getOffset(ref.r) + rowDim.getSize(ref.r) / 2,
  };
}

describe('carryPoint', () => {
  const b2: Ref = { r: 2, c: 2 };

  it('stays in the cell until the carried point leaves it', () => {
    const { rowDim, colDim } = dims();
    const centre = cellCentre(b2, rowDim, colDim);
    expect(centre).toEqual({ x: 150, y: 30 });
    expect(carryPoint(b2, centre, { x: 0, y: 9 }, rowDim, colDim)).toEqual({
      r: 2,
      c: 2,
    });
    expect(carryPoint(b2, centre, { x: 0, y: 10 }, rowDim, colDim)).toEqual({
      r: 3,
      c: 2,
    });
  });

  it('skips rows a filter hid', () => {
    const { rowDim, colDim } = dims([3, 4, 5, 6, 7, 8, 9, 10]);
    const centre = cellCentre(b2, rowDim, colDim);
    expect(carryPoint(b2, centre, { x: 0, y: 20 }, rowDim, colDim)).toEqual({
      r: 11,
      c: 2,
    });
  });

  it('never leaves the sheet above row 1 or left of column 1', () => {
    const { rowDim, colDim } = dims();
    const centre = cellCentre(b2, rowDim, colDim);
    expect(
      carryPoint(b2, centre, { x: -900, y: -900 }, rowDim, colDim),
    ).toEqual({ r: 1, c: 1 });
  });

  it('carries the fill handle from inside the corner', () => {
    const { rowDim, colDim } = dims();
    const corner = cellCornerInset(b2, 8, rowDim, colDim);
    expect(corner).toEqual({ x: 192, y: 32 });
    // The handle's hit area reaches 8px past the corner: the target stays
    // put until the handle has been carried further than that.
    expect(carryPoint(b2, corner, { x: 0, y: 7 }, rowDim, colDim)).toEqual({
      r: 2,
      c: 2,
    });
    expect(carryPoint(b2, corner, { x: 0, y: 8 }, rowDim, colDim)).toEqual({
      r: 3,
      c: 2,
    });
  });

  it('keeps the inset inside a cell narrower than the handle reach', () => {
    const { rowDim, colDim } = dims();
    colDim.setSize(2, 5);
    // B spans x 100–105, so a flat 8px inset would land in column A and
    // read the handle's reach off A's edges instead of B's.
    const corner = cellCornerInset(b2, 8, rowDim, colDim);
    expect(corner).toEqual({ x: 100, y: 32 });
    expect(carryPoint(b2, corner, { x: 0, y: 0 }, rowDim, colDim)).toEqual({
      r: 2,
      c: 2,
    });
  });

  it('stays on a hidden anchor cell until the point has been carried', () => {
    const { rowDim, colDim } = dims([2]);
    // Row 2 is hidden: it has no interior, and the pixels at its offset
    // belong to row 3. Resolving the carried point outright would answer
    // row 3 at rest — a fill or a move onto the neighbour the user never
    // dragged to. The anchor moves by the indices the point crossed, so a
    // point that crossed none stays on row 2.
    expect(cellCentre(b2, rowDim, colDim)).toEqual({ x: 150, y: 20 });
    expect(cellCornerInset(b2, 8, rowDim, colDim).y).toBe(20);
    expect(
      carryPoint(b2, { x: 150, y: 20 }, { x: 0, y: 0 }, rowDim, colDim),
    ).toEqual({ r: 2, c: 2 });
    // One visible row of travel still advances by one index.
    expect(
      carryPoint(b2, { x: 150, y: 20 }, { x: 0, y: 20 }, rowDim, colDim),
    ).toEqual({ r: 3, c: 2 });
  });

  it('steps one row at a time backwards off a hidden anchor', () => {
    const { rowDim, colDim } = dims([5, 6, 7, 8, 9]);
    const anchor: Ref = { r: 5, c: 2 };
    const centre = cellCentre(anchor, rowDim, colDim);
    // The hidden run collapses onto one offset, which belongs to row 10
    // going down and to row 4 coming up. Reading the base on the far side
    // made the first pixel of upward travel jump the whole run — here, all
    // the way to row 1.
    expect(centre.y).toBe(80);
    expect(carryPoint(anchor, centre, { x: 0, y: -1 }, rowDim, colDim)).toEqual(
      { r: 5, c: 2 },
    );
    expect(
      carryPoint(anchor, centre, { x: 0, y: -20 }, rowDim, colDim),
    ).toEqual({ r: 5, c: 2 });
    expect(
      carryPoint(anchor, centre, { x: 0, y: -21 }, rowDim, colDim),
    ).toEqual({ r: 4, c: 2 });
    expect(
      carryPoint(anchor, centre, { x: 0, y: -41 }, rowDim, colDim),
    ).toEqual({ r: 3, c: 2 });
  });

  it('never carries onto a row a filter hid', () => {
    const { rowDim, colDim } = dims([3, 4, 5]);
    const anchor: Ref = { r: 5, c: 2 };
    const centre = cellCentre(anchor, rowDim, colDim);
    // Counting indices off a hidden anchor can land inside the run itself;
    // `moveRangeTo`/`autofill` take the ref as given, so a hidden
    // destination would drop the range out of sight.
    const up = carryPoint(anchor, centre, { x: 0, y: -21 }, rowDim, colDim);
    expect(up).toEqual({ r: 2, c: 2 });
    expect(rowDim.getSize(up.r)).toBeGreaterThan(0);

    const down = dims([5, 6, 7, 8, 9]);
    const from = cellCentre(anchor, down.rowDim, down.colDim);
    const target = carryPoint(
      anchor,
      from,
      { x: 0, y: 20 },
      down.rowDim,
      down.colDim,
    );
    expect(target).toEqual({ r: 10, c: 2 });
    expect(down.rowDim.getSize(target.r)).toBeGreaterThan(0);
  });
});

describe('carryRange', () => {
  // B2:B4 spans y 20–80; its bottom border is at y = 80.
  const range: Range = [{ r: 2, c: 2 }, { r: 4, c: 2 }];

  it('steps as soon as the grabbed edge crosses a gridline', () => {
    const { rowDim, colDim } = dims();
    const press = { x: 150, y: 81 };
    // Clamped to y = 78 in B4: 1px keeps it there, 2px reaches B5.
    expect(carryRange(range, press, 2, { x: 0, y: 1 }, rowDim, colDim)).toEqual(
      { r: 2, c: 2 },
    );
    expect(carryRange(range, press, 2, { x: 0, y: 2 }, rowDim, colDim)).toEqual(
      { r: 3, c: 2 },
    );
  });

  it('caps the inset at half a span thinner than twice the inset', () => {
    const { rowDim, colDim } = dims();
    rowDim.setSize(2, 2);
    const single: Range = [{ r: 2, c: 2 }, { r: 2, c: 2 }];
    // Row 2 spans y 20–22. A flat 2px inset from each side would cross over
    // and clamp the point into row 1; capped, it sits at y = 21 in row 2.
    expect(
      carryRange(single, { x: 150, y: 23 }, 2, { x: 0, y: 0 }, rowDim, colDim),
    ).toEqual({ r: 2, c: 2 });
    expect(
      carryRange(single, { x: 150, y: 23 }, 2, { x: 0, y: 1 }, rowDim, colDim),
    ).toEqual({ r: 3, c: 2 });
  });

  it('never drops the top-left onto a row a filter hid', () => {
    // Rows 3–5 hidden: grabbing B7 of B6:B7 and dragging it up one row onto
    // B6 counts the top-left back to row 5, which is hidden; it snaps to the
    // drawn row in the direction of travel, row 2.
    const { rowDim, colDim } = dims([3, 4, 5]);
    const span: Range = [{ r: 6, c: 2 }, { r: 7, c: 2 }];
    // Row 6 is y 40–60, row 7 y 60–80.
    const target = carryRange(
      span,
      { x: 150, y: 70 },
      2,
      { x: 0, y: -20 },
      rowDim,
      colDim,
    );
    expect(target).toEqual({ r: 2, c: 2 });
    expect(rowDim.getSize(target.r)).toBeGreaterThan(0);
  });

  it('carries a span a filter hid entirely from its offset', () => {
    const { rowDim, colDim } = dims([3, 4]);
    const hidden: Range = [{ r: 3, c: 2 }, { r: 4, c: 2 }];
    // No interior to clamp into: at rest it stays put, and one visible row
    // of travel steps it onto the next drawn row.
    expect(
      carryRange(hidden, { x: 150, y: 40 }, 2, { x: 0, y: 0 }, rowDim, colDim),
    ).toEqual({ r: 3, c: 2 });
    expect(
      carryRange(hidden, { x: 150, y: 40 }, 2, { x: 0, y: 20 }, rowDim, colDim),
    ).toEqual({ r: 5, c: 2 });
  });
});

describe('exceedsCellDragThreshold', () => {
  it('needs the pointer to travel the threshold distance', () => {
    expect(exceedsCellDragThreshold(10, 10, 10, 10)).toBe(false);
    expect(
      exceedsCellDragThreshold(10, 10, 10 + CellDragThreshold - 1, 10),
    ).toBe(false);
    expect(
      exceedsCellDragThreshold(10, 10, 10, 10 + CellDragThreshold),
    ).toBe(true);
  });
});

const { startCellDragMove, startAutofillDrag, handleMouseDown } =
  Worksheet.prototype as unknown as {
    startCellDragMove(e: MouseEvent): void;
    startAutofillDrag(e: MouseEvent): void;
    handleMouseDown(e: MouseEvent): Promise<void>;
  };
const {
  isOnSelectionEdge,
  isOverSelectionEdge,
  beginSheetTravel,
  toSheetPointFromMouse,
  inFrozenPanes,
  dragAutoScrollVelocity,
  clampClientPointToViewport,
} = Worksheet.prototype as unknown as {
  isOnSelectionEdge(clientX: number, clientY: number): boolean;
  isOverSelectionEdge(x: number, y: number): boolean;
  beginSheetTravel(x: number, y: number): unknown;
  toSheetPointFromMouse(x: number, y: number): unknown;
  inFrozenPanes(x: number, y: number): { cols: boolean; rows: boolean };
  dragAutoScrollVelocity(x: number, y: number): { x: number; y: number };
  clampClientPointToViewport(x: number, y: number): { x: number; y: number };
};

type Session = {
  onMove: (e: MouseEvent) => void;
  onComplete?: () => void;
  onCleanup?: () => void;
};

type DragOptions = {
  hiddenRows?: number[];
  narrowCols?: number[];
  scroll?: { left: number; top: number };
  zoom?: number;
  frozenRows?: number;
  frozenCols?: number;
};

function createContext(
  selection: Range,
  start: (e: MouseEvent) => void = startCellDragMove,
  options: DragOptions = {},
) {
  const { rowDim, colDim } = dims(options.hiddenRows, options.narrowCols);
  const freezeState =
    options.frozenRows || options.frozenCols
      ? buildFreezeState(
          options.frozenRows ?? 0,
          options.frozenCols ?? 0,
          rowDim,
          colDim,
        )
      : NoFreeze;
  let session: Session | undefined;
  const sheet = {
    getRangeOrActiveCell: vi.fn(() => selection),
    moveRangeTo: vi.fn(async () => {}),
    selectStart: vi.fn(),
    selectEnd: vi.fn(),
    addSelection: vi.fn(),
    autofill: vi.fn(async () => true),
    getAutofillPreviewRange: vi.fn((target: Ref): Range => [
      selection[0],
      target,
    ]),
  };
  const ctx = {
    sheet,
    gridContainer: {
      getScrollContainer: () => ({ style: { cursor: '' } }),
      scrollBy: vi.fn(),
    },
    viewport: { left: 0, top: 0, width: 1000, height: 1000 },
    cellDragMovePreview: undefined as Range | undefined,
    autofillPreview: undefined as Range | undefined,
    rowDim,
    colDim,
    freezeState,
    scroll: options.scroll ?? { left: 0, top: 0 },
    zoom: options.zoom ?? 1,
    clampClientPointToViewport: (x: number, y: number) => ({ x, y }),
    beginSheetTravel,
    toSheetPointFromMouse,
    inFrozenPanes,
    dragAutoScrollVelocity,
    getAutoScrollVelocity: () => 0,
    beginNativeSelectionBlock: vi.fn(),
    endNativeSelectionBlock: vi.fn(),
    renderOverlay: vi.fn(),
    render: vi.fn(),
    startMouseDragSession: (config: Session) => {
      session = config;
      return () => {};
    },
  };
  // Coordinates are sheet pixels at zoom 1 with nothing scrolled; the
  // headers are added here, so a test reads in the cell offsets it names.
  const toClient = (x: number, y: number) => ({
    clientX: x + RowHeaderWidth,
    clientY: y + DefaultCellHeight,
  });
  const press = (x: number, y: number, init: Partial<MouseEvent> = {}) => {
    start.call(ctx, { ...toClient(x, y), ...init } as MouseEvent);
  };
  const move = (x: number, y: number) =>
    session!.onMove(toClient(x, y) as MouseEvent);
  const release = () => {
    session!.onComplete?.();
    session!.onCleanup?.();
  };
  return { ctx, sheet, press, move, release };
}

describe('Worksheet cell drag-move gesture', () => {
  // B2 spans x 100–200, y 20–40; its bottom border is at y = 40, and the
  // outer half of the hit band (y 40–42) belongs to B3.
  const b2: Range = [{ r: 2, c: 2 }, { r: 2, c: 2 }];

  it('changes nothing for a press and release on the border', () => {
    // The press is in B3, but the click was aimed at B2's border: neither a
    // move nor a reselection, whatever the modifiers.
    for (const init of [{}, { shiftKey: true }, { ctrlKey: true }]) {
      const { ctx, sheet, press, release } = createContext(b2);
      press(150, 41, init);
      release();

      expect(sheet.moveRangeTo).not.toHaveBeenCalled();
      expect(sheet.selectStart).not.toHaveBeenCalled();
      expect(sheet.selectEnd).not.toHaveBeenCalled();
      expect(sheet.addSelection).not.toHaveBeenCalled();
      expect(ctx.cellDragMovePreview).toBeUndefined();
    }
  });

  it('ignores a jitter below the drag threshold', () => {
    const { ctx, sheet, press, move, release } = createContext(b2);
    press(150, 41);
    move(152, 42);
    expect(ctx.cellDragMovePreview).toBeUndefined();
    release();

    expect(sheet.moveRangeTo).not.toHaveBeenCalled();
  });

  it('does not move a range dragged along the grabbed border', () => {
    // The press is over B3, but it grabbed B2's border: travel along the
    // border crosses no gridline, so the range stays where it is.
    const { ctx, sheet, press, move, release } = createContext(b2);
    press(150, 41);
    move(190, 41);
    expect(ctx.cellDragMovePreview).toEqual(b2);
    release();

    expect(sheet.moveRangeTo).not.toHaveBeenCalled();
    expect(sheet.selectStart).not.toHaveBeenCalled();
  });

  it('does not move a range whose top-left row a filter hid', () => {
    // B2:B5 with row 2 hidden: its top-left cell has no interior, and the
    // pixels at its offset belong to row 3. Resolving the carried centre
    // outright answered row 3 at rest, which slipped past the drop-in-place
    // guard and moved the range onto the row below.
    const range: Range = [{ r: 2, c: 2 }, { r: 5, c: 2 }];
    const { ctx, sheet, press, move, release } = createContext(
      range,
      startCellDragMove,
      { hiddenRows: [2] },
    );
    press(150, 81);
    move(158, 81);
    expect(ctx.cellDragMovePreview).toEqual(range);
    release();

    expect(sheet.moveRangeTo).not.toHaveBeenCalled();
  });

  it('keeps the grab offset rather than jumping to the pointer', () => {
    const range: Range = [{ r: 1, c: 1 }, { r: 5, c: 1 }];
    const { ctx, sheet, press, move, release } = createContext(range);
    // A1:A5's bottom border is at y = 100; pressing at 101 lands in A6.
    // Moving one row down carries it to A2:A6 — the pointer's own cell, A7,
    // would have put its top-left five rows away.
    press(50, 101);
    move(50, 121);
    expect(ctx.cellDragMovePreview).toEqual([
      { r: 2, c: 1 },
      { r: 6, c: 1 },
    ]);
    release();

    expect(sheet.moveRangeTo).toHaveBeenCalledWith(range, { r: 2, c: 1 });
  });

  it('drops on the visible row below when a filter hid the ones between', () => {
    // Rows 3–10 are hidden, so the press under B2's bottom border is in row
    // 11. Index arithmetic from there sent a one-row drag to hidden row 3.
    const { ctx, sheet, press, move, release } = createContext(
      b2,
      startCellDragMove,
      { hiddenRows: [3, 4, 5, 6, 7, 8, 9, 10] },
    );
    press(150, 41);
    move(150, 61);
    expect(ctx.cellDragMovePreview).toEqual([
      { r: 11, c: 2 },
      { r: 11, c: 2 },
    ]);
    release();

    expect(sheet.moveRangeTo).toHaveBeenCalledWith(b2, { r: 11, c: 2 });
  });

  it('does not throw the range across the freeze gap', () => {
    // With one frozen row, B49 first visible below it, the outer half of
    // B49's top border is the freeze gap, which maps to row 2. Index
    // arithmetic from there turned a 5px drag back onto B49 into a move to
    // B96; the travel is what counts, and 5px stays inside B49.
    const b49: Range = [{ r: 49, c: 2 }, { r: 49, c: 2 }];
    const { ctx, sheet, press, move, release } = createContext(
      b49,
      startCellDragMove,
      { scroll: { left: 0, top: 940 } },
    );
    press(150, 21);
    move(150, 26);
    expect(ctx.cellDragMovePreview).toEqual(b49);
    release();

    expect(sheet.moveRangeTo).not.toHaveBeenCalled();
  });

  it('moves a range whose top-left cell is scrolled out of view', () => {
    // A1:A100 scrolled to row 51: the bottom border is visible, A1 is not.
    // A viewport-space carry put A1's centre above the frozen pane, where it
    // resolved to row 1 whatever the drag.
    const tall: Range = [{ r: 1, c: 1 }, { r: 100, c: 1 }];
    const { sheet, press, move, release } = createContext(
      tall,
      startCellDragMove,
      { scroll: { left: 0, top: 1000 } },
    );
    press(50, 1001);
    move(50, 1021);
    release();

    expect(sheet.moveRangeTo).toHaveBeenCalledWith(tall, { r: 2, c: 1 });
  });

  it('carries the range along when the grid auto-scrolls', () => {
    const { ctx, sheet, press, move, release } = createContext(b2);
    press(150, 41);
    move(150, 46);
    expect(ctx.cellDragMovePreview?.[0]).toEqual({ r: 3, c: 2 });
    // The drag scrolled the grid three rows while the pointer held still.
    ctx.scroll = { left: 0, top: 60 };
    move(150, 46);
    release();

    expect(sheet.moveRangeTo).toHaveBeenCalledWith(b2, { r: 6, c: 2 });
  });

  it('measures travel in sheet pixels when zoomed', () => {
    // At zoom 2 a 40 CSS px drag is one 20px row.
    const { sheet, press, move, release } = createContext(
      b2,
      startCellDragMove,
      { zoom: 2 },
    );
    press(300, 82);
    move(300, 122);
    release();

    expect(sheet.moveRangeTo).toHaveBeenCalledWith(b2, { r: 3, c: 2 });
  });

  it('does not carry a frozen-pane range when the scrollable pane scrolls', () => {
    // Four frozen rows, the scrollable pane scrolled to row 55. B2 lives in
    // the frozen quadrant, where the scroll moves nothing: a pointer held
    // still there has travelled nothing however far the grid scrolled.
    const { ctx, sheet, press, move, release } = createContext(
      b2,
      startCellDragMove,
      { frozenRows: 4, scroll: { left: 0, top: 1000 } },
    );
    press(150, 40);
    move(158, 40);
    expect(ctx.cellDragMovePreview).toEqual(b2);
    ctx.scroll = { left: 0, top: 1060 };
    move(158, 40);
    release();

    expect(sheet.moveRangeTo).not.toHaveBeenCalled();
  });

  it('drops where the pointer is after crossing the freeze gap', () => {
    // Pressed on B2's bottom border inside the frozen quadrant, released
    // just past the gap, where the scrollable pane starts at row 55. A flat
    // pixel travel ignored that discontinuity and dropped the range back on
    // row 2, nowhere near the pointer.
    const { sheet, press, move, release } = createContext(
      b2,
      startCellDragMove,
      { frozenRows: 4, scroll: { left: 0, top: 1000 } },
    );
    press(150, 40);
    move(150, 87);
    release();

    expect(sheet.moveRangeTo).toHaveBeenCalledWith(b2, { r: 55, c: 2 });
  });

  it('never lands above row 1 or left of column 1', () => {
    const { sheet, press, move, release } = createContext(b2);
    press(150, 19);
    move(-300, -300);
    release();

    expect(sheet.moveRangeTo).toHaveBeenCalledWith(b2, { r: 1, c: 1 });
  });
  it('moves a tall cell as soon as its border crosses the short row below', () => {
    // B2 is 200px tall (y 20–220) and B3 is 20px. Carrying B2's centre
    // needed 100px of travel — five rows on screen — before the range moved
    // at all. The point under the press is what travels: dragging the bottom
    // border into B3 moves the range one row, and into B4 two.
    const { ctx, sheet, press, move, release } = createContext(b2);
    ctx.rowDim.setSize(2, 200);
    press(150, 221);
    move(150, 231);
    expect(ctx.cellDragMovePreview).toEqual([
      { r: 3, c: 2 },
      { r: 3, c: 2 },
    ]);
    move(150, 251);
    expect(ctx.cellDragMovePreview).toEqual([
      { r: 4, c: 2 },
      { r: 4, c: 2 },
    ]);
    release();

    expect(sheet.moveRangeTo).toHaveBeenCalledWith(b2, { r: 4, c: 2 });
  });

  it('moves a wide cell as soon as its border crosses the narrow column', () => {
    // B is 600px wide (x 100–700), C is the default 100px.
    const { ctx, sheet, press, move, release } = createContext(b2);
    ctx.colDim.setSize(2, 600);
    press(701, 30);
    move(711, 30);
    release();

    expect(sheet.moveRangeTo).toHaveBeenCalledWith(b2, { r: 2, c: 3 });
  });

  it('carries the cell under the press, not the top-left one', () => {
    // A1:A3 with A1 300px tall: A3 spans y 340–360. Pressing A3's left
    // border and dragging one 20px row down moves the range one row; A1's
    // centre would have needed 150px.
    const range: Range = [{ r: 1, c: 1 }, { r: 3, c: 1 }];
    const { ctx, sheet, press, move, release } = createContext(range);
    ctx.rowDim.setSize(1, 300);
    press(1, 350);
    move(1, 370);
    release();

    expect(sheet.moveRangeTo).toHaveBeenCalledWith(range, { r: 2, c: 1 });
  });
});

describe('dragAutoScrollVelocity', () => {
  // The drag loops carry their target by per-pane travel, so an axis whose
  // pointer sits in a frozen band gains nothing from scrolling: the target
  // would stand still while the grid flew past under it.
  function velocityContext(frozen: { rows?: number; cols?: number } = {}) {
    const { rowDim, colDim } = dims();
    return {
      viewport: { left: 0, top: 0, width: 1000, height: 1000 },
      zoom: 1,
      freezeState:
        frozen.rows || frozen.cols
          ? buildFreezeState(
              frozen.rows ?? 0,
              frozen.cols ?? 0,
              rowDim,
              colDim,
            )
          : NoFreeze,
      clampClientPointToViewport,
      inFrozenPanes,
      // Direction only: -1 before the edge, +1 past it.
      getAutoScrollVelocity: (pos: number, min: number, max: number) =>
        pos < min ? -1 : pos > max ? 1 : 0,
    };
  }

  it('scrolls both ways with no freeze', () => {
    const ctx = velocityContext();
    expect(dragAutoScrollVelocity.call(ctx, -50, -50)).toEqual({
      x: -1,
      y: -1,
    });
    expect(dragAutoScrollVelocity.call(ctx, 1200, 1200)).toEqual({
      x: 1,
      y: 1,
    });
  });

  it('holds an axis whose pointer is clamped into a frozen band', () => {
    const ctx = velocityContext({ rows: 4, cols: 2 });
    // Clamped to the viewport's top-left, which is the frozen quadrant.
    expect(dragAutoScrollVelocity.call(ctx, -50, -50)).toEqual({ x: 0, y: 0 });
    // The far edges are in the scrollable quadrant and still scroll.
    expect(dragAutoScrollVelocity.call(ctx, 1200, 1200)).toEqual({
      x: 1,
      y: 1,
    });
  });

  it('holds only the axis that is frozen', () => {
    const ctx = velocityContext({ rows: 4 });
    // Above the viewport is the frozen row band; to its left is not.
    expect(dragAutoScrollVelocity.call(ctx, -50, -50)).toEqual({
      x: -1,
      y: 0,
    });
  });
});

describe('Worksheet autofill gesture', () => {
  // B2's fill handle straddles its bottom-right corner (200, 40), so the
  // lower half of the handle lies in B3.
  const b2: Range = [{ r: 2, c: 2 }, { r: 2, c: 2 }];

  it('fills nothing when the handle is clicked without dragging', () => {
    const { ctx, sheet, press, release } = createContext(b2, startAutofillDrag);
    press(199, 43);
    release();

    expect(sheet.autofill).not.toHaveBeenCalled();
    expect(ctx.autofillPreview).toBeUndefined();
  });

  it('ignores a jitter below the drag threshold', () => {
    const { sheet, press, move, release } = createContext(
      b2,
      startAutofillDrag,
    );
    press(199, 43);
    move(200, 45);
    release();

    expect(sheet.autofill).not.toHaveBeenCalled();
  });

  it('does not fill the neighbouring cell on a twitch past the threshold', () => {
    // The press is already in B3; the old raw-pointer target filled it on
    // any 4px motion. The handle has to be carried past its own hit reach.
    const { ctx, sheet, press, move, release } = createContext(
      b2,
      startAutofillDrag,
    );
    press(199, 43);
    move(199, 47);
    expect(ctx.autofillPreview).toEqual([b2[0], { r: 2, c: 2 }]);
    release();

    expect(sheet.autofill).toHaveBeenCalledWith({ r: 2, c: 2 });
  });

  it('does not fill backwards out of a narrow boundary column', () => {
    // B is 5px wide, narrower than the handle's own 8px reach: the carried
    // corner used to sit in column A, so the first drag filled leftwards.
    const { sheet, press, move, release } = createContext(
      b2,
      startAutofillDrag,
      { narrowCols: [2] },
    );
    press(155, 63);
    move(155, 83);
    release();

    expect(sheet.autofill).toHaveBeenCalledWith({ r: 3, c: 2 });
  });

  it('does not fill onto the row below a hidden boundary row', () => {
    // B1:B2 with row 2 hidden: the handle is drawn at row 2's offset, which
    // belongs to row 3. The carried corner resolved there outright and
    // filled a row the handle had not been dragged to.
    const range: Range = [{ r: 1, c: 2 }, { r: 2, c: 2 }];
    const { sheet, press, move, release } = createContext(
      range,
      startAutofillDrag,
      { hiddenRows: [2] },
    );
    press(192, 20);
    move(197, 20);
    release();

    expect(sheet.autofill).toHaveBeenCalledWith({ r: 2, c: 2 });
  });

  it('fills to where the handle has been carried', () => {
    const { sheet, press, move, release } = createContext(
      b2,
      startAutofillDrag,
    );
    // Pressed on the corner (200, 40), released in B5 (y 80–100).
    press(200, 40);
    move(200, 90);
    release();

    expect(sheet.autofill).toHaveBeenCalledWith({ r: 5, c: 2 });
  });
});

/**
 * A press on B2's bottom border at (150, 41), which lies in B3. Everything
 * `handleMouseDown` consults before the border branch reports "nothing here",
 * and the plain-click path after it has what it needs to run to the end.
 */
function mouseDownContext(hit: { edge?: boolean; handle?: boolean }) {
  const sheet = {
    getRangeOrActiveCell: vi.fn((): Range => [
      { r: 2, c: 2 },
      { r: 2, c: 2 },
    ]),
    getDataValidationAt: vi.fn(() => undefined),
    selectStart: vi.fn(),
  };
  return {
    sheet,
    readOnly: false,
    openLinksOnClick: false,
    zoom: 1,
    detectFreezeHandle: () => null,
    detectHiddenIndicator: () => null,
    detectResizeEdge: () => null,
    detectFilterButton: () => null,
    isInsideGrid: () => true,
    headerZoneAt: () => null,
    isInFormulaRangeMode: () => false,
    toRefFromMouse: (x: number, y: number): Ref => ({
      r: Math.floor(y / RowHeight) + 1,
      c: Math.floor(x / ColWidth) + 1,
    }),
    detectCellEdge: () => hit.edge ?? false,
    detectAutofillHandle: () => hit.handle ?? false,
    isOverSelectionEdge,
    finishEditing: vi.fn(async () => true),
    startCellDragMove: vi.fn(),
    startAutofillDrag: vi.fn(),
    render: vi.fn(),
    beginNativeSelectionBlock: vi.fn(),
    startMouseDragSession: vi.fn(),
  };
}

function mouseDownEvent(button: number): MouseEvent {
  return {
    button,
    detail: 1,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    offsetX: 150,
    offsetY: 41,
    clientX: 150,
    clientY: 41,
    preventDefault: vi.fn(),
  } as unknown as MouseEvent;
}

describe('handleMouseDown on the selection border and fill handle', () => {
  it('starts a drag-move only for the primary button', async () => {
    const left = mouseDownContext({ edge: true });
    await handleMouseDown.call(left, mouseDownEvent(0));
    expect(left.startCellDragMove).toHaveBeenCalledTimes(1);

    // The middle button runs the plain-click path instead.
    const middle = mouseDownContext({ edge: true });
    await handleMouseDown.call(middle, mouseDownEvent(1));
    expect(middle.startCellDragMove).not.toHaveBeenCalled();
    expect(middle.sheet.selectStart).toHaveBeenCalledWith({ r: 3, c: 2 });
  });

  it('starts a drag-fill only for the primary button', async () => {
    const left = mouseDownContext({ handle: true });
    await handleMouseDown.call(left, mouseDownEvent(0));
    expect(left.startAutofillDrag).toHaveBeenCalledTimes(1);

    const middle = mouseDownContext({ handle: true });
    await handleMouseDown.call(middle, mouseDownEvent(1));
    expect(middle.startAutofillDrag).not.toHaveBeenCalled();
    expect(middle.sheet.selectStart).toHaveBeenCalledWith({ r: 3, c: 2 });
  });

  it('keeps the selection for a right-click on the border', async () => {
    // B3 is outside the selection, but the press was aimed at its border.
    const ctx = mouseDownContext({ edge: true });
    await handleMouseDown.call(ctx, mouseDownEvent(2));
    expect(ctx.startCellDragMove).not.toHaveBeenCalled();
    expect(ctx.sheet.selectStart).not.toHaveBeenCalled();
  });

  it('keeps the selection for a right-click on the fill handle', async () => {
    const ctx = mouseDownContext({ handle: true });
    await handleMouseDown.call(ctx, mouseDownEvent(2));
    expect(ctx.startAutofillDrag).not.toHaveBeenCalled();
    expect(ctx.sheet.selectStart).not.toHaveBeenCalled();
  });

  it('still moves the selection for a right-click away from it', async () => {
    const ctx = mouseDownContext({});
    await handleMouseDown.call(ctx, mouseDownEvent(2));
    expect(ctx.sheet.selectStart).toHaveBeenCalledWith({ r: 3, c: 2 });
  });
});

describe('isOnSelectionEdge', () => {
  // The context menu asks this with client coordinates, so the frontend can
  // keep the selection when a right-click lands on the border.
  it('hit-tests the border and fill handle in viewport coordinates', () => {
    const detectCellEdge = vi.fn((x: number) => x === 140);
    const detectAutofillHandle = vi.fn((x: number) => x === 190);
    const ctx = {
      viewport: { left: 10, top: 5 },
      detectCellEdge,
      detectAutofillHandle,
      isOverSelectionEdge,
    };

    expect(isOnSelectionEdge.call(ctx, 150, 46)).toBe(true);
    expect(detectCellEdge).toHaveBeenCalledWith(140, 41);
    expect(isOnSelectionEdge.call(ctx, 200, 46)).toBe(true);
    expect(isOnSelectionEdge.call(ctx, 300, 46)).toBe(false);
  });
});
