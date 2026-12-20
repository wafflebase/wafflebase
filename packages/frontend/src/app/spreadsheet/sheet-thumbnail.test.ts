// @vitest-environment dom-free
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createWorksheet,
  parseRef,
  writeWorksheetCell,
  type Worksheet,
} from "@wafflebase/sheets";
import {
  prepareSheetThumbnail,
  sheetThumbnailFrame,
  waitForRender,
} from "./sheet-thumbnail";

/** A worksheet holding `cells` (sref → value), built the way the engine builds one. */
function worksheet(
  cells: Record<string, { v: string }>,
  extra: Partial<Worksheet> = {},
): Worksheet {
  const ws = createWorksheet({ frozenRows: 1, ...extra });
  for (const [sref, cell] of Object.entries(cells)) {
    writeWorksheetCell(ws, parseRef(sref), cell);
  }
  return ws;
}

describe("prepareSheetThumbnail", () => {
  it("finds the last row and column that hold a value", () => {
    const out = prepareSheetThumbnail(worksheet({ A1: { v: "x" }, C4: { v: "y" }, B2: { v: "z" } }));
    expect(out).toMatchObject({ lastRow: 4, lastCol: 3 });
  });

  it("extends the range to cover a merge that ends past the last value", () => {
    const out = prepareSheetThumbnail(
      worksheet({ A1: { v: "x" } }, { merges: { B2: { rs: 3, cs: 4 } } } as Partial<Worksheet>),
    );
    // B2 spanning 3 rows and 4 columns ends at E4.
    expect(out).toMatchObject({ lastRow: 4, lastCol: 5 });
  });

  it("returns null for an empty sheet", () => {
    expect(prepareSheetThumbnail(worksheet({}))).toBeNull();
    expect(prepareSheetThumbnail(undefined)).toBeNull();
  });

  it("drops the freeze pane from the copy it paints", () => {
    const out = prepareSheetThumbnail(worksheet({ A1: { v: "x" } }, { frozenRows: 1, frozenCols: 2 }));
    expect(out?.worksheet.frozenRows).toBe(0);
    expect(out?.worksheet.frozenCols).toBe(0);
  });

  it("unwraps a proxy through toJSON and never hands out the live object", () => {
    const live = worksheet({ A1: { v: "x" }, B2: { v: "y" } });
    // Yorkie's proxies serialise themselves to a JSON string.
    const proxy = { toJSON: () => JSON.stringify(live) };
    const out = prepareSheetThumbnail(proxy);
    expect(out).toMatchObject({ lastRow: 2, lastCol: 2 });
    const copied = Object.values(out!.worksheet.cells ?? {})[0] as { v: string };
    copied.v = "changed";
    expect(Object.values(live.cells ?? {}).map((c) => (c as { v: string }).v)).toEqual(["x", "y"]);
  });
});

describe("sheetThumbnailFrame", () => {
  /** Header (50 × 20) plus `cols` × `rows` default cells (100 × 23). */
  const extent = (cols: number, rows: number) => ({
    width: 50 + cols * 100,
    height: 20 + rows * 23,
  });

  it("frames a small sheet to its used range and zooms it up to the 1280 px card", () => {
    // Five columns by eleven rows: wider than 16:10, so rows are added.
    const { frame, zoom } = sheetThumbnailFrame(extent(5, 11), 2);
    expect(frame).toEqual({ x: 0, y: 0, width: 550, height: 343.75 });
    expect(frame.width * zoom * 2).toBeCloseTo(1280);
  });

  it("never zooms past the grid's 200%, so a 1x display gets a smaller picture, not a blurred one", () => {
    const { frame, zoom } = sheetThumbnailFrame(extent(5, 11), 1);
    expect(frame.width).toBe(550);
    expect(zoom).toBe(2);
  });

  it("holds a tiny sheet at the minimum frame instead of a few giant cells", () => {
    const { frame, zoom } = sheetThumbnailFrame(extent(3, 2), 2);
    expect(frame).toEqual({ x: 0, y: 0, width: 480, height: 300 });
    expect(zoom).toBeCloseTo(1280 / 960);
  });

  it("keeps every column of a wide, short range and adds empty rows below", () => {
    // Eleven columns over ten rows: the summary block at the right stays.
    const { frame, zoom } = sheetThumbnailFrame(extent(11, 10), 2);
    expect(frame).toEqual({ x: 0, y: 0, width: 1150, height: 718.75 });
    expect(zoom).toBe(1);
  });

  it("never zooms a frame past the 1600 x 1000 host below a 1x display", () => {
    // At DPR 0.5 the 1280 px target alone would ask for 200%: 2300 px wide,
    // more than the offscreen host's grid paints.
    const { frame, zoom } = sheetThumbnailFrame(extent(11, 10), 0.5);
    expect(frame).toEqual({ x: 0, y: 0, width: 1150, height: 718.75 });
    expect(zoom).toBeCloseTo(1600 / 1150);
    expect(frame.width * zoom).toBeLessThanOrEqual(1600);
    expect(frame.height * zoom).toBeLessThanOrEqual(1000);
  });

  it("crops a tall, narrow range from the bottom instead of adding empty columns", () => {
    const { frame } = sheetThumbnailFrame(extent(3, 200), 2);
    expect(frame.width).toBe(700); // twice the used width
    expect(frame.height).toBe(437.5);
  });

  it("shows thirteen default columns whole, within the 1600 x 1000 maximum", () => {
    const { frame } = sheetThumbnailFrame(extent(13, 5), 2);
    expect(frame.width).toBe(1350);
  });

  it("crops a large range to the 1600 x 1000 maximum and does not zoom it", () => {
    const { frame, zoom } = sheetThumbnailFrame(extent(30, 60), 2);
    expect(frame).toEqual({ x: 0, y: 0, width: 1600, height: 1000 });
    expect(zoom).toBe(1);
  });
});

describe("waitForRender", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A stand-in for `Spreadsheet.onSelectionChange`. */
  function engine() {
    const listeners = new Set<() => void>();
    return {
      listeners,
      subscribe: (cb: () => void) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
      finishRender: () => [...listeners].forEach((cb) => cb()),
    };
  }

  it("resolves true when the engine reports a completed render", async () => {
    const e = engine();
    const done = waitForRender(e.subscribe, 3000);
    e.finishRender();
    await expect(done).resolves.toBe(true);
    expect(e.listeners.size).toBe(0);
  });

  it("resolves false when no render completes (a hidden tab), and unsubscribes", async () => {
    const e = engine();
    const done = waitForRender(e.subscribe, 3000);
    await vi.advanceTimersByTimeAsync(3000);
    await expect(done).resolves.toBe(false);
    expect(e.listeners.size).toBe(0);
    // A late render does not flip the answer.
    e.finishRender();
    await expect(done).resolves.toBe(false);
  });
});
