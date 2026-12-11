import { useRef, type RefObject } from "react";
import { useRefAttachment } from "./use-ref-attachment";

/** CSS px per wheel "line" — the conventional browser line height. */
const LINE_PX = 16;

/** One "page" of a `deltaMode === 2` delta when the host size is unknown. */
const DEFAULT_PAGE_PX = 800;

/**
 * Zoom per pixel of wheel delta: `factor = exp(-Δ · ZOOM_PER_PX)`.
 *
 * Continuous in Δ because a trackpad pinch arrives as a stream of small
 * ctrl+wheel events (Δ ≈ 1–5 each). A fixed step per event made a pinch
 * jump 10% per event — far too fast and visibly stepped.
 */
const ZOOM_PER_PX = 0.01;

/**
 * Per-event |Δ| ceiling for zoom. A mouse-wheel notch reports Δ ≈ 100
 * (or 3 lines), which unclamped would zoom ~2.7× per notch; at the
 * ceiling a notch is exp(0.1) ≈ 10.5%.
 */
const MAX_ZOOM_DELTA_PX = 10;

/**
 * A wheel delta in CSS px, whatever unit the event reported it in
 * (`WheelEvent.deltaMode`: 0 pixels, 1 lines, 2 pages). Firefox reports
 * mouse wheels in lines, so an unscaled delta of 3 would be 3px.
 */
export function wheelDeltaPixels(delta: number, mode?: number, page?: number): number {
  if (mode === 1) return delta * LINE_PX;
  if (mode === 2) return delta * (page ?? DEFAULT_PAGE_PX);
  return delta;
}

export interface WheelZoomInput {
  deltaY: number;
  deltaMode?: number;
  /** Host height in CSS px; one "page" of a `deltaMode === 2` delta. */
  pageHeight?: number;
}

/**
 * The multiplicative zoom one ctrl/⌘+wheel event asks for: in (> 1) on
 * `deltaY < 0` (scroll up / pinch out), out otherwise. Shared by every
 * surface so a pinch feels the same in each.
 */
export function wheelZoomFactor(e: WheelZoomInput): number {
  const dy = wheelDeltaPixels(e.deltaY, e.deltaMode, e.pageHeight);
  const d = Math.max(-MAX_ZOOM_DELTA_PX, Math.min(MAX_ZOOM_DELTA_PX, dy));
  return Math.exp(-d * ZOOM_PER_PX);
}

/** Where a zoom gesture is anchored, in client px. */
export interface ZoomAnchor {
  clientX: number;
  clientY: number;
}

export type WheelZoomHandler = (factor: number, anchor: ZoomAnchor) => void;

export interface AttachWheelZoomOptions {
  /** Handle ctrl/⌘ + wheel. Default `true`; `false` for a host that owns its wheel. */
  wheel?: boolean;
  /** Handle WebKit `gesture*` events. Default `true`. */
  gestures?: boolean;
}

/** WebKit's non-standard `GestureEvent` (Safari, WKWebView). */
interface GestureLike extends Event {
  scale: number;
  clientX: number;
  clientY: number;
}

/** Touch events that change how many fingers are down. */
const TOUCH_EVENTS = ["touchstart", "touchend", "touchcancel"] as const;

/**
 * Imperative core of {@link useWheelZoom}, for hosts that wire input in a
 * mount effect (the board). Returns a detach function.
 *
 * - ctrl/⌘ + wheel: `preventDefault()` (no page zoom) and
 *   `onZoom(wheelZoomFactor(e), cursor)`. A plain wheel is left alone so
 *   the surface keeps scrolling.
 * - `gesturestart` / `gesturechange` / `gestureend`: Safari's and the
 *   Tauri macOS app's (WKWebView) trackpad pinch, which never arrives as
 *   ctrl+wheel. Each change reports the incremental `scale / lastScale`,
 *   anchored at the gesture point; all three are `preventDefault()`ed so
 *   WebKit does not page-zoom underneath.
 */
export function attachWheelZoom(
  el: HTMLElement,
  onZoom: WheelZoomHandler,
  { wheel = true, gestures = true }: AttachWheelZoomOptions = {},
): () => void {
  const onWheel = (e: WheelEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    onZoom(
      wheelZoomFactor({ deltaY: e.deltaY, deltaMode: e.deltaMode, pageHeight: el.clientHeight || undefined }),
      { clientX: e.clientX, clientY: e.clientY },
    );
  };

  // Mobile Safari and WKWebView also report a two-finger TOUCH pinch as
  // gesture events. The touch pinch owns that one (it pans as well), so the
  // gesture stream only zooms when no fingers are down: a trackpad pinch.
  let fingers = 0;
  const onTouches = (e: Event) => {
    fingers = (e as TouchEvent).touches?.length ?? 0;
  };

  let lastScale = 1;
  const onGestureStart = (e: Event) => {
    e.preventDefault();
    lastScale = 1;
  };
  const onGestureChange = (e: Event) => {
    e.preventDefault();
    const g = e as GestureLike;
    if (fingers > 0) return;
    if (!(g.scale > 0) || !(lastScale > 0)) return;
    const factor = g.scale / lastScale;
    lastScale = g.scale;
    onZoom(factor, { clientX: g.clientX, clientY: g.clientY });
  };
  const onGestureEnd = (e: Event) => {
    e.preventDefault();
    lastScale = 1;
  };

  if (wheel) el.addEventListener("wheel", onWheel, { passive: false });
  if (gestures) {
    for (const type of TOUCH_EVENTS) {
      el.addEventListener(type, onTouches, { passive: true, capture: true });
    }
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    el.addEventListener("gestureend", onGestureEnd);
  }
  return () => {
    el.removeEventListener("wheel", onWheel);
    el.removeEventListener("gesturestart", onGestureStart);
    el.removeEventListener("gesturechange", onGestureChange);
    el.removeEventListener("gestureend", onGestureEnd);
    for (const type of TOUCH_EVENTS) {
      el.removeEventListener(type, onTouches, { capture: true });
    }
  };
}

/**
 * ctrl/⌘ + wheel and trackpad pinch on `ref`'s element zoom the document
 * about the cursor. `onZoom` is read through a ref, so an inline callback
 * does not re-attach the listeners every render.
 */
export function useWheelZoom(
  ref: RefObject<HTMLElement | null>,
  onZoom: WheelZoomHandler,
  { enabled = true, ...opts }: AttachWheelZoomOptions & { enabled?: boolean } = {},
): void {
  const onZoomRef = useRef(onZoom);
  onZoomRef.current = onZoom;
  const { wheel = true, gestures = true } = opts;
  useRefAttachment(
    ref,
    enabled
      ? (el) =>
          attachWheelZoom(el, (factor, anchor) => onZoomRef.current(factor, anchor), {
            wheel,
            gestures,
          })
      : null,
    `${wheel}:${gestures}`,
  );
}
