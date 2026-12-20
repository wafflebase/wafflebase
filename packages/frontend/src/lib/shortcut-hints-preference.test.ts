import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  getShortcutHintsEnabled,
  setShortcutHintsEnabled,
  subscribeShortcutHints,
  useShortcutHintsEnabled,
} from "./shortcut-hints-preference";

describe("shortcut hints preference", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setShortcutHintsEnabled(true);
    localStorage.clear();
  });

  it("defaults to on and persists off", () => {
    expect(getShortcutHintsEnabled()).toBe(true);
    setShortcutHintsEnabled(false);
    expect(getShortcutHintsEnabled()).toBe(false);
    expect(localStorage.getItem("wafflebase-shortcut-hints")).toBe("off");
    setShortcutHintsEnabled(true);
    expect(localStorage.getItem("wafflebase-shortcut-hints")).toBeNull();
  });

  it("notifies subscribers until they unsubscribe", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeShortcutHints(listener);
    setShortcutHintsEnabled(false);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    setShortcutHintsEnabled(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("re-renders readers when toggled, including from another tab", () => {
    const { result } = renderHook(() => useShortcutHintsEnabled());
    expect(result.current).toBe(true);
    act(() => setShortcutHintsEnabled(false));
    expect(result.current).toBe(false);

    act(() => {
      localStorage.removeItem("wafflebase-shortcut-hints");
      window.dispatchEvent(new StorageEvent("storage", { key: "wafflebase-shortcut-hints" }));
    });
    expect(result.current).toBe(true);
  });

  it("stays usable when storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(getShortcutHintsEnabled()).toBe(true);
    const { result } = renderHook(() => useShortcutHintsEnabled());
    act(() => setShortcutHintsEnabled(false));
    expect(result.current).toBe(false);
  });
});
