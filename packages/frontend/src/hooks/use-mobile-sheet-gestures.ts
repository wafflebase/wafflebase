import type { Spreadsheet } from "@wafflebase/sheets";
import { inRange } from "@wafflebase/sheets";
import { useEffect, type RefObject } from "react";
import { useIsMobile } from "@/hooks/use-mobile";
import type { ZoomController } from "@/app/shared/zoom/zoom-controller";
import { pinchSheet } from "@/app/spreadsheet/sheet-zoom";

const PanThresholdPx = 8;
const DoubleTapDelayMs = 280;
const DoubleTapDistancePx = 24;
const LongPressDelayMs = 500;
const LongPressTolerancePx = 10;
const InertiaFriction = 0.95;
const InertiaMinVelocity = 0.5;
const InertiaMaxVelocity = 60;
const VelocitySampleCount = 4;

interface UseMobileSheetGesturesOptions {
  containerRef: RefObject<HTMLDivElement | null>;
  sheetRef: RefObject<Spreadsheet | undefined>;
  /**
   * The document's zoom controller. A pinch reports through it (source
   * `pinch`) so the toolbar, the readout and persistence follow; grids
   * without one (datasource, lakehouse) just zoom.
   */
  zoomController?: ZoomController | null;
  enabled?: boolean;
}

/**
 * Adds touch gestures for mobile spreadsheets:
 * - one-finger drag to pan the grid
 * - two-finger pinch to zoom about the pinch midpoint, panning with it
 * - double-tap to enter cell edit mode
 * - long-press to trigger a context action (e.g. clipboard menu)
 */
export function useMobileSheetGestures({
  containerRef,
  sheetRef,
  zoomController,
  enabled = true,
}: UseMobileSheetGesturesOptions): void {
  const isMobile = useIsMobile();

  useEffect(() => {
    const container = containerRef.current;
    if (!enabled || !isMobile || !container) {
      return;
    }

    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let panning = false;
    let hadMultiTouch = false;

    let lastTapAt = 0;
    let lastTapX = 0;
    let lastTapY = 0;

    let longPressTimer: ReturnType<typeof setTimeout> | null = null;
    let longPressFired = false;

    const velocitySamples: Array<{ vx: number; vy: number; t: number }> = [];
    let inertiaFrame: number | null = null;

    // Mobile selection handle drag state
    let handleDragging = false;

    // Pinch-to-zoom state: the previous two-finger sample, so each move
    // zooms by its incremental spread about the current midpoint.
    let pinching = false;
    let pinchLast = { dist: 0, x: 0, y: 0 };
    const pinchSample = (touches: TouchList) => {
      const a = touches[0];
      const b = touches[1];
      return {
        dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        x: (a.clientX + b.clientX) / 2,
        y: (a.clientY + b.clientY) / 2,
      };
    };

    const cancelInertia = () => {
      if (inertiaFrame !== null) {
        cancelAnimationFrame(inertiaFrame);
        inertiaFrame = null;
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      cancelInertia();
      velocitySamples.length = 0;

      if (e.touches.length === 2) {
        hadMultiTouch = true;
        panning = false;
        pinching = true;
        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
        pinchLast = pinchSample(e.touches);
        return;
      }

      if (e.touches.length !== 1) {
        hadMultiTouch = e.touches.length > 1;
        panning = false;
        pinching = false;
        if (longPressTimer) {
          clearTimeout(longPressTimer);
          longPressTimer = null;
        }
        return;
      }

      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = touch.clientX;
      lastY = touch.clientY;
      longPressFired = false;

      // Detect tap on mobile selection handle — start drag and skip other gestures
      const handleHit = sheetRef.current?.detectMobileSelectionHandle(startX, startY);
      if (handleHit) {
        handleDragging = true;
        sheetRef.current?.startMobileHandleDrag(handleHit);
        return;
      }

      // Detect tap on row/column header and select immediately
      const headerHit = sheetRef.current?.headerHitTest(startX, startY);
      if (headerHit) {
        if (headerHit.axis === 'row') {
          sheetRef.current?.selectRow(headerHit.index);
        } else {
          sheetRef.current?.selectColumn(headerHit.index);
        }
      }

      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        longPressFired = true;

        // If long-press is on a cell (not a header), select it if outside
        // the current selection so the context menu acts on the right cell.
        if (!headerHit && sheetRef.current) {
          const ref = sheetRef.current.cellRefFromPoint(startX, startY);
          const currentRange = sheetRef.current.getSelectionRangeOrActiveCell();
          if (!currentRange || !inRange(ref, currentRange)) {
            sheetRef.current.selectStart(ref);
          }
        }

        container.dispatchEvent(
          new MouseEvent("contextmenu", {
            clientX: startX,
            clientY: startY,
            bubbles: true,
            cancelable: true,
          }),
        );
      }, LongPressDelayMs);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (handleDragging) return;

      if (e.touches.length === 2 && pinching) {
        e.preventDefault();
        const sheet = sheetRef.current;
        const next = pinchSample(e.touches);
        const prev = pinchLast;
        pinchLast = next;
        if (!sheet || !(prev.dist > 0) || !(next.dist > 0)) return;
        pinchSheet(
          sheet,
          zoomController,
          next.dist / prev.dist,
          { clientX: next.x, clientY: next.y },
          { dx: next.x - prev.x, dy: next.y - prev.y },
        );
        return;
      }

      if (e.touches.length !== 1) {
        hadMultiTouch = hadMultiTouch || e.touches.length > 1;
        return;
      }

      const touch = e.touches[0];
      const deltaX = touch.clientX - lastX;
      const deltaY = touch.clientY - lastY;

      const now = Date.now();
      velocitySamples.push({ vx: deltaX, vy: deltaY, t: now });
      if (velocitySamples.length > VelocitySampleCount) {
        velocitySamples.shift();
      }

      const movedDistance = Math.hypot(
        touch.clientX - startX,
        touch.clientY - startY,
      );

      if (longPressTimer && movedDistance >= LongPressTolerancePx) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }

      if (!panning && movedDistance >= PanThresholdPx) {
        panning = true;
      }

      if (panning) {
        e.preventDefault();
        const zoom = sheetRef.current?.getZoom() ?? 1;
        sheetRef.current?.panBy(-deltaX / zoom, -deltaY / zoom);
      }

      lastX = touch.clientX;
      lastY = touch.clientY;
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (handleDragging) {
        handleDragging = false;
        return;
      }

      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }

      if (e.touches.length > 0) {
        return;
      }

      // Prevent synthesized mousedown after long-press so it doesn't
      // change the selection and dismiss the context menu.
      if (longPressFired) {
        longPressFired = false;
        e.preventDefault();
        return;
      }

      if (hadMultiTouch) {
        hadMultiTouch = false;
        panning = false;
        pinching = false;
        return;
      }

      // Prevent synthesized mousedown when a header was tapped — the
      // gesture hook already called selectRow/selectColumn directly.
      const headerHit = sheetRef.current?.headerHitTest(startX, startY);
      if (headerHit && !panning) {
        e.preventDefault();
        lastTapAt = 0;
        return;
      }

      if (panning) {
        panning = false;

        // Compute average velocity from recent samples (skip first
        // sample's delta — it predates the first timestamp).
        if (velocitySamples.length >= 2) {
          const first = velocitySamples[0];
          const last = velocitySamples[velocitySamples.length - 1];
          const dt = last.t - first.t;
          if (dt > 0) {
            let totalDx = 0;
            let totalDy = 0;
            for (let i = 1; i < velocitySamples.length; i++) {
              totalDx += velocitySamples[i].vx;
              totalDy += velocitySamples[i].vy;
            }
            // Convert accumulated px over dt ms → px per 16ms frame
            let vx = (totalDx / dt) * 16;
            let vy = (totalDy / dt) * 16;

            // Cap maximum velocity to prevent jarring jumps
            const speed = Math.hypot(vx, vy);
            if (speed > InertiaMaxVelocity) {
              const scale = InertiaMaxVelocity / speed;
              vx *= scale;
              vy *= scale;
            }

            if (speed >= InertiaMinVelocity) {
              const step = () => {
                vx *= InertiaFriction;
                vy *= InertiaFriction;
                if (Math.hypot(vx, vy) < InertiaMinVelocity) {
                  inertiaFrame = null;
                  return;
                }
                const z = sheetRef.current?.getZoom() ?? 1;
                sheetRef.current?.panBy(-vx / z, -vy / z);
                inertiaFrame = requestAnimationFrame(step);
              };
              inertiaFrame = requestAnimationFrame(step);
            }
          }
        }
        return;
      }

      const now = Date.now();
      const tapDistance = Math.hypot(lastX - lastTapX, lastY - lastTapY);
      if (
        lastTapAt !== 0 &&
        now - lastTapAt <= DoubleTapDelayMs &&
        tapDistance <= DoubleTapDistancePx
      ) {
        // Prevent the browser from synthesizing mousedown/dblclick after
        // this touch sequence — those synthesized events would trigger the
        // Worksheet's inline cell editor and a selection change that
        // immediately dismisses the MobileEditPanel.
        e.preventDefault();

        // On iOS Chrome, preventDefault on touchend does not reliably
        // suppress synthesized mouse events.  Install a one-shot capture-
        // phase mousedown listener that swallows the next mousedown before
        // it can reach the worksheet and trigger a selectionChange.
        const swallowMouseDown = (me: MouseEvent) => {
          me.preventDefault();
          me.stopImmediatePropagation();
        };
        container.addEventListener('mousedown', swallowMouseDown, {
          capture: true,
          once: true,
        });
        // Safety: remove the listener after 1s in case no mousedown fires.
        setTimeout(() => {
          container.removeEventListener('mousedown', swallowMouseDown, {
            capture: true,
          });
        }, 1000);

        sheetRef.current?.handleMobileDoubleTap(lastX, lastY);
        lastTapAt = 0;
        return;
      }

      lastTapAt = now;
      lastTapX = lastX;
      lastTapY = lastY;
    };

    const onTouchCancel = () => {
      cancelInertia();
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
      panning = false;
      hadMultiTouch = false;
      pinching = false;
      longPressFired = false;
      handleDragging = false;
    };

    // This hook owns one-finger pan and two-finger pinch on the grid, so the
    // browser must own neither. The viewport no longer sets
    // `user-scalable=no` (WCAG 1.4.4), which used to be what stopped a pinch
    // on the grid from zooming the whole page underneath the sheet's own
    // zoom; `touch-action: none` declares that ownership up front instead of
    // relying on every `touchmove` arriving cancelable. Scoped to the mobile
    // mount — on a tablet the hook is off and the grid's native touch scroll
    // (and `manipulation` from the host) is the only way to move it.
    const previousTouchAction = container.style.touchAction;
    container.style.touchAction = "none";

    container.addEventListener("touchstart", onTouchStart, { passive: true });
    container.addEventListener("touchmove", onTouchMove, { passive: false });
    container.addEventListener("touchend", onTouchEnd, { passive: false });
    container.addEventListener("touchcancel", onTouchCancel, { passive: true });

    return () => {
      cancelInertia();
      if (longPressTimer) clearTimeout(longPressTimer);
      container.removeEventListener("touchstart", onTouchStart);
      container.removeEventListener("touchmove", onTouchMove);
      container.removeEventListener("touchend", onTouchEnd);
      container.removeEventListener("touchcancel", onTouchCancel);
      container.style.touchAction = previousTouchAction;
    };
  }, [containerRef, enabled, isMobile, sheetRef, zoomController]);
}
