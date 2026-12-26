import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getTextSize,
  setTextSize,
  TEXT_SIZE_STORAGE_KEY,
  useTextSize,
} from "@/lib/text-size";

const root = document.documentElement;

describe("text size", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setTextSize(100);
    localStorage.clear();
  });

  it("scales the root font, persists, and tells its readers", () => {
    const { result } = renderHook(() => useTextSize());
    act(() => setTextSize(150));
    expect(result.current).toBe(150);
    expect(root.style.fontSize).toBe("150%");
    expect(localStorage.getItem(TEXT_SIZE_STORAGE_KEY)).toBe("150");
    act(() => setTextSize(100));
    expect(root.style.fontSize).toBe("");
  });

  it("falls back to the default on a junk value", () => {
    localStorage.setItem(TEXT_SIZE_STORAGE_KEY, "huge");
    expect(getTextSize()).toBe(100);
  });

  it("keeps the choice for the session when storage is full", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    setTextSize(130);
    expect(getTextSize()).toBe(130);
  });

  it("follows a change made in another tab", () => {
    const { result } = renderHook(() => useTextSize());
    act(() => {
      localStorage.setItem(TEXT_SIZE_STORAGE_KEY, "200");
      window.dispatchEvent(new Event("storage"));
    });
    expect(result.current).toBe(200);
    expect(root.style.fontSize).toBe("200%");
  });
});
