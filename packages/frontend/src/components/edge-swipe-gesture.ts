/**
 * A one-finger drag in from the screen's left edge, as iOS apps read "go
 * back". Kept apart from React so the rules can be tested as events.
 *
 * It listens on `window` in the capture phase, ahead of the editors' own
 * touch and pointer handlers. Until the drag's direction is known the moves
 * are held from them, so none of them starts a scroll or a marquee; once it
 * is a swipe, the gesture they saw begin is cancelled and the rest is kept.
 * Anything else (a tap, a vertical scroll, a second finger) passes through.
 */

/** How far in from the left edge a swipe may start. */
const EDGE_PX = 20;
/** Travel after which the direction decides what the drag is. */
const DECIDE_PX = 6;
/** Travel that goes back on release, however slow; a fifth more on tablets. */
const COMMIT_PX = 110;
/** A flick goes back after less travel. */
const FLICK_PX = 32;
const FLICK_PX_PER_MS = 0.45;
/** Velocity is read over the last moves only, so a pause cancels a flick. */
const VELOCITY_WINDOW_MS = 80;

export interface EdgeSwipeHandlers {
  /** Asked as the finger lands; false leaves the whole gesture alone. */
  canStart: () => boolean;
  /** The swipe's travel in px, and whether letting go now would go back. */
  onMove: (dx: number, y: number, armed: boolean) => void;
  /** The swipe ended; `back` says whether it went far enough. */
  onEnd: (back: boolean) => void;
}

type Phase = "idle" | "undecided" | "swiping" | "spent";

export function installEdgeSwipe(handlers: EdgeSwipeHandlers): () => void {
  let phase: Phase = "idle";
  let startX = 0;
  let startY = 0;
  let dx = 0;
  let target: EventTarget | null = null;
  let touch: Touch | null = null;
  let pointer: PointerEvent | null = null;
  let samples: Array<{ x: number; t: number }> = [];
  // The cancels this module sends the editors pass its own listeners first.
  let cancelling = false;

  const swallow = (e: Event) => {
    e.stopImmediatePropagation();
    if (e.type !== "pointermove" && e.cancelable) e.preventDefault();
  };

  const cancelUnderlying = () => {
    cancelling = true;
    try {
      if (pointer) {
        target?.dispatchEvent(
          new PointerEvent("pointercancel", {
            bubbles: true,
            composed: true,
            pointerId: pointer.pointerId,
            pointerType: pointer.pointerType,
            isPrimary: pointer.isPrimary,
            clientX: startX,
            clientY: startY,
          }),
        );
      }
      // A plain event: not every WebKit lets a page construct a `TouchEvent`.
      const cancel = new Event("touchcancel", { bubbles: true, composed: true });
      Object.defineProperties(cancel, {
        touches: { value: [] },
        targetTouches: { value: [] },
        changedTouches: { value: touch ? [touch] : [] },
      });
      target?.dispatchEvent(cancel);
    } finally {
      cancelling = false;
    }
  };

  const velocity = (now: number) => {
    const recent = samples.filter((s) => now - s.t <= VELOCITY_WINDOW_MS);
    if (recent.length < 2) return 0;
    const first = recent[0];
    const last = recent[recent.length - 1];
    return (last.x - first.x) / Math.max(1, last.t - first.t);
  };

  const commits = (now: number) => {
    const v = velocity(now);
    const far = window.innerWidth >= 640 ? COMMIT_PX * 1.2 : COMMIT_PX;
    if (dx >= far) return v > -FLICK_PX_PER_MS;
    return dx >= FLICK_PX && v >= FLICK_PX_PER_MS;
  };

  /** Feeds one position; returns whether the event is kept from the page. */
  const move = (x: number, y: number, now: number): boolean => {
    dx = x - startX;
    const dy = y - startY;
    if (phase === "undecided") {
      if (Math.hypot(dx, dy) < DECIDE_PX) return true;
      if (dx <= 0 || Math.abs(dy) * 1.5 > dx) {
        phase = "idle";
        return false;
      }
      phase = "swiping";
      cancelUnderlying();
    }
    samples.push({ x, t: now });
    if (samples.length > 12) samples.shift();
    handlers.onMove(Math.max(0, dx), y, commits(now));
    return true;
  };

  const onPointerDown = (e: PointerEvent) => {
    // The first finger's only: a second one never starts a swipe.
    if (e.pointerType === "touch" && e.isPrimary) pointer = e;
  };

  const onTouchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1) {
      if (phase === "undecided") phase = "idle";
      else if (phase === "swiping") {
        phase = "spent";
        handlers.onEnd(false);
      }
      if (phase === "spent") swallow(e);
      return;
    }
    phase = "idle";
    const t = e.touches[0];
    // A pencil at the edge is drawing.
    const stylus = (t as Touch & { touchType?: string }).touchType === "stylus";
    if (stylus || t.clientX > EDGE_PX || !handlers.canStart()) return;
    phase = "undecided";
    startX = t.clientX;
    startY = t.clientY;
    dx = 0;
    target = e.target;
    touch = t;
    samples = [{ x: startX, t: e.timeStamp }];
  };

  const onPointerMove = (e: PointerEvent) => {
    if (phase === "idle" || e.pointerId !== pointer?.pointerId) return;
    if (phase === "spent" || move(e.clientX, e.clientY, e.timeStamp)) {
      swallow(e);
    }
  };

  const onTouchMove = (e: TouchEvent) => {
    if (phase === "idle") return;
    const t = e.touches[0];
    if (phase !== "spent" && !move(t.clientX, t.clientY, e.timeStamp)) return;
    // Undecided, the browser may still turn it into a native scroll.
    if ((phase as Phase) === "undecided") e.stopImmediatePropagation();
    else swallow(e);
  };

  const onPointerEnd = (e: PointerEvent) => {
    if (cancelling || e.pointerId !== pointer?.pointerId) return;
    if (phase === "swiping" || phase === "spent") e.stopImmediatePropagation();
  };

  const onTouchEnd = (e: TouchEvent) => {
    if (cancelling || phase === "idle") return;
    if (phase === "undecided") {
      phase = "idle";
      return;
    }
    swallow(e);
    if (phase === "swiping") {
      phase = "spent";
      handlers.onEnd(e.type === "touchend" && commits(e.timeStamp));
    }
    if (e.touches.length === 0) phase = "idle";
  };

  const capture = { capture: true } as const;
  const active = { capture: true, passive: false } as const;
  window.addEventListener("pointerdown", onPointerDown, capture);
  window.addEventListener("pointermove", onPointerMove, capture);
  window.addEventListener("pointerup", onPointerEnd, capture);
  window.addEventListener("pointercancel", onPointerEnd, capture);
  window.addEventListener("touchstart", onTouchStart, active);
  window.addEventListener("touchmove", onTouchMove, active);
  window.addEventListener("touchend", onTouchEnd, active);
  window.addEventListener("touchcancel", onTouchEnd, active);
  return () => {
    window.removeEventListener("pointerdown", onPointerDown, capture);
    window.removeEventListener("pointermove", onPointerMove, capture);
    window.removeEventListener("pointerup", onPointerEnd, capture);
    window.removeEventListener("pointercancel", onPointerEnd, capture);
    window.removeEventListener("touchstart", onTouchStart, capture);
    window.removeEventListener("touchmove", onTouchMove, capture);
    window.removeEventListener("touchend", onTouchEnd, capture);
    window.removeEventListener("touchcancel", onTouchEnd, capture);
  };
}

/**
 * Whether something modal, a side panel in its bottom-sheet form
 * (`SIDE_PANEL_CLASS`), or a layer marked `data-covers-screen` (a slideshow,
 * the phone's cell editor, the function browser) is over the screen. A swipe
 * there does nothing: going back under it would leave a screen the user is not
 * looking at.
 */
export function overlayOpen(): boolean {
  if (
    document.querySelector(
      ':is([role="dialog"], [role="alertdialog"], [role="menu"]):not([data-state="closed"]), [role="listbox"][data-state="open"]',
    )
  ) {
    return true;
  }
  for (const el of document.querySelectorAll("[data-covers-screen]")) {
    if (getComputedStyle(el).display !== "none") return true;
  }
  return [...document.querySelectorAll(".max-dock\\:fixed")].some(
    (el) => getComputedStyle(el).position === "fixed",
  );
}
