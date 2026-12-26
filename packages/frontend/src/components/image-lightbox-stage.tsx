import { useEffect, useRef, useState, type ReactNode } from "react";

import { attachPinchZoom } from "@/app/shared/zoom/use-pinch-zoom";
import { cn } from "@/lib/utils";
import {
  clampView,
  FIT,
  fittedSize,
  swipeOf,
  toggleZoom,
  zoomAbout,
  type PhotoView,
  type Point,
} from "./image-lightbox-zoom";

const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 32;
/** A finger that moved less than this tapped. */
const TAP_SLOP_PX = 8;

interface Drag {
  start: Point;
  last: Point;
  at: number;
  /** Set once the finger has moved enough to mean something. */
  axis: "x" | "y" | "pan" | null;
}

/**
 * The picture pane of a photo viewer, and its touch gestures: two fingers
 * zoom about themselves and pan, a double tap toggles 1x and 2.5x, and one
 * finger pans a zoomed picture or, at 1x, swipes to the next or previous item
 * and down to close. The app locks page zoom on iOS, so this is the only way
 * to enlarge a photo there.
 *
 * `children` is the picture; `controls` (close, previous, next) sit over it
 * and never zoom. `itemKey` names the item: a new one starts whole, sliding
 * in from the side it was swiped from.
 */
export function PhotoStage({
  itemKey,
  onStep,
  onClose,
  hasPrevious,
  hasNext,
  controls,
  children,
}: {
  itemKey: string;
  onStep: (delta: -1 | 1) => void;
  onClose: () => void;
  hasPrevious: boolean;
  hasNext: boolean;
  controls: ReactNode;
  children: ReactNode;
}) {
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<PhotoView>(FIT);
  // Which way the last swipe stepped, taken by the item it brought in.
  const swiped = useRef<-1 | 0 | 1>(0);
  const entered = useRef<{ key: string; delta: -1 | 0 | 1 }>({
    key: itemKey,
    delta: 0,
  });
  if (entered.current.key !== itemKey) {
    entered.current = { key: itemKey, delta: swiped.current };
    swiped.current = 0;
  }
  const latest = useRef({ onStep, onClose, hasPrevious, hasNext });
  latest.current = { onStep, onClose, hasPrevious, hasNext };

  // The layer below is keyed by item, so only the state beside it resets.
  useEffect(() => {
    viewRef.current = FIT;
  }, [itemKey]);

  useEffect(() => {
    if (!stage) return;

    const draw = (view: PhotoView, settle = false) => {
      const layer = layerRef.current;
      if (!layer) return;
      layer.style.transition = settle ? "transform 200ms ease-out" : "none";
      layer.style.transform =
        view.scale === 1 && view.x === 0 && view.y === 0
          ? ""
          : `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    };
    const show = (view: PhotoView, settle = false) => {
      const layer = layerRef.current;
      if (!layer) return;
      const img = layer.querySelector("img");
      const box = { width: layer.offsetWidth, height: layer.offsetHeight };
      const fit = img
        ? fittedSize({ width: img.naturalWidth, height: img.naturalHeight }, box)
        : box;
      viewRef.current = clampView(view, fit, {
        width: stage.clientWidth,
        height: stage.clientHeight,
      });
      draw(viewRef.current, settle);
    };
    const fromCentre = (p: { clientX: number; clientY: number }): Point => {
      const r = stage.getBoundingClientRect();
      return {
        x: p.clientX - r.left - r.width / 2,
        y: p.clientY - r.top - r.height / 2,
      };
    };
    // Only a picture zooms, not the "couldn't load" note in its place.
    const zoomable = () => !!layerRef.current?.querySelector("img");

    let drag: Drag | null = null;
    let tap: (Point & { at: number }) | null = null;

    const detachPinch = attachPinchZoom(stage, {
      onPinch: (factor, mid, pan) => {
        if (!zoomable()) return;
        // About where the fingers were, then along with them.
        const was = {
          clientX: mid.clientX - pan.dx,
          clientY: mid.clientY - pan.dy,
        };
        const next = zoomAbout(viewRef.current, factor, fromCentre(was));
        show({ ...next, x: next.x + pan.dx, y: next.y + pan.dy });
      },
    });

    const begin = (t: Touch) => {
      const p = { x: t.clientX, y: t.clientY };
      drag = { start: p, last: p, at: performance.now(), axis: null };
    };
    const onStart = (e: TouchEvent) => {
      if ((e.target as Element).closest("button, a")) return;
      if (e.touches.length === 1) {
        begin(e.touches[0]);
        return;
      }
      // A second finger: whatever the first was dragging goes back.
      if (drag) draw(viewRef.current);
      drag = null;
      tap = null;
    };
    const onMove = (e: TouchEvent) => {
      if (!drag || e.touches.length !== 1) return;
      const p = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      const dx = p.x - drag.start.x;
      const dy = p.y - drag.start.y;
      if (!drag.axis) {
        if (Math.hypot(dx, dy) < TAP_SLOP_PX) return;
        drag.axis =
          viewRef.current.scale > 1
            ? "pan"
            : Math.abs(dx) > Math.abs(dy)
              ? "x"
              : "y";
      }
      e.preventDefault();
      if (drag.axis === "pan") {
        const v = viewRef.current;
        show({ ...v, x: v.x + p.x - drag.last.x, y: v.y + p.y - drag.last.y });
      } else if (drag.axis === "x") {
        // Nothing on that side: the picture gives a little, no more.
        const open = dx > 0 ? latest.current.hasPrevious : latest.current.hasNext;
        draw({ scale: 1, x: open ? dx : dx / 4, y: 0 });
      } else {
        draw({ scale: 1, x: 0, y: Math.max(0, dy) });
      }
      drag.last = p;
    };
    const onEnd = (e: TouchEvent) => {
      // One finger left of a pinch carries on as a pan.
      if (e.touches.length === 1) {
        begin(e.touches[0]);
        return;
      }
      const ended = drag;
      drag = null;
      if (!ended || e.touches.length > 0) return;
      const now = performance.now();
      if (!ended.axis) {
        const again =
          tap &&
          now - tap.at < DOUBLE_TAP_MS &&
          Math.hypot(tap.x - ended.last.x, tap.y - ended.last.y) < DOUBLE_TAP_PX;
        if (again && zoomable()) {
          tap = null;
          e.preventDefault();
          const at = { clientX: ended.last.x, clientY: ended.last.y };
          show(toggleZoom(viewRef.current, fromCentre(at)), true);
        } else {
          tap = { ...ended.last, at: now };
        }
        return;
      }
      tap = null;
      if (ended.axis === "pan") return;
      const { onStep, onClose, hasPrevious, hasNext } = latest.current;
      const dx = ended.axis === "x" ? ended.last.x - ended.start.x : 0;
      const dy = ended.axis === "y" ? ended.last.y - ended.start.y : 0;
      const swipe = swipeOf(dx, dy, now - ended.at);
      if (swipe === "close") {
        onClose();
      } else if (swipe === "next" && hasNext) {
        swiped.current = 1;
        onStep(1);
      } else if (swipe === "previous" && hasPrevious) {
        swiped.current = -1;
        onStep(-1);
      } else {
        draw(FIT, true);
      }
    };
    const onCancel = () => {
      drag = null;
      tap = null;
      draw(viewRef.current, true);
    };

    stage.addEventListener("touchstart", onStart, { passive: true });
    stage.addEventListener("touchmove", onMove, { passive: false });
    stage.addEventListener("touchend", onEnd, { passive: false });
    stage.addEventListener("touchcancel", onCancel);
    // A turned device has other edges to stop at.
    const resized =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => show(viewRef.current));
    resized?.observe(stage);
    return () => {
      detachPinch();
      resized?.disconnect();
      stage.removeEventListener("touchstart", onStart);
      stage.removeEventListener("touchmove", onMove);
      stage.removeEventListener("touchend", onEnd);
      stage.removeEventListener("touchcancel", onCancel);
    };
  }, [stage]);

  // The buttons and arrow keys step without a slide.
  const { delta } = entered.current;
  return (
    <div
      ref={setStage}
      data-photo-stage=""
      className="relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden bg-muted p-4"
    >
      <div
        key={itemKey}
        ref={layerRef}
        className={cn(
          "flex h-full w-full items-center justify-center",
          delta !== 0 && "animate-in fade-in-0 duration-200",
          delta === 1 && "slide-in-from-right",
          delta === -1 && "slide-in-from-left",
        )}
      >
        {children}
      </div>
      {controls}
    </div>
  );
}
