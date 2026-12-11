import { afterEach, describe, expect, it, vi } from "vitest";
import { FIT_ZOOM } from "@/app/shared/zoom/zoom-controller";
import { SLIDE_WIDTH } from "@wafflebase/slides";
import { createSlidesZoomController } from "./slides-zoom";
import {
  attachDoubleTap,
  attachEditorTouchGuard,
  attachSlidesZoomInput,
  pinchZoomTarget,
  wheelZoomTarget,
  zoomSlidesAt,
  type SlidesZoomSurface,
} from "./slides-zoom-input";

afterEach(() => {
  document.body.replaceChildren();
});

/**
 * A scrolled slide laid out like the real hosts: the slide sits at
 * `origin - scroll`, sized `SLIDE_WIDTH × zoom` (or the fit width at Fit),
 * and a zoom change relayouts synchronously through `subscribe`.
 */
function fakeSurface(
  controller: ReturnType<typeof createSlidesZoomController>,
  { fitW = 960, originX = 100, originY = 50 } = {},
) {
  controller.setFitScale(fitW / SLIDE_WIDTH);
  const scroller = { scrollLeft: 0, scrollTop: 0 } as HTMLElement;
  const width = () => {
    const z = controller.get();
    return z === FIT_ZOOM ? fitW : SLIDE_WIDTH * z;
  };
  const surface: SlidesZoomSurface = {
    scroller,
    slideRect: () => ({
      left: originX - scroller.scrollLeft,
      top: originY - scroller.scrollTop,
      width: width(),
      height: (width() * 9) / 16,
    }),
  };
  return { scroller, surface };
}

/** The slide-logical point under a client point. */
function logicalAt(surface: SlidesZoomSurface, x: number, y: number) {
  const r = surface.slideRect();
  return {
    x: ((x - r.left) / r.width) * SLIDE_WIDTH,
    y: ((y - r.top) / r.height) * 1080,
  };
}

describe("wheelZoomTarget", () => {
  it("multiplies the effective scale, Fit included, and clamps to the range", () => {
    const c = createSlidesZoomController();
    c.setFitScale(0.5);
    expect(wheelZoomTarget(c, 1.1)).toBeCloseTo(0.55);
    c.set(4);
    expect(wheelZoomTarget(c, 2)).toBe(4);
  });
});

describe("pinchZoomTarget", () => {
  it("zooms in from Fit to an absolute scale", () => {
    const c = createSlidesZoomController();
    c.setFitScale(0.5);
    expect(pinchZoomTarget(c, 1.2)).toBeCloseTo(0.6);
  });

  // Pinching out past the fit scale lands on Fit, as a photo viewer does,
  // so a touch user always has a gesture back to the whole slide.
  it("snaps to Fit when pinching below the fit scale", () => {
    const c = createSlidesZoomController();
    c.setFitScale(0.5);
    c.set(0.52);
    expect(pinchZoomTarget(c, 0.9)).toBe(FIT_ZOOM);
    c.set(FIT_ZOOM);
    expect(pinchZoomTarget(c, 0.9)).toBe(FIT_ZOOM);
  });

  // A phone's Fit (~20%) sits below the desktop 25% floor: the clamp would
  // otherwise hold the deck at 25% and never let the pinch reach Fit.
  it("snaps to Fit when the range floor stops the pinch above the fit scale", () => {
    const c = createSlidesZoomController();
    c.setFitScale(0.2);
    c.set(0.25);
    expect(pinchZoomTarget(c, 0.95)).toBe(FIT_ZOOM);
  });

  // ...but never zooms IN to Fit when Fit is bigger than the current scale.
  it("keeps zooming out below Fit when Fit is the larger view", () => {
    const c = createSlidesZoomController();
    c.setFitScale(0.5);
    c.set(0.3);
    expect(pinchZoomTarget(c, 0.9)).toBeCloseTo(0.27);
  });
});

describe("zoomSlidesAt", () => {
  it("keeps the slide point under the anchor in place", () => {
    const c = createSlidesZoomController();
    const { surface, scroller } = fakeSurface(c);
    const anchor = { clientX: 400, clientY: 300 };
    const before = logicalAt(surface, anchor.clientX, anchor.clientY);

    zoomSlidesAt(c, 1.5, anchor, surface, "wheel");

    expect(c.get()).toBe(1.5);
    expect(c.getSource()).toBe("wheel");
    const after = logicalAt(surface, anchor.clientX, anchor.clientY);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(scroller.scrollLeft).toBeGreaterThan(0);
  });

  // The same rule the PDF and image viewers follow (shared zoom-anchor):
  // a pointer in the letterbox gutter beside a centred slide zooms about the
  // nearest edge. Unclamped, the negative fraction scales with the slide and
  // flings it sideways.
  it("zooms about the nearest edge when the pointer is in the gutter", () => {
    const c = createSlidesZoomController();
    const { surface } = fakeSurface(c);
    zoomSlidesAt(c, 1.5, { clientX: 50, clientY: 300 }, surface, "wheel");
    expect(surface.slideRect().left).toBeCloseTo(50);
  });

  it("only sets the zoom when the slide has no size yet", () => {
    const c = createSlidesZoomController();
    const scroller = { scrollLeft: 0, scrollTop: 0 } as HTMLElement;
    zoomSlidesAt(c, 2, { clientX: 5, clientY: 5 }, {
      scroller,
      slideRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
    }, "pinch");
    expect(c.get()).toBe(2);
    expect(scroller.scrollLeft).toBe(0);
  });
});

function wheel(el: Element, init: WheelEventInit) {
  const e = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(e);
  return e;
}

type Pt = [number, number];
/** jsdom has no `Touch` constructor; the kit's listeners only read `touches`. */
function touch(el: Element, type: string, pts: Pt[]) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "touches", {
    value: pts.map(([clientX, clientY]) => ({ clientX, clientY })),
  });
  el.dispatchEvent(e);
  return e;
}

describe("attachSlidesZoomInput", () => {
  it("ctrl+wheel zooms about the cursor and cancels page zoom", () => {
    const c = createSlidesZoomController();
    const { surface } = fakeSurface(c);
    const el = document.createElement("div");
    document.body.appendChild(el);
    attachSlidesZoomInput(el, c, surface);

    const before = logicalAt(surface, 500, 200);
    const e = wheel(el, { ctrlKey: true, deltaY: -10, clientX: 500, clientY: 200 });

    expect(e.defaultPrevented).toBe(true);
    expect(c.get()).toBeGreaterThan(0.5);
    expect(c.getSource()).toBe("wheel");
    const after = logicalAt(surface, 500, 200);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("leaves a plain wheel to scroll", () => {
    const c = createSlidesZoomController();
    const { surface } = fakeSurface(c);
    const el = document.createElement("div");
    attachSlidesZoomInput(el, c, surface);
    const e = wheel(el, { deltaY: -10 });
    expect(e.defaultPrevented).toBe(false);
    expect(c.get()).toBe(FIT_ZOOM);
  });

  it("does not take touches unless pinch is on", () => {
    const c = createSlidesZoomController();
    const { surface } = fakeSurface(c);
    const el = document.createElement("div");
    attachSlidesZoomInput(el, c, surface);
    touch(el, "touchstart", [[0, 0], [100, 0]]);
    const move = touch(el, "touchmove", [[0, 0], [200, 0]]);
    expect(move.defaultPrevented).toBe(false);
    expect(c.get()).toBe(FIT_ZOOM);
  });

  // Two fingers pinch AND pan: the midpoint's travel scrolls the canvas.
  it("pinches about the midpoint and pans with it", () => {
    const c = createSlidesZoomController();
    const { surface, scroller } = fakeSurface(c);
    const el = document.createElement("div");
    const onPinchStart = vi.fn();
    attachSlidesZoomInput(el, c, surface, { pinch: true, onPinchStart });

    touch(el, "touchstart", [[300, 200], [400, 200]]);
    touch(el, "touchmove", [[280, 200], [420, 200]]);
    expect(onPinchStart).toHaveBeenCalledTimes(1);
    expect(c.get()).toBeCloseTo(0.5 * 1.4);
    expect(c.getSource()).toBe("pinch");

    // Same spread, midpoint 30px right: a pure pan.
    const z = c.get();
    const left = scroller.scrollLeft;
    touch(el, "touchmove", [[310, 200], [450, 200]]);
    expect(c.get()).toBeCloseTo(z);
    expect(scroller.scrollLeft).toBeCloseTo(left - 30);
    expect(onPinchStart).toHaveBeenCalledTimes(1);
  });
});

function pointer(target: EventTarget, type: string, init: PointerEventInit) {
  const e = new PointerEvent(type, { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
}

describe("attachEditorTouchGuard", () => {
  // The first finger of a pinch already started an editor gesture (a move
  // drag, a lasso). Suspending cancels it and freezes its moves.
  it("cancels the primary touch and swallows touch moves until every finger lifts", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const guard = attachEditorTouchGuard(el);
    const cancels: number[] = [];
    const moves = vi.fn();
    const onCancel = (e: Event) => cancels.push((e as PointerEvent).pointerId);
    document.addEventListener("pointercancel", onCancel, true);
    document.addEventListener("pointermove", moves, true);

    pointer(el, "pointerdown", { pointerId: 7, pointerType: "touch", isPrimary: true });
    pointer(el, "pointerdown", { pointerId: 8, pointerType: "touch", isPrimary: false });
    guard.suspend();
    expect(cancels).toEqual([7]);

    pointer(el, "pointermove", { pointerId: 7, pointerType: "touch" });
    expect(moves).not.toHaveBeenCalled();

    pointer(el, "pointerup", { pointerId: 8, pointerType: "touch" });
    pointer(el, "pointermove", { pointerId: 7, pointerType: "touch" });
    expect(moves).not.toHaveBeenCalled();

    // The last finger up ends the suspension; the release itself passes.
    pointer(el, "pointerup", { pointerId: 7, pointerType: "touch" });
    pointer(el, "pointerdown", { pointerId: 9, pointerType: "touch", isPrimary: true });
    pointer(el, "pointermove", { pointerId: 9, pointerType: "touch" });
    expect(moves).toHaveBeenCalledTimes(1);

    document.removeEventListener("pointercancel", onCancel, true);
    document.removeEventListener("pointermove", moves, true);
    guard.dispose();
  });

  it("leaves mouse input alone", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const guard = attachEditorTouchGuard(el);
    const moves = vi.fn();
    document.addEventListener("pointermove", moves, true);
    pointer(el, "pointerdown", { pointerId: 1, pointerType: "mouse", isPrimary: true });
    guard.suspend();
    pointer(el, "pointermove", { pointerId: 1, pointerType: "mouse" });
    expect(moves).toHaveBeenCalledTimes(1);
    document.removeEventListener("pointermove", moves, true);
    guard.dispose();
  });
});

describe("attachDoubleTap", () => {
  function tap(el: Element, x: number, y: number, t: number, id = 1) {
    pointer(el, "pointerdown", { pointerId: id, pointerType: "touch", isPrimary: true, clientX: x, clientY: y });
    vi.setSystemTime(t + 50);
    pointer(el, "pointerup", { pointerId: id, pointerType: "touch", isPrimary: true, clientX: x, clientY: y });
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("fires on a second quick tap near the first, at its point", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const el = document.createElement("div");
    const onDoubleTap = vi.fn();
    attachDoubleTap(el, onDoubleTap);
    tap(el, 100, 100, 1000);
    vi.setSystemTime(1200);
    tap(el, 105, 98, 1200);
    expect(onDoubleTap).toHaveBeenCalledWith({ clientX: 105, clientY: 98 });
  });

  it("ignores slow, distant or dragged second taps", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const el = document.createElement("div");
    const onDoubleTap = vi.fn();
    attachDoubleTap(el, onDoubleTap);
    tap(el, 100, 100, 1000);
    vi.setSystemTime(1600);
    tap(el, 100, 100, 1600); // too slow
    vi.setSystemTime(1700);
    tap(el, 200, 100, 1700); // too far
    expect(onDoubleTap).not.toHaveBeenCalled();

    // A drag (a swipe) is not a tap.
    vi.setSystemTime(3000);
    tap(el, 100, 100, 3000);
    vi.setSystemTime(3100);
    pointer(el, "pointerdown", { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 100, clientY: 100 });
    pointer(el, "pointerup", { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 160, clientY: 100 });
    expect(onDoubleTap).not.toHaveBeenCalled();
  });

  it("does not count a two-finger touch as taps", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const el = document.createElement("div");
    const onDoubleTap = vi.fn();
    attachDoubleTap(el, onDoubleTap);
    tap(el, 100, 100, 1000);
    vi.setSystemTime(1100);
    pointer(el, "pointerdown", { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 100, clientY: 100 });
    pointer(el, "pointerdown", { pointerId: 2, pointerType: "touch", isPrimary: false, clientX: 200, clientY: 100 });
    pointer(el, "pointerup", { pointerId: 2, pointerType: "touch", clientX: 200, clientY: 100 });
    pointer(el, "pointerup", { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 100, clientY: 100 });
    expect(onDoubleTap).not.toHaveBeenCalled();
  });
});
