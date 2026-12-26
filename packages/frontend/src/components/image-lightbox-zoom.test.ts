// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import {
  clampView,
  FIT,
  fittedSize,
  MAX_SCALE,
  swipeOf,
  toggleZoom,
  zoomAbout,
} from "./image-lightbox-zoom";

const stage = { width: 400, height: 600 };

describe("fittedSize", () => {
  it("contains the picture in the box", () => {
    expect(fittedSize({ width: 2000, height: 1000 }, stage)).toEqual({
      width: 400,
      height: 200,
    });
    expect(fittedSize({ width: 0, height: 0 }, stage)).toEqual(stage);
  });
});

describe("zoomAbout", () => {
  it("holds the point under the fingers still", () => {
    const at = { x: 80, y: -40 };
    const before = { scale: 1.5, x: 10, y: 20 };
    const after = zoomAbout(before, 2, at);
    const local = (v: typeof before) => [
      (at.x - v.x) / v.scale,
      (at.y - v.y) / v.scale,
    ];
    expect(after.scale).toBe(3);
    expect(local(after)[0]).toBeCloseTo(local(before)[0]);
    expect(local(after)[1]).toBeCloseTo(local(before)[1]);
  });

  it("stays between the whole picture and the largest scale", () => {
    expect(zoomAbout(FIT, 0.2, { x: 0, y: 0 }).scale).toBe(1);
    expect(zoomAbout(FIT, 100, { x: 0, y: 0 }).scale).toBe(MAX_SCALE);
  });
});

describe("clampView", () => {
  const fit = { width: 400, height: 200 };
  it("stops a pan at the picture's edge", () => {
    expect(clampView({ scale: 2, x: 999, y: 50 }, fit, stage)).toEqual({
      scale: 2,
      x: 200,
      // 400px tall in a 600px stage: nothing to pan to.
      y: 0,
    });
  });
  it("centres an unzoomed picture", () => {
    expect(clampView({ scale: 1, x: 30, y: -30 }, fit, stage)).toEqual(FIT);
  });
});

describe("toggleZoom", () => {
  it("goes to 2.5x about the finger and back", () => {
    const near = toggleZoom(FIT, { x: 100, y: 0 });
    expect(near).toEqual({ scale: 2.5, x: -150, y: 0 });
    expect(toggleZoom(near, { x: 0, y: 0 })).toEqual(FIT);
  });
});

describe("swipeOf", () => {
  it("steps across, closes downward, ignores the rest", () => {
    expect(swipeOf(-120, 20, 400)).toBe("next");
    expect(swipeOf(120, 20, 400)).toBe("previous");
    expect(swipeOf(10, 140, 400)).toBe("close");
    expect(swipeOf(10, -140, 400)).toBeNull();
    expect(swipeOf(40, 0, 600)).toBeNull();
  });
  it("counts a short flick", () => {
    expect(swipeOf(-40, 0, 60)).toBe("next");
    expect(swipeOf(0, 40, 60)).toBe("close");
    expect(swipeOf(-10, 0, 5)).toBeNull();
  });
});
