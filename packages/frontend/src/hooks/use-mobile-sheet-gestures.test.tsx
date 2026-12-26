import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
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
    offerReference: vi.fn(() => false),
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
    isOnSelectionEdge: vi.fn(() => false),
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

  it("leaves the selection when a formula takes the header", () => {
    const { container, sheet } = mount();
    sheet.offerReference.mockReturnValue(true);

    touch(container, "touchstart", [[20, 200]]);
    const end = touch(container, "touchend", []);

    expect(sheet.offerReference).toHaveBeenCalledWith(20, 200);
    expect(sheet.selectRow).not.toHaveBeenCalled();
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

  it("keeps the selection when the hold lands on its border", () => {
    vi.useFakeTimers();
    device.mobile = false;
    const { container, sheet, menus } = mount();
    // The border of the selected B2 reaches into C2, under the finger.
    sheet.isOnSelectionEdge.mockReturnValue(true);

    touch(container, "touchstart", [[201, 30]]);
    vi.advanceTimersByTime(500);

    expect(sheet.isOnSelectionEdge).toHaveBeenCalledWith(201, 30);
    expect(sheet.selectStart).not.toHaveBeenCalled();
    expect(menus).toHaveLength(1);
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

  it("does not let a hold that then drags swallow the next header tap", () => {
    vi.useFakeTimers();
    const { container, sheet } = mount();

    // Hold a cell until the menu opens, then drag before lifting: the pan
    // that starts after the hold must not outlive this gesture.
    touch(container, "touchstart", [[250, 300]]);
    vi.advanceTimersByTime(500);
    touch(container, "touchmove", [[250, 360]]);
    touch(container, "touchend", []);
    vi.advanceTimersByTime(1000);

    touch(container, "touchstart", [[20, 200]]);
    touch(container, "touchend", []);
    expect(sheet.selectRow).toHaveBeenCalledWith(10);
  });

  it("leaves a hold inside the open cell editor to the editor", () => {
    vi.useFakeTimers();
    device.mobile = false;
    const { container, sheet, menus } = mount();
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    container.appendChild(editor);

    touch(editor, "touchstart", [[250, 300]]);
    vi.advanceTimersByTime(800);
    touch(editor, "touchend", []);

    expect(sheet.selectStart).not.toHaveBeenCalled();
    expect(menus).toHaveLength(0);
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

describe("useMobileSheetGestures objects on a tablet", () => {
  // An object layer is a sibling of the grid's scroller, so a native
  // scroll that starts on it never reaches the grid: the hook pans it.
  it("pans the grid from a swipe that starts on an unselected object", () => {
    device.mobile = false;
    const { object, sheet } = mount();

    touch(object, "touchstart", [[250, 300]]);
    const move = touch(object, "touchmove", [[250, 240]]);

    expect(move.defaultPrevented).toBe(true);
    expect(sheet.panBy).toHaveBeenCalledWith(-0, 60);
  });

  it("still leaves a swipe on the grid itself to native scrolling", () => {
    device.mobile = false;
    const { container, sheet } = mount();

    touch(container, "touchstart", [[250, 300]]);
    const move = touch(container, "touchmove", [[250, 240]]);

    expect(move.defaultPrevented).toBe(false);
    expect(sheet.panBy).not.toHaveBeenCalled();
  });

  it("leaves a touch on the selected (movable) object alone", () => {
    device.mobile = false;
    const { object, sheet } = mount();
    object.removeAttribute(SHEET_PAN_THROUGH_ATTR);

    touch(object, "touchstart", [[250, 300]]);
    const move = touch(object, "touchmove", [[250, 240]]);

    expect(move.defaultPrevented).toBe(false);
    expect(sheet.panBy).not.toHaveBeenCalled();
  });
});

describe("useMobileSheetGestures native contextmenu", () => {
  // jsdom cannot mint a trusted event, so the hook's document listener is
  // handed a view of a marked event that reads `isTrusted: true`;
  // propagation and default still act on the real event.
  const NativeMark = "__native";
  const wrapped = new Map<EventListenerOrEventListenerObject, EventListener>();

  beforeEach(() => {
    const add = document.addEventListener.bind(document);
    const remove = document.removeEventListener.bind(document);
    type Listener = EventListenerOrEventListenerObject;
    const addSpy = (type: string, fn: Listener, opts?: boolean | AddEventListenerOptions) => {
      if (type !== "contextmenu" || typeof fn !== "function") {
        return add(type, fn, opts);
      }
      const view: EventListener = (e) => {
        if (!(NativeMark in e)) return fn(e);
        fn(
          new Proxy(e, {
            get: (target, prop) => {
              if (prop === "isTrusted") return true;
              const value = Reflect.get(target, prop, target);
              return typeof value === "function" ? value.bind(target) : value;
            },
          }),
        );
      };
      wrapped.set(fn, view);
      return add(type, view, opts);
    };
    const removeSpy = (type: string, fn: Listener, opts?: boolean | EventListenerOptions) =>
      remove(type, wrapped.get(fn) ?? fn, opts);
    vi.spyOn(document, "addEventListener").mockImplementation(
      addSpy as typeof document.addEventListener,
    );
    vi.spyOn(document, "removeEventListener").mockImplementation(
      removeSpy as typeof document.removeEventListener,
    );
  });

  afterEach(() => {
    // Unmount while the spies still map each listener to its view.
    cleanup();
    vi.restoreAllMocks();
    wrapped.clear();
  });

  /** A browser-sent `contextmenu` (a held finger, or a right-click). */
  function nativeMenu(el: Element, x = 250, y = 300) {
    const e = new MouseEvent("contextmenu", {
      clientX: x,
      clientY: y,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(e, NativeMark, { value: true });
    el.dispatchEvent(e);
    return e;
  }

  it("swallows the browser's own menu event during a hold", () => {
    vi.useFakeTimers();
    const { container, menus } = mount();

    touch(container, "touchstart", [[250, 300]]);
    vi.advanceTimersByTime(500);
    const native = nativeMenu(container);

    expect(native.defaultPrevented).toBe(true);
    // The trigger heard the hold's synthetic event, and only that one.
    expect(menus).toHaveLength(1);
    expect(menus[0].isTrusted).toBe(false);
  });

  it("opens the hold at once when the browser's event beats the timer", () => {
    vi.useFakeTimers();
    const { container, sheet, menus } = mount();

    touch(container, "touchstart", [[250, 300]]);
    vi.advanceTimersByTime(300);
    nativeMenu(container);

    expect(sheet.selectStart).toHaveBeenCalledWith({ r: 15, c: 2 });
    expect(menus).toHaveLength(1);
    vi.advanceTimersByTime(500);
    expect(menus).toHaveLength(1);
  });

  it("swallows one that arrives on the lift, within the grace window", () => {
    vi.useFakeTimers();
    const { container, menus } = mount();

    touch(container, "touchstart", [[250, 300]]);
    vi.advanceTimersByTime(500);
    touch(container, "touchend", []);
    vi.advanceTimersByTime(300);
    const native = nativeMenu(container);

    expect(native.defaultPrevented).toBe(true);
    expect(menus).toHaveLength(1);
  });

  it("passes one through once the grace window has passed", () => {
    vi.useFakeTimers();
    const { container, menus } = mount();

    touch(container, "touchstart", [[250, 300]]);
    vi.advanceTimersByTime(500);
    touch(container, "touchend", []);
    vi.advanceTimersByTime(700);
    const native = nativeMenu(container);

    expect(native.defaultPrevented).toBe(false);
    expect(menus).toHaveLength(2);
  });

  it("passes a mouse right-click with no touch around it", () => {
    const { container, menus } = mount();

    const native = nativeMenu(container);

    expect(native.defaultPrevented).toBe(false);
    expect(menus).toEqual([native]);
  });
});
