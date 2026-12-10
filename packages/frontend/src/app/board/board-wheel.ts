import { panBy, zoomAt, type Viewport } from "@wafflebase/board";
import { wheelDeltaPixels, wheelZoomFactor } from "@/app/shared/zoom/use-wheel-zoom";

/**
 * Minimal `WheelEvent` shape consumed by {@link applyWheelToViewport} —
 * decoupled from the DOM type so the pure mapping is unit-testable
 * without constructing a real `WheelEvent` (jsdom's `WheelEvent` doesn't
 * reliably populate `offsetX`/`offsetY` anyway).
 */
export interface WheelInput {
  ctrlKey: boolean;
  metaKey: boolean;
  deltaX: number;
  deltaY: number;
  /**
   * `WheelEvent.deltaMode`: 0 pixels (default), 1 lines, 2 pages.
   * Firefox reports mouse wheels in lines, so an unscaled delta of 3
   * would pan the board by 3 px per notch.
   */
  deltaMode?: number;
  /** Shift held — a vertical wheel then pans horizontally. */
  shiftKey?: boolean;
  /** Host size in CSS px; one "page" of a `deltaMode === 2` delta. */
  pageWidth?: number;
  pageHeight?: number;
  /** Cursor position in canvas-local CSS px — the zoom anchor. */
  offsetX: number;
  offsetY: number;
}

/**
 * Board wheel → viewport mapping, extracted from the pointer-event
 * wiring in `board-view.tsx` so it is unit-testable without a DOM.
 *
 * - Ctrl/Cmd + wheel: zoom about the cursor (screen-anchored — the world
 *   point under the cursor stays fixed), in on `deltaY < 0` (scroll up /
 *   pinch out), out otherwise, by the shared kit's `wheelZoomFactor` —
 *   continuous in the delta and capped per event — so a pinch feels the
 *   same on the board as on every other document.
 * - Plain wheel: pan, inverted (`-deltaX`/`-deltaY`) so content follows
 *   the gesture direction — a two-finger scroll down moves the visible
 *   plane down, matching every other infinite-canvas tool.
 * - Shift + a purely vertical wheel: pan horizontally. macOS already
 *   swaps the axes for Shift, which arrives here with `deltaX` set and
 *   is left alone.
 */
export function applyWheelToViewport(vp: Viewport, e: WheelInput): Viewport {
  if (e.ctrlKey || e.metaKey) {
    return zoomAt(vp, { x: e.offsetX, y: e.offsetY }, wheelZoomFactor(e));
  }
  let dx = wheelDeltaPixels(e.deltaX, e.deltaMode, e.pageWidth);
  let dy = wheelDeltaPixels(e.deltaY, e.deltaMode, e.pageHeight);
  if (e.shiftKey && dx === 0) {
    dx = dy;
    dy = 0;
  }
  return panBy(vp, -dx, -dy);
}
