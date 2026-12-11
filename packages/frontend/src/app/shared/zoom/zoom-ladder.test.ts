// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import {
  FIT_ZOOM,
  ZOOM_LADDER,
  ZOOM_RANGES,
  clampZoom,
  presetsFor,
  stepZoom,
} from "./zoom-ladder";

describe("ZOOM_LADDER / ZOOM_RANGES", () => {
  it("is strictly ascending", () => {
    for (let i = 1; i < ZOOM_LADDER.length; i++) {
      expect(ZOOM_LADDER[i]).toBeGreaterThan(ZOOM_LADDER[i - 1]);
    }
  });

  // A range end that is not a rung would make `stepZoom` land on a value
  // the dropdown has no radio for.
  it("puts every range end on a rung", () => {
    for (const range of Object.values(ZOOM_RANGES)) {
      expect(ZOOM_LADDER).toContain(range.min);
      expect(ZOOM_LADDER).toContain(range.max);
    }
  });
});

describe("presetsFor", () => {
  it("is the ladder clamped to the range, ends included", () => {
    expect(presetsFor(ZOOM_RANGES.sheet)).toEqual([0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2]);
    expect(presetsFor(ZOOM_RANGES.board)).toEqual([...ZOOM_LADDER]);
    expect(presetsFor(ZOOM_RANGES.notes)).toEqual([0.75, 0.9, 1, 1.25, 1.5, 2]);
  });
});

describe("clampZoom", () => {
  it("clamps an absolute zoom into the range", () => {
    expect(clampZoom(0.1, ZOOM_RANGES.slides)).toBe(0.25);
    expect(clampZoom(9, ZOOM_RANGES.slides)).toBe(4);
    expect(clampZoom(1.37, ZOOM_RANGES.slides)).toBe(1.37);
  });

  it("passes FIT_ZOOM through", () => {
    expect(clampZoom(FIT_ZOOM, ZOOM_RANGES.slides)).toBe(FIT_ZOOM);
  });
});

describe("stepZoom", () => {
  it("steps to the next rung strictly past the current zoom", () => {
    expect(stepZoom(1, 1, ZOOM_RANGES.board)).toBe(1.25);
    expect(stepZoom(1, -1, ZOOM_RANGES.board)).toBe(0.9);
    // A wheel-zoomed value between rungs snaps to its neighbours.
    expect(stepZoom(1.37, 1, ZOOM_RANGES.board)).toBe(1.5);
    expect(stepZoom(1.37, -1, ZOOM_RANGES.board)).toBe(1.25);
  });

  it("treats a value within epsilon of a rung as that rung", () => {
    expect(stepZoom(1.0000001, 1, ZOOM_RANGES.board)).toBe(1.25);
    expect(stepZoom(0.9999999, -1, ZOOM_RANGES.board)).toBe(0.9);
  });

  it("clamps at the ends of the range", () => {
    expect(stepZoom(2, 1, ZOOM_RANGES.sheet)).toBe(2);
    expect(stepZoom(0.5, -1, ZOOM_RANGES.sheet)).toBe(0.5);
    // Out of range on entry (a stale value from a wider range).
    expect(stepZoom(6, 1, ZOOM_RANGES.sheet)).toBe(2);
    expect(stepZoom(0.2, -1, ZOOM_RANGES.sheet)).toBe(0.5);
  });

  it("steps up into the range from below it", () => {
    expect(stepZoom(0.3, 1, ZOOM_RANGES.sheet)).toBe(0.5);
  });
});
