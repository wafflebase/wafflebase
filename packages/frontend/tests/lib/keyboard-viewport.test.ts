import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getKeyboardInset,
  installKeyboardViewport,
  keyboardInset,
} from "@/lib/keyboard-viewport";

describe("keyboardInset", () => {
  it("is the layout height the visual viewport lost", () => {
    expect(
      keyboardInset({ layoutHeight: 844, visualHeight: 448, scale: 1 }),
    ).toBe(396);
  });

  it("does not take a zoomed page for a keyboard", () => {
    expect(
      keyboardInset({ layoutHeight: 844, visualHeight: 422, scale: 2 }),
    ).toBe(0);
  });

  it("ignores browser chrome", () => {
    expect(
      keyboardInset({ layoutHeight: 844, visualHeight: 760, scale: 1 }),
    ).toBe(0);
  });
});

describe("installKeyboardViewport", () => {
  const root = document.documentElement;
  let vv: EventTarget & { height: number; scale: number; offsetTop: number };
  let undo: () => void;
  let coarse = true;
  const scrollTo = vi.fn();

  beforeEach(() => {
    coarse = true;
    vv = Object.assign(new EventTarget(), {
      height: 844,
      scale: 1,
      offsetTop: 0,
    });
    vi.stubGlobal("visualViewport", vv);
    vi.stubGlobal("matchMedia", () => ({ matches: coarse }));
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => (f(), 0));
    vi.stubGlobal("scrollTo", scrollTo);
    vi.spyOn(root, "clientHeight", "get").mockReturnValue(844);
    vi.spyOn(root, "scrollHeight", "get").mockReturnValue(844);
    scrollTo.mockClear();
  });

  afterEach(() => {
    undo?.();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const raise = (offsetTop = 0) => {
    vv.height = 448;
    vv.offsetTop = offsetTop;
    vv.dispatchEvent(new Event("resize"));
  };

  it("publishes the inset and clears it when the keyboard goes", () => {
    undo = installKeyboardViewport();
    raise();
    expect(root.style.getPropertyValue("--keyboard-inset")).toBe("396px");
    expect(root.dataset.keyboard).toBe("open");
    expect(getKeyboardInset()).toBe(396);
    vv.height = 844;
    vv.dispatchEvent(new Event("resize"));
    expect(root.style.getPropertyValue("--keyboard-inset")).toBe("");
    expect(root.dataset.keyboard).toBeUndefined();
  });

  it("undoes WebKit's reveal scroll on an app-shaped page", () => {
    undo = installKeyboardViewport();
    raise(396);
    expect(getKeyboardInset()).toBe(396);
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it("leaves a page that scrolls by itself where it is", () => {
    vi.spyOn(root, "scrollHeight", "get").mockReturnValue(2000);
    undo = installKeyboardViewport();
    raise(396);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("does nothing on a fine pointer", () => {
    coarse = false;
    undo = installKeyboardViewport();
    raise();
    expect(getKeyboardInset()).toBe(0);
  });
});
