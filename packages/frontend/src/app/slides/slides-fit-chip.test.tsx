import { describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FIT_ZOOM } from "@/app/shared/zoom/zoom-controller";
import { createSlidesZoomController } from "./slides-zoom";
import { SlidesFitChip } from "./slides-fit-chip";

describe("SlidesFitChip", () => {
  it("is absent at Fit and appears once the deck is zoomed", () => {
    const c = createSlidesZoomController();
    render(<SlidesFitChip controller={c} />);
    expect(screen.queryByRole("button", { name: "Zoom to fit" })).toBeNull();

    act(() => c.set(1.5, "pinch"));
    expect(screen.getByRole("button", { name: "Zoom to fit" })).not.toBeNull();
  });

  it("returns the deck to Fit", async () => {
    const c = createSlidesZoomController(2);
    render(<SlidesFitChip controller={c} />);
    await userEvent.click(screen.getByRole("button", { name: "Zoom to fit" }));
    expect(c.get()).toBe(FIT_ZOOM);
    expect(screen.queryByRole("button", { name: "Zoom to fit" })).toBeNull();
  });

  // A fingertip target, built from tokens rather than raw colours.
  it("is at least 44px tall and uses the popover tokens", () => {
    const c = createSlidesZoomController(2);
    render(<SlidesFitChip controller={c} />);
    const chip = screen.getByRole("button", { name: "Zoom to fit" });
    expect(chip.className).toContain("min-h-11");
    expect(chip.className).toContain("bg-popover");
    expect(chip.className).toContain("border");
  });

  it("renders nothing without a controller or when hidden", () => {
    const c = createSlidesZoomController(2);
    const { rerender } = render(<SlidesFitChip controller={null} />);
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<SlidesFitChip controller={c} hidden />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
