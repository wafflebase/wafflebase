import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Spreadsheet } from "@wafflebase/sheets";
import { createSheetZoomController } from "@/app/spreadsheet/sheet-zoom";
import {
  SHEET_PAN_THROUGH_ATTR,
  useMobileSheetGestures,
} from "./use-mobile-sheet-gestures";

const device = vi.hoisted(() => ({ mobile: true, coarse: true }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => device.mobile }));
vi.mock("@/hooks/use-coarse-pointer", () => ({
  useCoarsePointer: () => device.coarse,
}));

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
    // x < 40 is the row-number strip.
    headerHitTest: vi.fn((x: number, y: number) =>
      x < 40 ? { axis: "row" as const, index: Math.floor(y / 20) } : null,
    ),
    selectRow: vi.fn(),
    selectColumn: vi.fn(),
    getSelectedIndices: vi.fn(() => null),
    cellRefFromPoint: vi.fn((x: number, y: number) => ({
      r: Math.floor(y / 20),
      c: Math.floor(x / 100),
    })),
    getSelectionRangeOrActiveCell: vi.fn(() => [
      { r: 1, c: 1 },
      { r: 1, c: 1 },
    ]),
    selectStart: vi.fn(),
  };
  return sheet;
}

function mount(zoomController?: ReturnType<typeof createSheetZoomController>) {
  // The surface holds the grid container and, beside it, an object layer.
  const surface = document.createElement("div");
  const container = document.createElement("div");
  const object = document.createElement("div");
  object.setAttribute(SHEET_PAN_THROUGH_ATTR, "");
  surface.append(container, object);
  document.body.appendChild(surface);
  const sheet = fakeSheet();
  const menus: MouseEvent[] = [];
  container.addEventListener("contextmenu", (e) => menus.push(e));
  renderHook(() =>
    useMobileSheetGestures({
      containerRef: { current: container },
      surfaceRef: { current: surface },
      sheetRef: { current: sheet as unknown as Spreadsheet },
      zoomController,
    }),
  );
  return { container, object, sheet, menus };
}

afterEach(() => {
  document.body.replaceChildren();
  device.mobile = true;
  device.coarse = true;
  vi.useRealTimers();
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

describe("useMobileSheetGestures headers", () => {
  it("selects a tapped row header on lift, not on touch", () => {
    const { container, sheet } = mount();

    touch(container, "touchstart", [[20, 200]]);
    expect(sheet.selectRow).not.toHaveBeenCalled();
    const end = touch(container, "touchend", []);

    expect(sheet.selectRow).toHaveBeenCalledWith(10);
    // The worksheet's synthesized mousedown must not handle it again.
    expect(end.defaultPrevented).toBe(true);
  });

  it("does not select rows when a thumb scrolls down the header strip", () => {
    const { container, sheet } = mount();

    touch(container, "touchstart", [[20, 200]]);
    touch(container, "touchmove", [[20, 260]]);
    touch(container, "touchend", []);

    expect(sheet.selectRow).not.toHaveBeenCalled();
    expect(sheet.panBy).toHaveBeenCalled();
  });
});

describe("useMobileSheetGestures long-press", () => {
  it("selects the cell under the finger and opens one menu there", () => {
    vi.useFakeTimers();
    const { container, sheet, menus } = mount();

    touch(container, "touchstart", [[250, 300]]);
    vi.advanceTimersByTime(500);

    expect(sheet.selectStart).toHaveBeenCalledWith({ r: 15, c: 2 });
    expect(menus).toHaveLength(1);
    expect([menus[0].clientX, menus[0].clientY]).toEqual([250, 300]);
  });

  it("selects the held header before the menu opens", () => {
    vi.useFakeTimers();
    const { container, sheet, menus } = mount();

    touch(container, "touchstart", [[20, 100]]);
    vi.advanceTimersByTime(500);

    expect(sheet.selectRow).toHaveBeenCalledWith(5);
    expect(menus).toHaveLength(1);
    // Lifting after the hold does not select the header a second time.
    touch(container, "touchend", []);
    expect(sheet.selectRow).toHaveBeenCalledTimes(1);
  });

  it("runs on a tablet too, and tolerates finger jitter", () => {
    vi.useFakeTimers();
    device.mobile = false;
    const { container, sheet, menus } = mount();

    touch(container, "touchstart", [[250, 300]]);
    touch(container, "touchmove", [[254, 303]]);
    vi.advanceTimersByTime(500);

    expect(sheet.selectStart).toHaveBeenCalledWith({ r: 15, c: 2 });
    expect(menus).toHaveLength(1);
    // A tablet scrolls natively: the hook never pans it.
    expect(sheet.panBy).not.toHaveBeenCalled();
  });

  it("gives up once the finger travels past the slop", () => {
    vi.useFakeTimers();
    device.mobile = false;
    const { container, menus } = mount();

    touch(container, "touchstart", [[250, 300]]);
    touch(container, "touchmove", [[250, 315]]);
    vi.advanceTimersByTime(500);

    expect(menus).toHaveLength(0);
  });

  it("stays off on a fine pointer at desktop width", () => {
    vi.useFakeTimers();
    device.mobile = false;
    device.coarse = false;
    const { container, menus } = mount();

    touch(container, "touchstart", [[250, 300]]);
    vi.advanceTimersByTime(500);

    expect(menus).toHaveLength(0);
  });
});

describe("useMobileSheetGestures objects", () => {
  it("pans the grid from a swipe that starts on an unselected object", () => {
    vi.useFakeTimers();
    const { object, sheet, menus } = mount();

    touch(object, "touchstart", [[250, 300]]);
    const move = touch(object, "touchmove", [[250, 240]]);
    vi.advanceTimersByTime(500);

    expect(move.defaultPrevented).toBe(true);
    expect(sheet.panBy).toHaveBeenCalledWith(-0, 60);
    // An object hold is not a cell menu.
    expect(menus).toHaveLength(0);
  });

  it("leaves a touch on the selected (movable) object alone", () => {
    const { object, sheet } = mount();
    object.removeAttribute(SHEET_PAN_THROUGH_ATTR);

    touch(object, "touchstart", [[250, 300]]);
    touch(object, "touchmove", [[250, 240]]);

    expect(sheet.panBy).not.toHaveBeenCalled();
  });
});
