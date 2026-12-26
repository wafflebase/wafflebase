import { useRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useNavigate, type NavigateFunction } from "react-router-dom";
import {
  resetScrollOffsets,
  useScrollRestoration,
} from "../use-scroll-restoration";

let go: NavigateFunction;
let tallest = 1000;

/** jsdom never clamps a scroll; the clamp is what a short list does. */
function Scroller() {
  go = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  useScrollRestoration(ref);
  return (
    <div
      data-testid="scroller"
      ref={(el) => {
        ref.current = el;
        if (!el || Object.prototype.hasOwnProperty.call(el, "scrollTop")) return;
        let top = 0;
        Object.defineProperty(el, "scrollTop", {
          configurable: true,
          get: () => top,
          set: (v: number) => {
            top = Math.max(0, Math.min(v, tallest));
          },
        });
      }}
    />
  );
}

const mount = () =>
  render(
    <MemoryRouter initialEntries={["/a"]}>
      <Scroller />
    </MemoryRouter>,
  );
const el = () => screen.getByTestId("scroller");
const scrollTo = (top: number) => {
  el().scrollTop = top;
  fireEvent.scroll(el());
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  sessionStorage.clear();
  resetScrollOffsets();
  tallest = 1000;
});
afterEach(() => vi.useRealTimers());

describe("useScrollRestoration", () => {
  it("starts a new page at the top and returns to the place left", () => {
    mount();
    scrollTo(400);
    act(() => void go("/b"));
    expect(el().scrollTop).toBe(0);
    scrollTo(50);
    act(() => void go(-1));
    expect(el().scrollTop).toBe(400);
    act(() => void go(1));
    expect(el().scrollTop).toBe(50);
  });

  it("waits for the content to be tall enough", () => {
    mount();
    scrollTo(400);
    act(() => void go("/b"));
    tallest = 0;
    act(() => void go(-1));
    // The clamp's own scroll event must not overwrite the place.
    fireEvent.scroll(el());
    expect(el().scrollTop).toBe(0);
    tallest = 1000;
    act(() => void vi.advanceTimersByTime(50));
    expect(el().scrollTop).toBe(400);
  });

  it("stops waiting once the user scrolls", () => {
    mount();
    scrollTo(400);
    act(() => void go("/b"));
    tallest = 0;
    act(() => void go(-1));
    fireEvent.touchStart(el());
    tallest = 1000;
    act(() => void vi.advanceTimersByTime(50));
    expect(el().scrollTop).toBe(0);
  });

  it("keeps the offset when the entry is replaced or names a section", () => {
    mount();
    scrollTo(400);
    act(() => void go("/a?q=x", { replace: true }));
    expect(el().scrollTop).toBe(400);
    act(() => void go("/a#members"));
    expect(el().scrollTop).toBe(400);
    act(() => void go("/b"));
    act(() => void go(-2));
    expect(el().scrollTop).toBe(400);
  });

  it("survives a page load through sessionStorage", () => {
    mount();
    scrollTo(400);
    act(() => void go("/b"));
    resetScrollOffsets();
    act(() => void go(-1));
    expect(el().scrollTop).toBe(400);
  });
});
