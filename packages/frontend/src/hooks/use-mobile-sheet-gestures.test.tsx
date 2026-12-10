import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Spreadsheet } from "@wafflebase/sheets";
import { createSheetZoomController } from "@/app/spreadsheet/sheet-zoom";
import { useMobileSheetGestures } from "./use-mobile-sheet-gestures";

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => true }));

type Pt = [number, number];

/** jsdom has no `Touch` constructor; the hook only reads `touches`. */
function touch(el: Element, type: string, pts: Pt[]) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "touches", {
    value: pts.map(([clientX, clientY]) => ({ clientX, clientY })),
  });
  el.dispatchEvent(e);
  return e;
}

function fakeSheet() {
  let zoom = 1;
  const sheet = {
    getZoom: () => zoom,
    setZoom: vi.fn((level: number) => {
      zoom = Math.min(2, Math.max(0.5, level));
    }),
    panBy: vi.fn(),
    detectMobileSelectionHandle: () => null,
    headerHitTest: () => null,
  };
  return sheet;
}

function mount(zoomController?: ReturnType<typeof createSheetZoomController>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const sheet = fakeSheet();
  renderHook(() =>
    useMobileSheetGestures({
      containerRef: { current: container },
      sheetRef: { current: sheet as unknown as Spreadsheet },
      zoomController,
    }),
  );
  return { container, sheet };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("useMobileSheetGestures pinch", () => {
  it("zooms about the pinch midpoint and reports it as a pinch", () => {
    const controller = createSheetZoomController();
    const { container, sheet } = mount(controller);

    touch(container, "touchstart", [[100, 200], [200, 200]]);
    const move = touch(container, "touchmove", [[50, 200], [250, 200]]);

    expect(move.defaultPrevented).toBe(true);
    expect(sheet.setZoom).toHaveBeenLastCalledWith(2, {
      clientX: 150,
      clientY: 200,
    });
    expect(controller.get()).toBe(2);
    expect(controller.getSource()).toBe("pinch");
  });

  it("pans with the fingers while it pinches", () => {
    const { container, sheet } = mount(createSheetZoomController());

    touch(container, "touchstart", [[100, 200], [200, 200]]);
    // Same spread, midpoint 30px right and 10px down: a pure two-finger pan.
    touch(container, "touchmove", [[130, 210], [230, 210]]);

    expect(sheet.panBy).toHaveBeenLastCalledWith(-30, -10);
  });

  it("still zooms a grid mounted without a controller", () => {
    const { container, sheet } = mount();

    touch(container, "touchstart", [[100, 200], [200, 200]]);
    touch(container, "touchmove", [[75, 200], [125, 200]]);

    expect(sheet.getZoom()).toBe(0.5);
  });
});
