import { useRef, type RefObject } from "react";
import { useRefAttachment } from "./use-ref-attachment";
import type { ZoomAnchor } from "./use-wheel-zoom";

export interface PinchPan {
  dx: number;
  dy: number;
}

export interface PinchZoomOptions {
  /**
   * One two-finger move: the distance ratio since the previous move (an
   * incremental factor, so a host multiplies it into its own scale), the
   * midpoint in client px (the zoom anchor), and how far that midpoint
   * moved (so a host can pan with two fingers as it zooms).
   */
  onPinch(factor: number, mid: ZoomAnchor, pan: PinchPan): void;
  /** The pinch ended: a finger lifted, a third landed, or it was cancelled. */
  onPinchEnd?(): void;
}

interface Sample {
  dist: number;
  x: number;
  y: number;
}

type TouchListLike = ArrayLike<{ clientX: number; clientY: number }>;

function sample(touches: TouchListLike): Sample {
  const a = touches[0];
  const b = touches[1];
  return {
    dist: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY),
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
  };
}

/**
 * Imperative core of {@link usePinchZoom}. Returns a detach function.
 *
 * Only an exactly-two-finger `touchmove` is claimed (`preventDefault()`);
 * a one-finger touch is never consumed, so the surface keeps its own
 * scroll, selection or drawing. A host that scrolls natively pairs this
 * with `touch-action: pan-x pan-y`, which keeps one-finger scrolling in
 * the browser and leaves the pinch to us.
 */
export function attachPinchZoom(el: HTMLElement, opts: PinchZoomOptions): () => void {
  let last: Sample | null = null;

  const end = () => {
    if (!last) return;
    last = null;
    opts.onPinchEnd?.();
  };

  const onStart = (e: TouchEvent) => {
    if (e.touches.length === 2) last = sample(e.touches);
    else if (e.touches.length > 2) end();
  };

  const onMove = (e: TouchEvent) => {
    if (!last || e.touches.length !== 2) return;
    e.preventDefault();
    const next = sample(e.touches);
    const prev = last;
    last = next;
    // A zero-distance sample has no ratio; re-baseline on the next one.
    if (!(prev.dist > 0) || !(next.dist > 0)) return;
    opts.onPinch(
      next.dist / prev.dist,
      { clientX: next.x, clientY: next.y },
      { dx: next.x - prev.x, dy: next.y - prev.y },
    );
  };

  const onEnd = (e: TouchEvent) => {
    if ((e.touches?.length ?? 0) < 2) end();
  };

  el.addEventListener("touchstart", onStart, { passive: true });
  el.addEventListener("touchmove", onMove, { passive: false });
  el.addEventListener("touchend", onEnd);
  el.addEventListener("touchcancel", end);
  return () => {
    el.removeEventListener("touchstart", onStart);
    el.removeEventListener("touchmove", onMove);
    el.removeEventListener("touchend", onEnd);
    el.removeEventListener("touchcancel", end);
  };
}

/**
 * Two-finger touch pinch on `ref`'s element zooms the document about the
 * pinch midpoint. Callbacks are read through a ref, so inline handlers do
 * not re-attach the listeners every render.
 */
export function usePinchZoom(
  ref: RefObject<HTMLElement | null>,
  { enabled = true, ...callbacks }: PinchZoomOptions & { enabled?: boolean },
): void {
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;
  useRefAttachment(
    ref,
    enabled
      ? (el) =>
          attachPinchZoom(el, {
            onPinch: (factor, mid, pan) => callbacksRef.current.onPinch(factor, mid, pan),
            onPinchEnd: () => callbacksRef.current.onPinchEnd?.(),
          })
      : null,
    "",
  );
}
