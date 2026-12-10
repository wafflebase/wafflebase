import {
  FIT_ZOOM,
  type ZoomController,
  type ZoomSource,
} from "@/app/shared/zoom/zoom-controller";
import { clampZoom } from "@/app/shared/zoom/zoom-ladder";
import { attachPinchZoom } from "@/app/shared/zoom/use-pinch-zoom";
import { attachWheelZoom, type ZoomAnchor } from "@/app/shared/zoom/use-wheel-zoom";
import { anchorScrollDelta, captureZoomAnchor } from "@/app/shared/zoom/zoom-anchor";

/**
 * Wheel, trackpad, pinch and double-tap input for the slides hosts —
 * `SlidesView` (desktop and tablet) and `MobileSlidesView` (phone). Both
 * zoom by resizing the slide inside a scroll container, so zooming "about
 * a point" means scrolling that container after the resize.
 */

/** The slide rect's client box. */
export interface SlideBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SlidesZoomSurface {
  /** The element whose scroll offset moves the slide. */
  scroller: Pick<HTMLElement, "scrollLeft" | "scrollTop">;
  /**
   * The slide rect, measured live. Read before and after a zoom: the host
   * relayouts synchronously from the controller's `subscribe`.
   */
  slideRect(): SlideBox;
}

/** ctrl/⌘+wheel: the effective scale (Fit included) times `factor`, clamped. */
export function wheelZoomTarget(controller: ZoomController, factor: number): number {
  return clampZoom(controller.effective() * factor, controller.range);
}

/**
 * A pinch step. Like the wheel, except that pinching out to the fit scale
 * lands ON Fit, the way a photo viewer settles back on the whole picture —
 * so a touch user always has a gesture back. That includes the range
 * floor stopping the pinch above a smaller fit scale (a phone's Fit sits
 * near 20%), but never zooming IN to a Fit larger than the current scale.
 */
export function pinchZoomTarget(controller: ZoomController, factor: number): number {
  const current = controller.effective();
  const raw = current * factor;
  const next = clampZoom(raw, controller.range);
  const fit = controller.supportsFit ? controller.getFitScale() : null;
  if (factor < 1 && fit !== null) {
    if (controller.get() === FIT_ZOOM) return FIT_ZOOM;
    // Crossing the fit scale from above, or held above it by the floor.
    if (fit < current && (raw <= fit || next >= current)) return FIT_ZOOM;
  }
  return next;
}

/**
 * Set `controller` to `next` and scroll so the slide point under `anchor`
 * stays under it. The slide scales uniformly, so the anchor's fraction
 * across the slide rect is the invariant; a pointer in the gutter beside a
 * centred slide clamps to its nearest edge, as in the file viewers.
 */
export function zoomSlidesAt(
  controller: ZoomController,
  next: number,
  anchor: ZoomAnchor,
  surface: SlidesZoomSurface,
  source: ZoomSource,
): void {
  const before = surface.slideRect();
  controller.set(next, source);
  if (!(before.width > 0) || !(before.height > 0)) return;
  const held = captureZoomAnchor(before, anchor);
  const { dx, dy } = anchorScrollDelta(surface.slideRect(), held);
  surface.scroller.scrollLeft += dx;
  surface.scroller.scrollTop += dy;
}

export interface SlidesZoomInputOptions {
  /**
   * Two-finger touch pinch + pan. On for a touch host; a mouse host leaves
   * it off so no touch listener sits on the surface.
   */
  pinch?: boolean;
  /** A pinch took over: the first finger's editor gesture must stop. */
  onPinchStart?(): void;
}

/**
 * Wire ctrl/⌘+wheel, Safari / WKWebView trackpad pinch, and (opt-in) the
 * two-finger touch pinch on `el`. The touch pinch also pans: the anchor is
 * where the midpoint WAS, and the midpoint's travel scrolls the canvas, so
 * the content under the fingers follows them. Returns a detach function.
 */
export function attachSlidesZoomInput(
  el: HTMLElement,
  controller: ZoomController,
  surface: SlidesZoomSurface,
  { pinch = false, onPinchStart }: SlidesZoomInputOptions = {},
): () => void {
  const detachWheel = attachWheelZoom(el, (factor, anchor) => {
    zoomSlidesAt(controller, wheelZoomTarget(controller, factor), anchor, surface, "wheel");
  });
  if (!pinch) return detachWheel;

  let pinching = false;
  const detachPinch = attachPinchZoom(el, {
    onPinch(factor, mid, pan) {
      if (!pinching) {
        pinching = true;
        onPinchStart?.();
      }
      const anchor = { clientX: mid.clientX - pan.dx, clientY: mid.clientY - pan.dy };
      zoomSlidesAt(controller, pinchZoomTarget(controller, factor), anchor, surface, "pinch");
      surface.scroller.scrollLeft -= pan.dx;
      surface.scroller.scrollTop -= pan.dy;
    },
    onPinchEnd() {
      pinching = false;
    },
  });
  return () => {
    detachWheel();
    detachPinch();
  };
}

export interface EditorTouchGuard {
  /**
   * A pinch began over the editor. Cancels the first finger's gesture and
   * withholds touch moves from the editor until every finger has lifted.
   */
  suspend(): void;
  dispose(): void;
}

/**
 * Keeps the slides editor out of a two-finger gesture it did not start.
 *
 * The editor reads one finger: its first touch starts a move drag, a
 * lasso or a handle drag before the second finger lands. `suspend()`
 * dispatches `pointercancel` for that touch, which aborts a move drag or
 * lasso (the editor's `abortCanvasGesture`), and swallows touch
 * `pointermove`s in the window's capture phase so a handle drag, which
 * does not listen for the cancel, cannot follow the pinching finger
 * either. The releases still reach the editor, so nothing it installed is
 * left waiting for a `pointerup`.
 */
export function attachEditorTouchGuard(el: HTMLElement): EditorTouchGuard {
  const down = new Set<number>();
  let primary: number | null = null;
  let suspended = false;

  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return;
    down.add(e.pointerId);
    if (e.isPrimary) primary = e.pointerId;
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return;
    down.delete(e.pointerId);
    if (e.pointerId === primary) primary = null;
    if (down.size === 0) suspended = false;
  };
  const onMove = (e: PointerEvent) => {
    if (suspended && e.pointerType === "touch") e.stopImmediatePropagation();
  };

  el.addEventListener("pointerdown", onDown, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onUp, true);
  window.addEventListener("pointermove", onMove, true);

  return {
    suspend() {
      if (suspended) return;
      const id = primary;
      const fingers = [...down];
      // Dispatched on the surface so it bubbles through every listener
      // that tracks the finger: the editor's document-level loops, and a
      // swipe detector on the surface itself.
      if (id !== null) {
        el.dispatchEvent(
          new PointerEvent("pointercancel", {
            bubbles: true,
            pointerId: id,
            pointerType: "touch",
            isPrimary: true,
          }),
        );
      }
      // The cancel is ours, not the platform's: our own `onUp` just saw
      // it, but every finger is still down.
      for (const f of fingers) down.add(f);
      primary = id;
      suspended = down.size > 0;
    },
    dispose() {
      el.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      window.removeEventListener("pointermove", onMove, true);
    },
  };
}

/** Longest gap between the two taps of a double-tap. */
export const DOUBLE_TAP_MS = 300;
/** How far apart the two taps may land. */
export const DOUBLE_TAP_SLOP_PX = 24;
/** Travel past which a press is a drag (a swipe), not a tap. */
const TAP_MOVE_PX = 10;

/**
 * Call `onDoubleTap` at the second of two quick single-finger taps on
 * `el`. A drag, a slow second tap, a distant one, or any press that had a
 * second finger down is not a tap. Returns a detach function.
 */
export function attachDoubleTap(
  el: HTMLElement,
  onDoubleTap: (at: ZoomAnchor) => void,
): () => void {
  let press: { id: number; x: number; y: number } | null = null;
  let multi = false;
  let last: { x: number; y: number; t: number } | null = null;

  const onDown = (e: PointerEvent) => {
    if (press !== null) {
      // A second finger: this is a pinch, not a tap.
      multi = true;
      last = null;
      return;
    }
    multi = false;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  const onUp = (e: PointerEvent) => {
    if (press === null || e.pointerId !== press.id) return;
    const start = press;
    press = null;
    if (multi) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > TAP_MOVE_PX) {
      last = null;
      return;
    }
    const now = Date.now();
    if (
      last !== null &&
      now - last.t <= DOUBLE_TAP_MS &&
      Math.hypot(e.clientX - last.x, e.clientY - last.y) <= DOUBLE_TAP_SLOP_PX
    ) {
      last = null;
      onDoubleTap({ clientX: e.clientX, clientY: e.clientY });
      return;
    }
    last = { x: e.clientX, y: e.clientY, t: now };
  };
  const onCancel = () => {
    press = null;
    last = null;
  };

  el.addEventListener("pointerdown", onDown);
  el.addEventListener("pointerup", onUp);
  el.addEventListener("pointercancel", onCancel);
  return () => {
    el.removeEventListener("pointerdown", onDown);
    el.removeEventListener("pointerup", onUp);
    el.removeEventListener("pointercancel", onCancel);
  };
}
