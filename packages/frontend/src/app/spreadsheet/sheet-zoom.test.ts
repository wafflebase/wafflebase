// @vitest-environment dom-free
import { describe, expect, it, vi } from "vitest";
import { ZOOM_RANGES } from "@/app/shared/zoom/zoom-ladder";
import {
  bindSheetZoom,
  createSheetZoomController,
  zoomSheetBy,
  type SheetZoomEngine,
} from "./sheet-zoom";

/** The engine's zoom surface: clamps to 50–200% like `Worksheet.setZoom`. */
function fakeEngine(initial = 1) {
  let zoom = initial;
  const engine = {
    getZoom: () => zoom,
    setZoom: vi.fn((level: number) => {
      zoom = Math.min(2, Math.max(0.5, level));
    }),
  };
  return engine satisfies SheetZoomEngine;
}

describe("createSheetZoomController", () => {
  it("uses the sheet range, opens at 100% and has no Fit", () => {
    const c = createSheetZoomController();
    expect(c.range).toEqual(ZOOM_RANGES.sheet);
    expect(c.get()).toBe(1);
    expect(c.resetTo).toBe(1);
    expect(c.supportsFit).toBe(false);
    expect(c.presets[0]).toBe(0.5);
    expect(c.presets[c.presets.length - 1]).toBe(2);
  });
});

describe("bindSheetZoom", () => {
  it("applies a restored zoom to a freshly mounted engine", () => {
    const c = createSheetZoomController();
    c.set(1.5, "restore");
    const engine = fakeEngine();
    bindSheetZoom(engine, c);
    expect(engine.setZoom).toHaveBeenCalledWith(1.5);
    expect(engine.getZoom()).toBe(1.5);
  });

  it("follows menu and shortcut changes without an anchor", () => {
    const c = createSheetZoomController();
    const engine = fakeEngine();
    const off = bindSheetZoom(engine, c);
    c.zoomIn("shortcut");
    expect(engine.setZoom).toHaveBeenLastCalledWith(1.25);
    c.set(0.5, "menu");
    expect(engine.getZoom()).toBe(0.5);

    off();
    c.reset("shortcut");
    expect(engine.getZoom()).toBe(0.5);
  });
});

describe("zoomSheetBy", () => {
  it("zooms the engine about the anchor and reports the gesture", () => {
    const c = createSheetZoomController();
    const engine = fakeEngine();
    bindSheetZoom(engine, c);
    engine.setZoom.mockClear();

    const anchor = { clientX: 300, clientY: 200 };
    zoomSheetBy(engine, c, 1.2, "wheel", anchor);

    // One anchored write: the binding sees the engine already there and
    // does not re-apply the value without the anchor.
    expect(engine.setZoom).toHaveBeenCalledTimes(1);
    expect(engine.setZoom).toHaveBeenCalledWith(1.2, anchor);
    expect(c.get()).toBe(1.2);
    expect(c.getSource()).toBe("wheel");
  });

  it("stops at the range ends", () => {
    const c = createSheetZoomController();
    const engine = fakeEngine(1.9);
    zoomSheetBy(engine, c, 3, "pinch", { clientX: 0, clientY: 0 });
    expect(engine.getZoom()).toBe(2);
    expect(c.get()).toBe(2);
  });

  it("still zooms a grid that has no controller", () => {
    const engine = fakeEngine();
    zoomSheetBy(engine, null, 0.5, "pinch", { clientX: 10, clientY: 10 });
    expect(engine.getZoom()).toBe(0.5);
  });
});
