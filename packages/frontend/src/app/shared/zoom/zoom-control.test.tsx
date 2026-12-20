import { describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FIT_ZOOM, createZoomController, type ZoomController } from "./zoom-controller";
import { ZOOM_RANGES } from "./zoom-ladder";
import { ZoomControl } from "./zoom-control";
import { zoomShortcutHint, zoomTooltip } from "./zoom-labels";

const slides = () =>
  createZoomController({ range: ZOOM_RANGES.slides, resetTo: FIT_ZOOM, supportsFit: true });

function renderControl(controller: ZoomController | null, fitLabel?: string) {
  return render(
    <TooltipProvider>
      <ZoomControl controller={controller} fitLabel={fitLabel} />
    </TooltipProvider>,
  );
}

async function openMenu() {
  await userEvent.click(screen.getByRole("button", { name: /^Zoom/ }));
  return screen.findByRole("menu");
}

describe("zoomTooltip / zoomShortcutHint", () => {
  it("names the platform modifier", () => {
    expect(zoomTooltip(true)).toBe("Zoom (⌘+ / ⌘-)");
    expect(zoomTooltip(false)).toBe("Zoom (Ctrl++ / Ctrl+-)");
    expect(zoomShortcutHint("in", true)).toBe("⌘+");
    expect(zoomShortcutHint("out", false)).toBe("Ctrl+-");
  });
});

describe("ZoomControl", () => {
  it("carries the level in its accessible name", () => {
    const c = slides();
    renderControl(c);
    const trigger = screen.getByRole("button", { name: "Zoom, Fit" });
    expect(trigger).toHaveTextContent("Fit");
    act(() => c.setFitScale(0.43));
    expect(screen.getByRole("button", { name: "Zoom, Fit (43%)" })).toBeInTheDocument();
    act(() => c.set(1.5));
    expect(screen.getByRole("button", { name: "Zoom, 150%" })).toHaveTextContent("150%");
  });

  it("is disabled without a controller", () => {
    renderControl(null);
    expect(screen.getByRole("button", { name: /^Zoom/ })).toBeDisabled();
  });

  it("gets a 44px floor on a coarse pointer", () => {
    renderControl(slides());
    expect(screen.getByRole("button", { name: /^Zoom/ }).className).toContain("pointer-coarse:min-h-11");
  });

  it("lists Zoom in / out with hints, then Fit and the presets as radios", async () => {
    const c = slides();
    c.setFitScale(0.43);
    renderControl(c);
    await openMenu();
    const zoomIn = screen.getByRole("menuitem", { name: /Zoom in/ });
    const zoomOut = screen.getByRole("menuitem", { name: /Zoom out/ });
    expect(zoomIn).toHaveTextContent("Ctrl++");
    expect(zoomOut).toHaveTextContent("Ctrl+-");
    expect(zoomIn).toHaveAttribute("aria-keyshortcuts", "Control+=");
    expect(zoomOut).toHaveAttribute("aria-keyshortcuts", "Control+-");
    const radios = screen.getAllByRole("menuitemradio");
    expect(radios.map((r) => r.textContent)).toEqual([
      "Fit · 43%",
      ...c.presets.map((p) => `${Math.round(p * 100)}%`),
    ]);
    expect(screen.getByRole("menuitemradio", { name: "Fit · 43%" })).toHaveAttribute("aria-checked", "true");
  });

  it("uses the host's Fit label", async () => {
    renderControl(slides(), "Fit width");
    expect(screen.getByRole("button", { name: "Zoom, Fit width" })).toHaveTextContent("Fit width");
    await openMenu();
    expect(screen.getByRole("menuitemradio", { name: "Fit width" })).toBeInTheDocument();
  });

  it("omits Fit when the controller has none", async () => {
    renderControl(createZoomController({ range: ZOOM_RANGES.sheet }));
    await openMenu();
    expect(screen.queryByRole("menuitemradio", { name: /Fit/ })).toBeNull();
    expect(screen.getByRole("menuitemradio", { name: "100%" })).toHaveAttribute("aria-checked", "true");
  });

  it("checks nothing for a wheel value between rungs", async () => {
    const c = slides();
    c.set(1.37);
    renderControl(c);
    await openMenu();
    for (const r of screen.getAllByRole("menuitemradio")) {
      expect(r).toHaveAttribute("aria-checked", "false");
    }
  });

  it("sets a preset with source `menu`", async () => {
    const c = slides();
    renderControl(c);
    await openMenu();
    await userEvent.click(screen.getByRole("menuitemradio", { name: "150%" }));
    expect(c.get()).toBe(1.5);
    expect(c.getSource()).toBe("menu");
  });

  it("steps through Zoom in / Zoom out", async () => {
    const c = slides();
    c.set(1);
    renderControl(c);
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: /Zoom in/ }));
    expect(c.get()).toBe(1.25);
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: /Zoom out/ }));
    expect(c.get()).toBe(1);
  });

  // The board re-frames on Fit even when the value already is Fit, so the
  // pick must reach `set()` rather than being filtered as "unchanged".
  it("calls set(FIT) even when already at Fit", async () => {
    const c = slides();
    const calls: number[] = [];
    const spy: ZoomController = { ...c, set: (v, s) => { calls.push(v); c.set(v, s); } };
    renderControl(spy);
    await openMenu();
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Fit" }));
    expect(calls).toEqual([FIT_ZOOM]);
  });

  it("disables Zoom in at the top of the range", async () => {
    const c = slides();
    c.set(4);
    renderControl(c);
    await openMenu();
    expect(screen.getByRole("menuitem", { name: /Zoom in/ })).toHaveAttribute("aria-disabled", "true");
  });
});
