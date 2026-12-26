import type { Spreadsheet } from "@wafflebase/sheets";
import { inRange } from "@wafflebase/sheets";
import { useEffect, type RefObject } from "react";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCoarsePointer } from "@/hooks/use-coarse-pointer";
import type { ZoomController } from "@/app/shared/zoom/zoom-controller";
import { pinchSheet } from "@/app/spreadsheet/sheet-zoom";

const PanThresholdPx = 8;
const DoubleTapDelayMs = 280;
const DoubleTapDistancePx = 24;
const LongPressDelayMs = 500;
const LongPressTolerancePx = 10;
/**
 * How long after a hold's lift its native `contextmenu` may still arrive.
 * Android sends it while the finger rests; desktop Chrome on a touch screen
 * sends it on the lift.
 */
const NativeMenuGraceMs = 600;
const InertiaFriction = 0.95;
const InertiaMinVelocity = 0.5;
const InertiaMaxVelocity = 60;
const VelocitySampleCount = 4;

/**
 * Marks a floating object (chart, image, shape) that a swipe pans the grid
 * through rather than moving (and, on a phone, a pinch zooms it). Set on
 * every object except the selected, movable one, which a drag moves instead.
 */
export const SHEET_PAN_THROUGH_ATTR = "data-sheet-pan-through";

interface UseMobileSheetGesturesOptions {
  containerRef: RefObject<HTMLDivElement | null>;
  /**
   * The element that holds both the grid and its object layers. The layers
   * are siblings of the grid container, so a touch that starts on a chart
   * never reaches the container; listening here lets it pan the grid.
   * Defaults to the container.
   */
  surfaceRef?: RefObject<HTMLElement | null>;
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
 * - tap on a row/column header to select it
 * - double-tap to enter cell edit mode
 * - long-press to select what is under the finger and open the context menu
 *
 * On a tablet (coarse pointer, wide viewport) the grid scrolls natively, so
 * only the long-press runs: it is the one path that opens the menu on any
 * touch screen, with a 10px slop and the hit-test of the point. A swipe that
 * starts on an object is still panned here: the object layers are siblings
 * of the grid's scroller, so a native scroll begun on one never reaches it.
 */
export function useMobileSheetGestures({
  containerRef,
  surfaceRef,
  sheetRef,
  zoomController,
  enabled = true,
}: UseMobileSheetGesturesOptions): void {
  const isMobile = useIsMobile();
  const coarse = useCoarsePointer();

  useEffect(() => {
    const container = containerRef.current;
    if (!enabled || !container || (!isMobile && !coarse)) {
      return;
    }
    // Phone: this hook owns every touch. Tablet: long-press, and the pan of
    // a swipe that starts on an object.
    const phone = isMobile;
    const surface = surfaceRef?.current ?? container;

    // What the current touch sequence started on: the grid, a pan-through
    // object (pan and pinch only), or something else on the surface (a
    // panel, the find bar) that this hook leaves alone.
    let gesture: "none" | "grid" | "object" = "none";
    const classify = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return "none";
      // The open cell editor (and any field over the grid) owns its own
      // touches: a hold there places the caret or selects text natively,
      // never moves the cell selection or opens the cell menu.
      if (target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')) {
        return "none";
      }
      if (container.contains(target)) return "grid";
      if (target.closest(`[${SHEET_PAN_THROUGH_ATTR}]`)) {
        return "object";
      }
      return "none";
    };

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
    let nativeMenuGraceUntil = 0;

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

    const clearLongPress = () => {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    // Select what the finger rests on, then open the menu through the one
    // `contextmenu` the trigger hears. The menu's own hit-test runs on it
    // too; selecting here first keeps grids without that menu consistent.
    const fireLongPress = () => {
      longPressTimer = null;
      longPressFired = true;
      const sheet = sheetRef.current;
      if (sheet) {
        const headerHit = sheet.headerHitTest(startX, startY);
        if (headerHit) {
          const sel = sheet.getSelectedIndices();
          const within =
            sel &&
            sel.axis === headerHit.axis &&
            headerHit.index >= sel.from &&
            headerHit.index <= sel.to;
          if (!within) {
            if (headerHit.axis === "row") sheet.selectRow(headerHit.index);
            else sheet.selectColumn(headerHit.index);
          }
        } else {
          const ref = sheet.cellRefFromPoint(startX, startY);
          const currentRange = sheet.getSelectionRangeOrActiveCell();
          // The selection border reaches into the neighbouring cell, so a
          // hold on it keeps the selection rather than moving to `ref`.
          if (
            !currentRange ||
            (!inRange(ref, currentRange) &&
              !sheet.isOnSelectionEdge(startX, startY))
          ) {
            sheet.selectStart(ref);
          }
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
    };

    const onTouchStart = (e: TouchEvent) => {
      if (gesture === "none") gesture = classify(e.target);
      if (gesture === "none") return;
      cancelInertia();
      velocitySamples.length = 0;

      if (e.touches.length === 2 && phone) {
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
        clearLongPress();
        return;
      }

      // A new gesture starts clean: a hold that opened the menu returns
      // early on lift, so a pan it turned into could otherwise leave
      // `panning` set and swallow the next header tap.
      panning = false;
      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = touch.clientX;
      lastY = touch.clientY;
      longPressFired = false;

      // An object only pans and pinches the grid: no menu, no edit.
      if (gesture === "object") return;

      // Detect tap on mobile selection handle — start drag and skip other gestures
      const handleHit = sheetRef.current?.detectMobileSelectionHandle(startX, startY);
      if (handleHit) {
        handleDragging = true;
        sheetRef.current?.startMobileHandleDrag(handleHit, startX, startY);
        return;
      }

      // A header is selected on lift (`onTouchEnd`), not here, so a thumb
      // scrolling down the row-number strip does not select rows.
      longPressTimer = setTimeout(fireLongPress, LongPressDelayMs);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (gesture === "none" || handleDragging) return;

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
      const movedDistance = Math.hypot(
        touch.clientX - startX,
        touch.clientY - startY,
      );
      if (longPressTimer && movedDistance >= LongPressTolerancePx) {
        clearLongPress();
      }
      // A tablet scrolls the grid natively; only the hold and an object's
      // pan-through are this hook's.
      if (!phone && gesture !== "object") return;

      const deltaX = touch.clientX - lastX;
      const deltaY = touch.clientY - lastY;

      const now = Date.now();
      velocitySamples.push({ vx: deltaX, vy: deltaY, t: now });
      if (velocitySamples.length > VelocitySampleCount) {
        velocitySamples.shift();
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
      if (gesture === "none") return;
      if (handleDragging) {
        handleDragging = false;
        if (e.touches.length === 0) gesture = "none";
        return;
      }

      clearLongPress();

      if (e.touches.length > 0) {
        return;
      }
      const startedOn = gesture;
      gesture = "none";

      // Prevent synthesized mousedown after long-press so it doesn't
      // change the selection and dismiss the context menu.
      if (longPressFired) {
        longPressFired = false;
        nativeMenuGraceUntil = Date.now() + NativeMenuGraceMs;
        e.preventDefault();
        return;
      }

      if (!phone && startedOn !== "object") return;

      if (hadMultiTouch) {
        hadMultiTouch = false;
        panning = false;
        pinching = false;
        return;
      }

      // A header tap selects on lift; the synthesized mousedown is
      // suppressed so the worksheet does not handle it a second time.
      const headerHit =
        startedOn === "grid" && !panning
          ? sheetRef.current?.headerHitTest(startX, startY)
          : null;
      if (headerHit) {
        if (sheetRef.current?.offerReference(startX, startY)) {
          // A formula being edited took the whole row or column.
        } else if (headerHit.axis === "row") {
          sheetRef.current?.selectRow(headerHit.index);
        } else {
          sheetRef.current?.selectColumn(headerHit.index);
        }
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

      // A tap on an object is the object's own click (it selects it).
      if (startedOn === "object") return;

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
      clearLongPress();
      gesture = "none";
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
    // relying on every `touchmove` arriving cancelable. Scoped to the phone
    // mount — on a tablet the grid's native touch scroll (and
    // `manipulation` from the host) is the only way to move it.
    const previousTouchAction = container.style.touchAction;
    if (phone) container.style.touchAction = "none";

    // The browser fires its own trusted `contextmenu` for a held finger,
    // near the timer's moment or on the lift, and the menu trigger would
    // open on both. The timer owns the menu: the native one is swallowed
    // before it bubbles to the trigger, and fires the hold now if the timer
    // has not. It is caught on the document, because once the menu opens
    // under the finger the native event lands on the menu, not the grid. A
    // mouse right-click (no touch around it) passes untouched.
    const onNativeContextMenu = (e: MouseEvent) => {
      if (!e.isTrusted) return;
      if (gesture !== "grid" && Date.now() >= nativeMenuGraceUntil) return;
      e.preventDefault();
      e.stopPropagation();
      if (longPressTimer && !longPressFired) {
        clearTimeout(longPressTimer);
        fireLongPress();
      }
    };

    surface.addEventListener("touchstart", onTouchStart, { passive: true });
    surface.addEventListener("touchmove", onTouchMove, { passive: false });
    surface.addEventListener("touchend", onTouchEnd, { passive: false });
    surface.addEventListener("touchcancel", onTouchCancel, { passive: true });
    document.addEventListener("contextmenu", onNativeContextMenu, true);

    return () => {
      cancelInertia();
      if (longPressTimer) clearTimeout(longPressTimer);
      surface.removeEventListener("touchstart", onTouchStart);
      surface.removeEventListener("touchmove", onTouchMove);
      surface.removeEventListener("touchend", onTouchEnd);
      surface.removeEventListener("touchcancel", onTouchCancel);
      document.removeEventListener("contextmenu", onNativeContextMenu, true);
      container.style.touchAction = previousTouchAction;
    };
  }, [
    containerRef,
    surfaceRef,
    enabled,
    isMobile,
    coarse,
    sheetRef,
    zoomController,
  ]);
}
