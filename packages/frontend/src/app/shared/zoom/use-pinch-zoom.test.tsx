import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { attachPinchZoom, usePinchZoom } from "./use-pinch-zoom";

type Pt = [number, number];

/** jsdom has no `Touch` constructor; listeners only read `touches`. */
function touch(el: Element, type: string, pts: Pt[]) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "touches", {
    value: pts.map(([clientX, clientY]) => ({ clientX, clientY })),
  });
  el.dispatchEvent(e);
  return e;
}

afterEach(() => {
  document.body.replaceChildren();
});

function surface() {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return el;
}

describe("attachPinchZoom", () => {
  it("reports the incremental distance ratio, midpoint and midpoint movement", () => {
    const el = surface();
    const onPinch = vi.fn();
    const onPinchEnd = vi.fn();
    attachPinchZoom(el, { onPinch, onPinchEnd });

    touch(el, "touchstart", [[0, 0]]);
    touch(el, "touchstart", [[0, 0], [100, 0]]);
    const move = touch(el, "touchmove", [[0, 0], [200, 0]]);
    expect(move.defaultPrevented).toBe(true);
    expect(onPinch).toHaveBeenLastCalledWith(2, { clientX: 100, clientY: 0 }, { dx: 50, dy: 0 });

    // Incremental: the next ratio is against the last move, not the start.
    touch(el, "touchmove", [[0, 10], [100, 10]]);
    expect(onPinch).toHaveBeenLastCalledWith(0.5, { clientX: 50, clientY: 10 }, { dx: -50, dy: 10 });

    touch(el, "touchend", [[0, 10]]);
    expect(onPinchEnd).toHaveBeenCalledTimes(1);
  });

  // One finger scrolls (or draws) — the kit never claims it.
  it("never consumes a one-finger touch", () => {
    const el = surface();
    const onPinch = vi.fn();
    attachPinchZoom(el, { onPinch });
    touch(el, "touchstart", [[0, 0]]);
    const move = touch(el, "touchmove", [[0, 50]]);
    expect(move.defaultPrevented).toBe(false);
    expect(onPinch).not.toHaveBeenCalled();
  });

  it("stops pinching when a third finger lands, and ends on cancel", () => {
    const el = surface();
    const onPinch = vi.fn();
    const onPinchEnd = vi.fn();
    attachPinchZoom(el, { onPinch, onPinchEnd });
    touch(el, "touchstart", [[0, 0], [100, 0]]);
    touch(el, "touchstart", [[0, 0], [100, 0], [50, 50]]);
    expect(onPinchEnd).toHaveBeenCalledTimes(1);
    const move = touch(el, "touchmove", [[0, 0], [200, 0], [50, 50]]);
    expect(move.defaultPrevented).toBe(false);
    expect(onPinch).not.toHaveBeenCalled();

    touch(el, "touchstart", [[0, 0], [100, 0]]);
    touch(el, "touchcancel", []);
    expect(onPinchEnd).toHaveBeenCalledTimes(2);
  });

  it("skips a degenerate zero-distance sample", () => {
    const el = surface();
    const onPinch = vi.fn();
    attachPinchZoom(el, { onPinch });
    touch(el, "touchstart", [[10, 10], [10, 10]]);
    touch(el, "touchmove", [[0, 0], [100, 0]]);
    expect(onPinch).not.toHaveBeenCalled();
    touch(el, "touchmove", [[0, 0], [50, 0]]);
    expect(onPinch).toHaveBeenLastCalledWith(0.5, { clientX: 25, clientY: 0 }, { dx: -25, dy: 0 });
  });

  it("detaches cleanly", () => {
    const el = surface();
    const onPinch = vi.fn();
    const detach = attachPinchZoom(el, { onPinch });
    detach();
    touch(el, "touchstart", [[0, 0], [100, 0]]);
    expect(touch(el, "touchmove", [[0, 0], [200, 0]]).defaultPrevented).toBe(false);
    expect(onPinch).not.toHaveBeenCalled();
  });
});

describe("usePinchZoom", () => {
  it("attaches while enabled and reads the latest callbacks", () => {
    const el = surface();
    const ref = { current: el };
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(
      ({ onPinch, enabled }) => usePinchZoom(ref, { onPinch, enabled }),
      { initialProps: { onPinch: first, enabled: true } },
    );
    rerender({ onPinch: second, enabled: true });
    touch(el, "touchstart", [[0, 0], [100, 0]]);
    touch(el, "touchmove", [[0, 0], [200, 0]]);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    rerender({ onPinch: second, enabled: false });
    touch(el, "touchstart", [[0, 0], [100, 0]]);
    touch(el, "touchmove", [[0, 0], [200, 0]]);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("attaches to a surface that mounts after the first render", () => {
    const ref: { current: HTMLElement | null } = { current: null };
    const onPinch = vi.fn();
    const { rerender, unmount } = renderHook(() => usePinchZoom(ref, { onPinch }));
    const el = surface();
    ref.current = el;
    rerender();
    touch(el, "touchstart", [[0, 0], [100, 0]]);
    touch(el, "touchmove", [[0, 0], [200, 0]]);
    expect(onPinch).toHaveBeenCalledTimes(1);
    unmount();
    touch(el, "touchstart", [[0, 0], [100, 0]]);
    touch(el, "touchmove", [[0, 0], [200, 0]]);
    expect(onPinch).toHaveBeenCalledTimes(1);
  });
});
