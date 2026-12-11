// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import { shouldRaster } from "../pdf-raster";

describe("shouldRaster", () => {
  it("rasters a page that has no bitmap yet", () => {
    expect(shouldRaster(800, 0)).toBe(true);
  });

  it("re-rasters when the display grew past the bitmap", () => {
    expect(shouldRaster(1200, 800)).toBe(true);
    expect(shouldRaster(800, 800)).toBe(false);
  });

  // CSS already scales a larger bitmap down, so a small shrink needs no work;
  // but after zooming 400% → 100% each page would keep a 16-megapixel bitmap
  // (~64MB) it no longer shows.
  it("re-rasters smaller only once the bitmap is over twice the display", () => {
    expect(shouldRaster(800, 1500)).toBe(false);
    expect(shouldRaster(800, 1601)).toBe(true);
  });
});
