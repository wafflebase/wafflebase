// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import { anchorScrollDelta, captureZoomAnchor } from "./zoom-anchor";

const rect = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
});

describe("zoom anchor", () => {
  it("records where in the target the pointer is, as fractions", () => {
    const anchor = captureZoomAnchor(rect(100, 50, 400, 200), {
      clientX: 200,
      clientY: 100,
    });
    expect(anchor).toEqual({ fx: 0.25, fy: 0.25, clientX: 200, clientY: 100 });
  });

  // After a 2× zoom the same fraction of the target has moved down-right;
  // scrolling by the difference puts it back under the pointer.
  it("returns the scroll that puts the same point back under the pointer", () => {
    const anchor = captureZoomAnchor(rect(100, 50, 400, 200), {
      clientX: 200,
      clientY: 100,
    });
    expect(anchorScrollDelta(rect(100, 50, 800, 400), anchor)).toEqual({
      dx: 100,
      dy: 50,
    });
    // Already in place: nothing to scroll.
    expect(anchorScrollDelta(rect(100, 50, 400, 200), anchor)).toEqual({
      dx: 0,
      dy: 0,
    });
  });

  // A pointer in the gutter beside a centred page still zooms about the
  // nearest edge rather than flinging the page sideways.
  it("clamps a pointer outside the target to its edge", () => {
    const anchor = captureZoomAnchor(rect(100, 50, 400, 200), {
      clientX: 0,
      clientY: 400,
    });
    expect(anchor.fx).toBe(0);
    expect(anchor.fy).toBe(1);
  });

  it("treats an empty target as its origin", () => {
    const anchor = captureZoomAnchor(rect(0, 0, 0, 0), { clientX: 5, clientY: 5 });
    expect(anchor.fx).toBe(0);
    expect(anchor.fy).toBe(0);
  });
});
