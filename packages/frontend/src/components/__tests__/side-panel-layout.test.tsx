import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PANEL_DOCK_MEDIA_QUERY } from "@/lib/breakpoints";
import { SIDE_PANEL_CLASS, useOnePanelOnMobile } from "../side-panel-layout";

const initialWidth = window.innerWidth;

function setWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
}

/** A `matchMedia` whose dock query can be told the viewport changed. */
function stubDockMedia() {
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    matches: query === PANEL_DOCK_MEDIA_QUERY && window.innerWidth >= 768,
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  }));
  return (width: number) => {
    setWidth(width);
    listeners.forEach((l) => l());
  };
}

function usePanels(isMobile: boolean) {
  const comments = useState(false);
  const history = useState(false);
  useOnePanelOnMobile(isMobile, comments, history);
  return { comments, history };
}

describe("useOnePanelOnMobile", () => {
  afterEach(() => {
    setWidth(initialWidth);
    vi.unstubAllGlobals();
  });

  it("closes the other panel when one opens on a phone", () => {
    const { result } = renderHook(() => usePanels(true));
    act(() => result.current.comments[1](true));
    act(() => result.current.history[1](true));
    expect(result.current.comments[0]).toBe(false);
    expect(result.current.history[0]).toBe(true);
    act(() => result.current.comments[1](true));
    expect(result.current.comments[0]).toBe(true);
    expect(result.current.history[0]).toBe(false);
  });

  it("keeps both open on desktop, then one once the viewport narrows", () => {
    const { result, rerender } = renderHook(({ m }) => usePanels(m), {
      initialProps: { m: false },
    });
    act(() => result.current.comments[1](true));
    act(() => result.current.history[1](true));
    expect(result.current.comments[0]).toBe(true);
    expect(result.current.history[0]).toBe(true);
    rerender({ m: true });
    expect(result.current.comments[0]).toBe(true);
    expect(result.current.history[0]).toBe(false);
  });

  it("keeps one panel at 700px, where panels are bottom sheets", () => {
    setWidth(700);
    const { result } = renderHook(() => usePanels(false));
    act(() => result.current.comments[1](true));
    act(() => result.current.history[1](true));
    expect(result.current.comments[0]).toBe(false);
    expect(result.current.history[0]).toBe(true);
  });

  it("keeps both panels at 800px, where they dock", () => {
    setWidth(800);
    const { result } = renderHook(() => usePanels(false));
    act(() => result.current.comments[1](true));
    act(() => result.current.history[1](true));
    expect(result.current.comments[0]).toBe(true);
    expect(result.current.history[0]).toBe(true);
  });

  it("drops to one panel when the viewport narrows below dock", () => {
    const resize = stubDockMedia();
    setWidth(800);
    const { result } = renderHook(() => usePanels(false));
    act(() => result.current.comments[1](true));
    act(() => result.current.history[1](true));
    act(() => resize(700));
    expect(result.current.comments[0]).toBe(true);
    expect(result.current.history[0]).toBe(false);
  });
});

describe("SIDE_PANEL_CLASS", () => {
  it("turns into a bottom sheet below `dock`, not below `md`", () => {
    expect(SIDE_PANEL_CLASS).toContain("max-dock:fixed");
    expect(SIDE_PANEL_CLASS).not.toMatch(/(^|\s)max-md:/);
  });
});
