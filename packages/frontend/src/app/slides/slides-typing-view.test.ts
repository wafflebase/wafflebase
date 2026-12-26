import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SlidesEditor, TextEditRects } from "@wafflebase/slides";
import { FIT_ZOOM } from "@/app/shared/zoom/zoom-controller";
import { createSlidesZoomController } from "./slides-zoom";

let inset = 0;
const insetListeners = new Set<() => void>();
vi.mock("@/lib/keyboard-viewport", () => ({
  getKeyboardInset: () => inset,
  subscribeKeyboardInset: (cb: () => void) => {
    insetListeners.add(cb);
    return () => insetListeners.delete(cb);
  },
}));
function keyboard(px: number) {
  inset = px;
  for (const cb of [...insetListeners]) cb();
}

import { attachTypingView, typingZoom } from "./slides-typing-view";

describe("typingZoom", () => {
  const base = { rest: 0.2, boxWidth: 1600, caretHeight: 60, viewWidth: 392, fillWidth: true };

  it("never goes below the scale before the keyboard", () => {
    expect(typingZoom({ ...base, rest: 0.6 })).toBe(0.6);
  });
  it("makes small text legible", () => {
    expect(typingZoom({ ...base, caretHeight: 36, fillWidth: false })).toBe(0.5);
  });
  it("fills a phone's width with a narrow box, until its text is comfortable", () => {
    expect(typingZoom({ ...base, boxWidth: 900 })).toBeCloseTo(0.4);
    expect(typingZoom({ ...base, boxWidth: 200 })).toBeCloseTo(32 / 60);
  });
});

describe("attachTypingView", () => {
  let editing = false;
  let rects: TextEditRects;
  let onEditing: () => void;
  let onCaret: (() => void) | null;
  const editor = {
    isTextEditing: () => editing,
    getActiveTextEditor: () =>
      editing
        ? { onCursorMove: (cb: () => void) => ((onCaret = cb), () => (onCaret = null)) }
        : null,
    getTextEditRects: () => (editing ? rects : null),
    onTextEditingChange: (cb: () => void) => ((onEditing = cb), () => {}),
  } as unknown as SlidesEditor;
  const box = (left: number, top: number, w: number, h: number) => ({
    left, top, right: left + w, bottom: top + h,
  });

  function setup() {
    const controller = createSlidesZoomController();
    controller.setFitScale(0.2);
    const scroller = document.createElement("div");
    scroller.getBoundingClientRect = () => ({ ...box(0, 100, 392, 200) }) as DOMRect;
    Object.defineProperty(scroller, "clientWidth", { value: 392 });
    const onTyping = vi.fn();
    const detach = attachTypingView({ editor, controller, scroller, onTyping });
    return { controller, scroller, onTyping, detach };
  }
  const edit = (on: boolean) => {
    editing = on;
    onEditing();
  };

  beforeEach(() => {
    inset = 0;
    insetListeners.clear();
    editing = false;
    onCaret = null;
    rects = { box: box(20, 120, 300, 40), caret: box(20, 125, 0, 8) };
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      disconnect() {}
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("leaves the view alone while no software keyboard is up", () => {
    const { controller, onTyping } = setup();
    edit(true);
    expect(controller.get()).toBe(FIT_ZOOM);
    expect(onTyping).not.toHaveBeenCalled();
  });

  it("zooms for the keyboard and puts the view back when the edit ends", () => {
    const { controller, scroller, onTyping } = setup();
    scroller.scrollTop = 7;
    edit(true);
    keyboard(300);
    expect(controller.get()).toBeCloseTo(18 / 40);
    expect(onTyping).toHaveBeenLastCalledWith(true);
    scroller.scrollTop = 90;
    edit(false);
    expect(controller.get()).toBe(FIT_ZOOM);
    expect(scroller.scrollTop).toBe(7);
    expect(onTyping).toHaveBeenLastCalledWith(false);
  });

  it("puts the view back when the keyboard leaves an open text box", () => {
    const { controller, scroller } = setup();
    scroller.scrollTop = 7;
    edit(true);
    keyboard(300);
    scroller.scrollTop = 90;
    keyboard(0);
    expect(controller.get()).toBe(FIT_ZOOM);
    expect(scroller.scrollTop).toBe(7);
    keyboard(300);
    expect(controller.get()).toBeCloseTo(18 / 40);
  });

  it("scrolls after the caret", () => {
    const { scroller } = setup();
    edit(true);
    keyboard(300);
    // Below the visible part of a box taller than it.
    rects = { box: box(20, 100, 300, 500), caret: box(20, 400, 0, 20) };
    onCaret!();
    expect(scroller.scrollTop).toBe(420 - (300 - 16));
  });

  it("types into a second box at the scale from before the keyboard", () => {
    const { controller } = setup();
    controller.setFitScale(0.6);
    edit(true);
    keyboard(300);
    edit(false);
    // Fit, in what the keyboard left.
    controller.setFitScale(0.25);
    edit(true);
    expect(controller.get()).toBeCloseTo(0.6);
  });
});
