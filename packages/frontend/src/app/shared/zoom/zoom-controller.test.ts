// @vitest-environment dom-free
import { describe, expect, it, vi } from "vitest";
import { FIT_ZOOM, createZoomController } from "./zoom-controller";
import { ZOOM_RANGES, presetsFor } from "./zoom-ladder";

const slides = () =>
  createZoomController({ range: ZOOM_RANGES.slides, resetTo: FIT_ZOOM, supportsFit: true });

describe("createZoomController", () => {
  it("opens at resetTo by default, and exposes range and presets", () => {
    const c = slides();
    expect(c.get()).toBe(FIT_ZOOM);
    expect(c.range).toBe(ZOOM_RANGES.slides);
    expect(c.presets).toEqual(presetsFor(ZOOM_RANGES.slides));
    expect(c.supportsFit).toBe(true);
    expect(c.resetTo).toBe(FIT_ZOOM);
  });

  it("defaults a no-Fit controller to 100%", () => {
    const c = createZoomController({ range: ZOOM_RANGES.sheet });
    expect(c.supportsFit).toBe(false);
    expect(c.get()).toBe(1);
    expect(c.resetTo).toBe(1);
  });

  // A persisted zoom becomes the initial value; reset still goes home.
  it("starts at `initial`, clamped, while reset() still returns to resetTo", () => {
    const c = createZoomController({
      range: ZOOM_RANGES.slides,
      initial: 10,
      resetTo: FIT_ZOOM,
      supportsFit: true,
    });
    expect(c.get()).toBe(4);
    c.reset("shortcut");
    expect(c.get()).toBe(FIT_ZOOM);
    expect(c.getSource()).toBe("shortcut");
  });

  it("clamps set() into the range and preserves FIT_ZOOM", () => {
    const c = slides();
    c.set(99);
    expect(c.get()).toBe(4);
    c.set(0.01);
    expect(c.get()).toBe(0.25);
    c.set(FIT_ZOOM);
    expect(c.get()).toBe(FIT_ZOOM);
  });

  it("ignores Fit on a controller without Fit, and non-finite values", () => {
    const c = createZoomController({ range: ZOOM_RANGES.sheet, initial: 1.5 });
    c.set(FIT_ZOOM);
    expect(c.get()).toBe(1.5);
    c.set(Number.NaN);
    c.set(-1);
    expect(c.get()).toBe(1.5);
  });

  it("notifies only on change and records the source", () => {
    const c = slides();
    const cb = vi.fn();
    const off = c.subscribe(cb);
    expect(c.getSource()).toBe("program");
    c.set(1.5, "menu");
    expect(cb).toHaveBeenCalledTimes(1);
    expect(c.getSource()).toBe("menu");
    c.set(1.5, "wheel"); // unchanged: no-op, source untouched
    expect(cb).toHaveBeenCalledTimes(1);
    expect(c.getSource()).toBe("menu");
    off();
    c.set(2);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("reports the fit scale, notifying only when it changes", () => {
    const c = slides();
    const cb = vi.fn();
    c.subscribe(cb);
    expect(c.getFitScale()).toBeNull();
    expect(c.effective()).toBe(1); // unknown fit scale reads as 100%
    c.setFitScale(0.43);
    c.setFitScale(0.43);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(c.effective()).toBe(0.43);
    c.setFitScale(null);
    expect(c.getFitScale()).toBeNull();
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it("effective() is the absolute zoom when not at Fit", () => {
    const c = slides();
    c.setFitScale(0.43);
    c.set(1.5);
    expect(c.effective()).toBe(1.5);
  });

  it("zoomIn / zoomOut step the ladder from the effective scale", () => {
    const c = slides();
    c.setFitScale(0.43);
    c.zoomIn("shortcut");
    expect(c.get()).toBe(0.5); // from Fit at 43%, not from 100%
    expect(c.getSource()).toBe("shortcut");
    c.zoomIn();
    expect(c.get()).toBe(0.67);
    c.set(1.37);
    c.zoomOut();
    expect(c.get()).toBe(1.25);
  });

  it("zoomIn stops at the top of the range", () => {
    const c = slides();
    c.set(4);
    c.zoomIn();
    expect(c.get()).toBe(4);
  });

  it("zoomOut never zooms in when Fit sits below the range floor", () => {
    // A phone document: Fit width is 44%, the doc range starts at 50%.
    // Stepping out from Fit used to clamp up to 50%; from 50% it stuck.
    const c = createZoomController({
      range: ZOOM_RANGES.doc,
      supportsFit: true,
      resetTo: FIT_ZOOM,
    });
    c.setFitScale(0.44);
    c.zoomOut("menu");
    expect(c.get()).toBe(FIT_ZOOM);
    c.zoomIn("menu");
    expect(c.get()).toBe(0.5);
    // At the floor, the only way further out is Fit.
    c.zoomOut("menu");
    expect(c.get()).toBe(FIT_ZOOM);
  });
});
