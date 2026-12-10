import type { ZoomAnchor } from "./use-wheel-zoom";

/** The part of a `DOMRect` the anchor math reads. */
export interface AnchorRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * A point to hold still across a scroll-based zoom (slides, PDF, image): a
 * position inside the zoomed target (a slide, a page, an image) as
 * fractions of its box, and the client point it sat under.
 */
export interface ScrollZoomAnchor {
  fx: number;
  fy: number;
  clientX: number;
  clientY: number;
}

const fraction = (offset: number, size: number) =>
  size > 0 ? Math.min(1, Math.max(0, offset / size)) : 0;

/**
 * Where `point` falls inside `target`, captured before a zoom. A point
 * outside the box (the gutter beside a centred page) clamps to its edge.
 */
export function captureZoomAnchor(
  target: AnchorRect,
  point: ZoomAnchor,
): ScrollZoomAnchor {
  return {
    fx: fraction(point.clientX - target.left, target.width),
    fy: fraction(point.clientY - target.top, target.height),
    clientX: point.clientX,
    clientY: point.clientY,
  };
}

/**
 * The scroll to add to the scroller once the zoomed layout is in, so the
 * anchored point is back under the pointer. Measured from the target's new
 * box rather than predicted from the factor, so padding, margins and
 * centring that do not scale cannot make it drift.
 */
export function anchorScrollDelta(
  target: AnchorRect,
  anchor: ScrollZoomAnchor,
): { dx: number; dy: number } {
  return {
    dx: target.left + anchor.fx * target.width - anchor.clientX,
    dy: target.top + anchor.fy * target.height - anchor.clientY,
  };
}
