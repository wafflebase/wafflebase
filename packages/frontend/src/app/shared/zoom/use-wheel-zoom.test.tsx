import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import {
  attachWheelZoom,
  useWheelZoom,
  wheelDeltaPixels,
  wheelZoomFactor,
} from "./use-wheel-zoom";

describe("wheelZoomFactor", () => {
  it("is exp(-Δ · 0.01), in on a negative delta", () => {
    expect(wheelZoomFactor({ deltaY: -4 })).toBeCloseTo(Math.exp(0.04));
    expect(wheelZoomFactor({ deltaY: 4 })).toBeCloseTo(Math.exp(-0.04));
  });

  // A mouse notch reports Δ ≈ 100; uncapped that is a 2.7× jump.
  it("caps |Δ| at 10px per event", () => {
    expect(wheelZoomFactor({ deltaY: -100 })).toBeCloseTo(Math.exp(0.1));
    expect(wheelZoomFactor({ deltaY: 100 })).toBeCloseTo(Math.exp(-0.1));
  });

  it("converts line and page delta modes to pixels first", () => {
    expect(wheelDeltaPixels(3, 1)).toBe(48);
    expect(wheelDeltaPixels(1, 2, 500)).toBe(500);
    expect(wheelDeltaPixels(1, 2)).toBe(800);
    // 0.5 line = 8px, under the cap, so the mode matters.
    expect(wheelZoomFactor({ deltaY: -0.5, deltaMode: 1 })).toBeCloseTo(Math.exp(0.08));
  });
});

/** Dispatch a WebKit `GestureEvent` stand-in: jsdom has no such type. */
function gesture(el: Element, type: string, scale: number, at = { clientX: 30, clientY: 40 }) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(e, { scale, ...at });
  el.dispatchEvent(e);
  return e;
}

describe("attachWheelZoom", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  function surface() {
    const el = document.createElement("div");
    document.body.appendChild(el);
    return el;
  }

  it("zooms on ctrl/⌘ + wheel at the cursor and consumes the event", () => {
    const el = surface();
    const onZoom = vi.fn();
    attachWheelZoom(el, onZoom);
    const e = new WheelEvent("wheel", { deltaY: -10, ctrlKey: true, clientX: 5, clientY: 6, cancelable: true });
    el.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(onZoom).toHaveBeenCalledWith(expect.closeTo(Math.exp(0.1)), { clientX: 5, clientY: 6 });
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: 10, metaKey: true, cancelable: true }));
    expect(onZoom).toHaveBeenCalledTimes(2);
  });

  it("leaves a plain wheel (scroll) alone", () => {
    const el = surface();
    const onZoom = vi.fn();
    attachWheelZoom(el, onZoom);
    const e = new WheelEvent("wheel", { deltaY: 10, cancelable: true });
    el.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(onZoom).not.toHaveBeenCalled();
  });

  it("turns Safari gesture events into incremental factors at the gesture point", () => {
    const el = surface();
    const onZoom = vi.fn();
    attachWheelZoom(el, onZoom);
    expect(gesture(el, "gesturestart", 1).defaultPrevented).toBe(true);
    gesture(el, "gesturechange", 1.5);
    gesture(el, "gesturechange", 3);
    expect(onZoom).toHaveBeenNthCalledWith(1, 1.5, { clientX: 30, clientY: 40 });
    expect(onZoom).toHaveBeenNthCalledWith(2, 2, { clientX: 30, clientY: 40 });
    expect(gesture(el, "gestureend", 3).defaultPrevented).toBe(true);
    // A new gesture starts from scale 1 again.
    gesture(el, "gesturestart", 1);
    gesture(el, "gesturechange", 0.5);
    expect(onZoom).toHaveBeenLastCalledWith(0.5, { clientX: 30, clientY: 40 });
  });

  it("can attach gestures only, for a host that owns its own wheel", () => {
    const el = surface();
    const onZoom = vi.fn();
    attachWheelZoom(el, onZoom, { wheel: false });
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -10, ctrlKey: true, cancelable: true }));
    expect(onZoom).not.toHaveBeenCalled();
    gesture(el, "gesturestart", 1);
    gesture(el, "gesturechange", 2);
    expect(onZoom).toHaveBeenCalledWith(2, { clientX: 30, clientY: 40 });
  });

  it("detaches cleanly", () => {
    const el = surface();
    const onZoom = vi.fn();
    const detach = attachWheelZoom(el, onZoom);
    detach();
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -10, ctrlKey: true, cancelable: true }));
    gesture(el, "gesturechange", 2);
    expect(onZoom).not.toHaveBeenCalled();
  });
});

describe("attachWheelZoom on iOS", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  /** jsdom has no `Touch` constructor; the listener only reads `touches`. */
  function touches(el: Element, type: string, count: number) {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, "touches", { value: Array.from({ length: count }, () => ({})) });
    el.dispatchEvent(e);
  }

  // Mobile Safari and the iOS app's WKWebView report a two-finger touch
  // pinch as gesture events AND as touches. The touch pinch owns it there;
  // applying the gesture stream as well would zoom each frame twice.
  it("leaves a two-finger touch pinch to the touch path", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const onZoom = vi.fn();
    attachWheelZoom(el, onZoom);
    touches(el, "touchstart", 2);
    gesture(el, "gesturestart", 1);
    const e = gesture(el, "gesturechange", 1.5);
    expect(e.defaultPrevented).toBe(true);
    expect(onZoom).not.toHaveBeenCalled();
    touches(el, "touchend", 0);
    gesture(el, "gestureend", 1.5);
    // A trackpad pinch (no touches) still zooms.
    gesture(el, "gesturestart", 1);
    gesture(el, "gesturechange", 1.5);
    expect(onZoom).toHaveBeenCalledTimes(1);
  });
});

describe("useWheelZoom", () => {
  it("attaches to the ref while enabled and reads the latest callback", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const ref = { current: el };
    const first = vi.fn();
    const second = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ cb, enabled }) => useWheelZoom(ref, cb, { enabled }),
      { initialProps: { cb: first, enabled: true } },
    );
    rerender({ cb: second, enabled: true });
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -10, ctrlKey: true, cancelable: true }));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    rerender({ cb: second, enabled: false });
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -10, ctrlKey: true, cancelable: true }));
    expect(second).toHaveBeenCalledTimes(1);
    unmount();
    el.remove();
  });

  // A host whose surface renders after a loader: the ref is empty on the
  // first commit and filled on a later one with no dependency changing.
  it("attaches to a surface that mounts after the first render", () => {
    const ref: { current: HTMLElement | null } = { current: null };
    const onZoom = vi.fn();
    const { rerender, unmount } = renderHook(() => useWheelZoom(ref, onZoom));
    const el = document.createElement("div");
    document.body.appendChild(el);
    ref.current = el;
    rerender();
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -10, ctrlKey: true, cancelable: true }));
    expect(onZoom).toHaveBeenCalledTimes(1);
    unmount();
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -10, ctrlKey: true, cancelable: true }));
    expect(onZoom).toHaveBeenCalledTimes(1);
    el.remove();
  });
});
