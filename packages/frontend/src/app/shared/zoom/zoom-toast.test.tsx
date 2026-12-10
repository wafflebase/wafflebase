import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { FIT_ZOOM, createZoomController } from "./zoom-controller";
import { ZOOM_RANGES } from "./zoom-ladder";
import { ZOOM_TOAST_MS, ZoomToast } from "./zoom-toast";
import { zoomReadout } from "./zoom-labels";

const slides = () =>
  createZoomController({ range: ZOOM_RANGES.slides, resetTo: FIT_ZOOM, supportsFit: true });

describe("zoomReadout", () => {
  it("reads N% when absolute, and Fit with its scale when known", () => {
    const c = slides();
    expect(zoomReadout(c)).toBe("Fit");
    c.setFitScale(0.432);
    expect(zoomReadout(c)).toBe("Fit · 43%");
    expect(zoomReadout(c, "Fit width")).toBe("Fit width · 43%");
    c.set(1.5);
    expect(zoomReadout(c)).toBe("150%");
  });
});

describe("ZoomToast", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is a polite status region that stays mounted, empty at rest", () => {
    render(<ZoomToast controller={slides()} />);
    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region).toHaveTextContent("");
    expect(region.className).toContain("pointer-events-none");
  });

  it("announces a shortcut, wheel or pinch zoom for a second", () => {
    const c = slides();
    render(<ZoomToast controller={c} />);
    act(() => c.set(1.5, "shortcut"));
    expect(screen.getByRole("status")).toHaveTextContent("150%");
    act(() => c.set(2, "wheel"));
    expect(screen.getByRole("status")).toHaveTextContent("200%");
    act(() => vi.advanceTimersByTime(ZOOM_TOAST_MS - 1));
    expect(screen.getByRole("status")).toHaveTextContent("200%");
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  // The dropdown already shows the level it set; a restore is not news.
  it("stays quiet for menu, restore and program changes", () => {
    const c = slides();
    render(<ZoomToast controller={c} />);
    act(() => c.set(1.5, "menu"));
    act(() => c.set(2, "restore"));
    act(() => c.set(0.5, "program"));
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("shows Fit with its scale after a reset to Fit", () => {
    const c = slides();
    c.set(2);
    c.setFitScale(0.5);
    render(<ZoomToast controller={c} fitLabel="Fit width" />);
    act(() => c.reset("shortcut"));
    expect(screen.getByRole("status")).toHaveTextContent("Fit width · 50%");
  });

  it("renders nothing to announce without a controller", () => {
    render(<ZoomToast controller={null} />);
    expect(screen.getByRole("status")).toHaveTextContent("");
  });
});
