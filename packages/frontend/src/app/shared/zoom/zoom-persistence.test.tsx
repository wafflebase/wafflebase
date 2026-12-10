import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { FIT_ZOOM, createZoomController } from "./zoom-controller";
import { ZOOM_RANGES } from "./zoom-ladder";
import {
  ZOOM_SAVE_DEBOUNCE_MS,
  readPersistedZoom,
  usePersistedZoom,
  writePersistedZoom,
  zoomStorageKey,
} from "./zoom-persistence";

const slides = () =>
  createZoomController({ range: ZOOM_RANGES.slides, resetTo: FIT_ZOOM, supportsFit: true });

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
}

beforeEach(() => {
  localStorage.clear();
  setWidth(1280);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("zoomStorageKey", () => {
  it("keys per type, document and device class", () => {
    expect(zoomStorageKey("slides", "abc", "desktop")).toBe("wafflebase:zoom:v1:slides:abc:desktop");
    expect(zoomStorageKey("doc", "tok", "phone")).toBe("wafflebase:zoom:v1:doc:tok:phone");
  });
});

describe("read/writePersistedZoom", () => {
  it("round-trips an absolute zoom and Fit (stored as `fit`)", () => {
    writePersistedZoom("k", 1.5);
    expect(localStorage.getItem("k")).toBe("1.5");
    expect(readPersistedZoom("k")).toBe(1.5);
    writePersistedZoom("k", FIT_ZOOM);
    expect(localStorage.getItem("k")).toBe("fit");
    expect(readPersistedZoom("k")).toBe(FIT_ZOOM);
  });

  it("reads garbage or nothing as no saved zoom", () => {
    expect(readPersistedZoom("missing")).toBeNull();
    localStorage.setItem("k", "banana");
    expect(readPersistedZoom("k")).toBeNull();
    localStorage.setItem("k", "-2");
    expect(readPersistedZoom("k")).toBeNull();
  });

  // Private windows, blocked site data and quota errors all throw.
  it("treats a throwing storage as no saved zoom and never throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(readPersistedZoom("k")).toBeNull();
    expect(() => writePersistedZoom("k", 2)).not.toThrow();
  });
});

describe("usePersistedZoom", () => {
  it("restores the saved zoom on mount with source `restore`", () => {
    localStorage.setItem("wafflebase:zoom:v1:slides:d1:desktop", "1.5");
    const c = slides();
    renderHook(() => usePersistedZoom(c, { docType: "slides", docId: "d1" }));
    expect(c.get()).toBe(1.5);
    expect(c.getSource()).toBe("restore");
  });

  it("uses the phone key below the mobile breakpoint", () => {
    setWidth(390);
    localStorage.setItem("wafflebase:zoom:v1:slides:d1:desktop", "1.5");
    localStorage.setItem("wafflebase:zoom:v1:slides:d1:phone", "0.5");
    const c = slides();
    renderHook(() => usePersistedZoom(c, { docType: "slides", docId: "d1" }));
    expect(c.get()).toBe(0.5);
  });

  it("saves changes debounced, flushing on unmount", () => {
    vi.useFakeTimers();
    const c = slides();
    const { unmount } = renderHook(() => usePersistedZoom(c, { docType: "slides", docId: "d1" }));
    const key = "wafflebase:zoom:v1:slides:d1:desktop";
    c.set(2, "menu");
    c.set(1.5, "menu");
    expect(localStorage.getItem(key)).toBeNull();
    vi.advanceTimersByTime(ZOOM_SAVE_DEBOUNCE_MS);
    expect(localStorage.getItem(key)).toBe("1.5");

    c.set(FIT_ZOOM, "shortcut");
    unmount();
    expect(localStorage.getItem(key)).toBe("fit");
  });

  it("does not write when only the fit scale changes", () => {
    vi.useFakeTimers();
    const c = slides();
    renderHook(() => usePersistedZoom(c, { docType: "slides", docId: "d1" }));
    c.setFitScale(0.4);
    vi.advanceTimersByTime(ZOOM_SAVE_DEBOUNCE_MS);
    expect(localStorage.length).toBe(0);
  });

  it("is a no-op without a controller or a document id", () => {
    const c = slides();
    renderHook(() => usePersistedZoom(null, { docType: "slides", docId: "d1" }));
    renderHook(() => usePersistedZoom(c, { docType: "slides", docId: undefined }));
    c.set(2);
    expect(localStorage.length).toBe(0);
  });
});
