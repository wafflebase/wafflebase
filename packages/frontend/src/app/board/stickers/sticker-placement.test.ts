// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SYNTHETIC_SLIDE_ID } from "@wafflebase/board";
import type { SlidesEditor, SlidesStore } from "@wafflebase/slides";
import { createHandTool } from "../board-hand";
import { stickerPath, type BoardSticker } from "./catalog";
import { attachStickerPlacement, stickerFrame } from "./sticker-placement";
import { createStickerTool } from "./sticker-tool";

// Not catalogue entries, so these tests do not depend on its contents.
const SQUARE: BoardSticker = { id: "square", category: "animals", name: "Square", w: 256, h: 256 };
const OTHER: BoardSticker = { ...SQUARE, id: "other", name: "Other" };

function fakeEditor() {
  let mode: string | null = null;
  let editing = false;
  const modeSubs = new Set<() => void>();
  return {
    getInsertMode: () => mode,
    setInsertMode: (m: string | null) => {
      mode = m;
      modeSubs.forEach((cb) => cb());
    },
    onInsertModeChange: (cb: () => void) => {
      modeSubs.add(cb);
      return () => modeSubs.delete(cb);
    },
    isTextEditing: () => editing,
    setEditing: (on: boolean) => (editing = on),
    exitTextEditing: vi.fn(() => (editing = false)),
    clearSelectionAndScope: vi.fn(),
    setSelection: vi.fn(),
  };
}

function fakeRitual() {
  let mode = "none";
  const subs = new Set<() => void>();
  return {
    get: () => ({ mode }),
    setMode: (next: string) => {
      if (next === mode) return;
      mode = next;
      subs.forEach((cb) => cb());
    },
    subscribe: (cb: () => void) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
  };
}

type Scene = ReturnType<typeof setup>;
let cleanup: (() => void) | null = null;

function setup() {
  const container = document.createElement("div");
  const canvas = document.createElement("canvas");
  const overlay = document.createElement("div");
  const chrome = document.createElement("div");
  container.append(canvas, overlay, chrome);
  document.body.appendChild(container);

  // Stands in for `board-view.tsx`'s pan claim, registered before attach.
  const space = { down: false };
  container.addEventListener(
    "pointerdown",
    (e) => {
      if (!space.down) return;
      e.preventDefault();
      e.stopPropagation();
    },
    { capture: true },
  );

  const viewport = { panX: 100, panY: 50, zoom: 2 };
  const store = { batch: vi.fn((fn: () => void) => fn()), addElement: vi.fn(() => "new") };
  const editor = fakeEditor();
  const tool = createStickerTool();
  tool.pick(SQUARE);
  tool.set(false);
  const others = {
    hand: createHandTool(),
    sectionTool: createHandTool(),
    laser: createHandTool(),
    lasso: createHandTool(),
  };
  const ritualTool = fakeRitual();
  const beforePlace = vi.fn();
  const detach = attachStickerPlacement({
    container,
    canvas,
    overlay,
    store: store as unknown as SlidesStore,
    editor: editor as unknown as SlidesEditor,
    tool,
    getViewport: () => viewport,
    getCanvasRect: () => ({ left: 10, top: 20 }),
    beforePlace,
    ...others,
    ritualTool,
  });
  const preview = container.querySelector("img")!;
  cleanup = detach;
  return { container, canvas, overlay, chrome, space, viewport, store, editor, tool, others, ritualTool, detach, preview, beforePlace };
}

function fire(
  target: EventTarget,
  type: string,
  init: PointerEventInit & { at?: number } = {},
): PointerEvent {
  const { at, ...rest } = init;
  const e = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: "mouse",
    ...rest,
  });
  if (at !== undefined) Object.defineProperty(e, "timeStamp", { value: at });
  target.dispatchEvent(e);
  return e;
}

const touch = (target: EventTarget, type: string, x: number, y: number, at = 0, pointerId = 1) =>
  fire(target, type, { clientX: x, clientY: y, at, pointerId, pointerType: "touch" });

const press = (target: EventTarget, key: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => setTimeout(cb, 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
});

afterEach(() => {
  cleanup?.();
  cleanup = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("stickerFrame", () => {
  const sticker = (w: number, h: number) => ({ ...SQUARE, w, h });

  it("puts 120 px on the longer side, keeps the aspect and centres", () => {
    expect(stickerFrame(sticker(256, 256), { x: 0, y: 0 })).toEqual({
      x: -60, y: -60, w: 120, h: 120, rotation: 0,
    });
    expect(stickerFrame(sticker(200, 100), { x: 100, y: 100 })).toEqual({
      x: 40, y: 70, w: 120, h: 60, rotation: 0,
    });
    expect(stickerFrame(sticker(50, 100), { x: 0, y: 0 })).toEqual({
      x: -30, y: -60, w: 60, h: 120, rotation: 0,
    });
  });
});

describe("mouse and pen", () => {
  it("places one image centred on the pointer, claims the press and stays armed", () => {
    const s = setup();
    s.tool.pick(OTHER);
    const editorListener = vi.fn();
    s.canvas.addEventListener("pointerdown", editorListener);
    // Canvas-local (300, 250) at pan (100, 50), zoom 2 → world (100, 100).
    const e = fire(s.canvas, "pointerdown", { clientX: 310, clientY: 270 });
    expect(e.defaultPrevented).toBe(true);
    expect(editorListener).not.toHaveBeenCalled();
    expect(s.store.batch).toHaveBeenCalledTimes(1);
    expect(s.store.addElement).toHaveBeenCalledTimes(1);
    expect(s.store.addElement).toHaveBeenCalledWith(SYNTHETIC_SLIDE_ID, {
      type: "image",
      frame: { x: 40, y: 40, w: 120, h: 120, rotation: 0 },
      data: { src: stickerPath("other"), alt: "Other" },
    });
    expect(s.tool.get()).toBe(true);
    expect(s.editor.setSelection).not.toHaveBeenCalled();
  });

  it("places over the overlay and with a pen, one undo unit per press", () => {
    const s = setup();
    s.tool.set(true);
    const handle = s.overlay.appendChild(document.createElement("div"));
    fire(handle, "pointerdown");
    fire(s.canvas, "pointerdown", { pointerType: "pen", clientX: 50 });
    expect(s.store.batch).toHaveBeenCalledTimes(2);
  });

  it("places one sticker for a double click, two for two slow presses", () => {
    const s = setup();
    s.tool.set(true);
    fire(s.canvas, "pointerdown", { at: 1000 });
    fire(s.canvas, "pointerdown", { at: 1200 });
    expect(s.store.batch).toHaveBeenCalledTimes(1);
    fire(s.canvas, "pointerdown", { at: 2000 });
    expect(s.store.batch).toHaveBeenCalledTimes(2);
  });

  it("places two for fast presses apart, one for a double tap", () => {
    const s = setup();
    s.tool.set(true);
    fire(s.canvas, "pointerdown", { at: 1000 });
    fire(s.canvas, "pointerdown", { at: 1100, clientX: 40 });
    expect(s.store.batch).toHaveBeenCalledTimes(2);
    for (const at of [5000, 5200]) {
      touch(s.canvas, "pointerdown", 90, 90, at);
      touch(s.canvas, "pointerup", 90, 90, at + 50);
    }
    expect(s.store.batch).toHaveBeenCalledTimes(3);
  });

  it("disarms when the canvas menu opens", () => {
    const s = setup();
    s.tool.set(true);
    fire(s.canvas, "contextmenu", { button: 2 });
    expect(s.tool.get()).toBe(false);
  });

  it("does not take a second finger for a tap when the first was down before arming", () => {
    const s = setup();
    touch(s.canvas, "pointerdown", 10, 10, 0, 1);
    s.tool.set(true);
    touch(s.canvas, "pointerdown", 60, 60, 10, 2);
    touch(s.canvas, "pointerup", 60, 60, 20, 2);
    expect(s.store.batch).not.toHaveBeenCalled();
  });

  it("claims a double click, so it never enters text edit or crop", () => {
    const s = setup();
    const editorListener = vi.fn();
    s.canvas.addEventListener("dblclick", editorListener);
    fire(s.canvas, "dblclick");
    expect(editorListener).toHaveBeenCalledTimes(1);
    s.tool.set(true);
    fire(s.canvas, "dblclick");
    expect(editorListener).toHaveBeenCalledTimes(1);
  });

  it("leaves alone a pan, other buttons, chrome, and everything while disarmed", () => {
    const s = setup();
    const down = vi.fn();
    s.container.addEventListener("pointerdown", down);
    fire(s.canvas, "pointerdown");
    s.tool.set(true);
    fire(s.canvas, "pointerdown", { button: 1 });
    fire(s.canvas, "pointerdown", { button: 2 });
    fire(s.chrome, "pointerdown");
    expect(down).toHaveBeenCalledTimes(4);
    s.space.down = true;
    fire(s.canvas, "pointerdown");
    expect(s.store.addElement).not.toHaveBeenCalled();
  });
});

describe("touch", () => {
  it("a tap places on release and the press is not claimed", () => {
    const s = setup();
    s.tool.set(true);
    const e = touch(s.canvas, "pointerdown", 310, 270, 0);
    expect(e.defaultPrevented).toBe(false);
    expect(s.store.addElement).not.toHaveBeenCalled();
    touch(s.canvas, "pointerup", 310, 270, 100);
    expect(s.store.batch).toHaveBeenCalledTimes(1);
    expect(s.store.addElement).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ frame: { x: 40, y: 40, w: 120, h: 120, rotation: 0 } }),
    );
  });

  it("still sees a tap whose events are stopped below window", () => {
    const s = setup();
    s.container.addEventListener("pointerdown", (e) => e.stopPropagation(), { capture: true });
    const stop = (e: Event) => e.stopPropagation();
    document.addEventListener("pointerup", stop, true);
    s.tool.set(true);
    touch(s.canvas, "pointerdown", 0, 0, 0);
    touch(s.canvas, "pointerup", 0, 0, 50);
    document.removeEventListener("pointerup", stop, true);
    expect(s.store.addElement).toHaveBeenCalledTimes(1);
  });

  it("a pan places nothing, even one that returns to its start", () => {
    const s = setup();
    s.tool.set(true);
    touch(s.canvas, "pointerdown", 0, 0, 0);
    touch(s.canvas, "pointermove", 40, 0, 20);
    touch(s.canvas, "pointermove", 0, 0, 40);
    touch(s.canvas, "pointerup", 0, 0, 60);
    expect(s.store.addElement).not.toHaveBeenCalled();
  });

  it("a long press, a cancel and a tap on chrome place nothing", () => {
    const s = setup();
    s.tool.set(true);
    touch(s.canvas, "pointerdown", 0, 0, 0);
    touch(s.canvas, "pointerup", 0, 0, 450);
    touch(s.canvas, "pointerdown", 0, 0, 500);
    touch(s.canvas, "pointercancel", 0, 0, 510);
    touch(s.chrome, "pointerdown", 0, 0, 600);
    touch(s.chrome, "pointerup", 0, 0, 610);
    expect(s.store.addElement).not.toHaveBeenCalled();
  });

  it("two fingers place nothing, and the next tap works again", () => {
    const s = setup();
    s.tool.set(true);
    touch(s.canvas, "pointerdown", 0, 0, 0, 1);
    touch(s.canvas, "pointerdown", 50, 0, 10, 2);
    touch(s.canvas, "pointerup", 0, 0, 20, 1);
    // A finger landing while the other is still down is not a tap either.
    touch(s.canvas, "pointerdown", 0, 0, 30, 3);
    touch(s.canvas, "pointerup", 0, 0, 40, 3);
    touch(s.canvas, "pointerup", 50, 0, 50, 2);
    expect(s.store.addElement).not.toHaveBeenCalled();
    touch(s.canvas, "pointerdown", 0, 0, 60, 4);
    touch(s.canvas, "pointerup", 0, 0, 70, 4);
    expect(s.store.addElement).toHaveBeenCalledTimes(1);
  });
});

describe("preview", () => {
  const shown = (s: Scene) => s.preview.style.display !== "none";

  it("follows a mouse over the scene and hides elsewhere", () => {
    const s = setup();
    fire(s.canvas, "pointermove", { clientX: 310, clientY: 270 });
    expect(shown(s)).toBe(false);
    s.tool.set(true);
    fire(s.canvas, "pointermove", { clientX: 310, clientY: 270 });
    expect(shown(s)).toBe(true);
    const { left, top, width, height, pointerEvents } = s.preview.style;
    expect({ left, top, width, height, pointerEvents }).toEqual({
      left: "180px", top: "130px", width: "240px", height: "240px", pointerEvents: "none",
    });
    expect(s.preview.getAttribute("aria-hidden")).toBe("true");
    expect(s.preview.getAttribute("alt")).toBe("");
    fire(s.chrome, "pointermove");
    expect(shown(s)).toBe(false);
    fire(s.canvas, "pointermove");
    fire(s.container, "pointerleave", { bubbles: false });
    expect(shown(s)).toBe(false);
    fire(s.canvas, "pointermove");
    touch(s.canvas, "pointermove", 0, 0);
    expect(shown(s)).toBe(false);
    fire(s.canvas, "pointermove");
    s.tool.set(false);
    expect(shown(s)).toBe(false);
  });

  it("rescales after a wheel zoom and swaps with the sticker", async () => {
    const s = setup();
    s.tool.set(true);
    fire(s.canvas, "pointermove", { clientX: 310, clientY: 270 });
    s.canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, ctrlKey: true }));
    s.viewport.zoom = 1;
    await vi.waitFor(() => expect(s.preview.style.width).toBe("120px"));
    expect(s.preview.style.left).toBe("240px");
    s.tool.pick(OTHER);
    expect(s.preview.getAttribute("src")).toBe(stickerPath("other"));
    expect(shown(s)).toBe(true);
  });
});

describe("one live tool at a time", () => {
  it("arming ends every other tool, a text edit and the selection", () => {
    const s = setup();
    for (const t of Object.values(s.others)) t.set(true);
    s.ritualTool.setMode("stamp");
    s.editor.setInsertMode("rect");
    s.editor.setEditing(true);
    s.tool.set(true);
    for (const t of Object.values(s.others)) expect(t.get()).toBe(false);
    expect(s.ritualTool.get().mode).toBe("none");
    expect(s.editor.getInsertMode()).toBe(null);
    expect(s.editor.exitTextEditing).toHaveBeenCalledTimes(1);
    expect(s.editor.clearSelectionAndScope).toHaveBeenCalledTimes(1);
    expect(s.tool.get()).toBe(true);
    expect(s.canvas.dataset.boardSticker).toBe("");
    expect(s.overlay.dataset.boardSticker).toBe("");
  });

  it("any other tool disarms it", () => {
    const s = setup();
    const arm = [
      ...Object.values(s.others).map((t) => () => t.set(true)),
      () => s.ritualTool.setMode("comment"),
      () => s.editor.setInsertMode("freeform"),
    ];
    for (const other of arm) {
      s.tool.set(true);
      other();
      expect(s.tool.get()).toBe(false);
      expect(s.canvas.dataset.boardSticker).toBeUndefined();
    }
  });
});

describe("keys", () => {
  it("Escape disarms and is claimed, unless composing or already taken", () => {
    const s = setup();
    expect(press(document.body, "Escape").defaultPrevented).toBe(false);
    s.tool.set(true);
    press(document.body, "Escape", { isComposing: true });
    expect(s.tool.get()).toBe(true);
    const take = (e: Event) => e.preventDefault();
    document.body.addEventListener("keydown", take);
    press(document.body, "Escape");
    document.body.removeEventListener("keydown", take);
    expect(s.tool.get()).toBe(true);
    expect(press(document.body, "Escape").defaultPrevented).toBe(true);
    expect(s.tool.get()).toBe(false);
  });

  it("V and S disarm without being swallowed, before the board acts on them", () => {
    const s = setup();
    const armedAtBoard: boolean[] = [];
    const board = (e: Event) => {
      armedAtBoard.push(s.tool.get());
      // S opens the new sticky for typing.
      s.editor.setEditing(true);
      e.stopPropagation();
    };
    document.addEventListener("keydown", board, true);
    for (const key of ["v", "s"]) {
      s.editor.setEditing(false);
      s.tool.set(true);
      press(document.body, key);
      expect(s.tool.get()).toBe(false);
    }
    document.removeEventListener("keydown", board, true);
    expect(armedAtBoard).toEqual([false, false]);
  });

  it("ignores other keys, text fields and a live text edit", () => {
    const s = setup();
    const input = document.body.appendChild(document.createElement("input"));
    s.tool.set(true);
    press(document.body, "q");
    press(document.body, "v", { metaKey: true });
    press(input, "v");
    s.editor.setEditing(true);
    press(document.body, "v");
    expect(s.tool.get()).toBe(true);
  });
});

it("detach disarms and removes the preview, attributes and listeners", () => {
  const s = setup();
  s.tool.set(true);
  s.detach();
  expect(s.tool.get()).toBe(false);
  expect(s.container.querySelector("img")).toBeNull();
  expect(s.canvas.dataset.boardSticker).toBeUndefined();
  s.tool.set(true);
  fire(s.canvas, "pointerdown");
  touch(s.canvas, "pointerdown", 0, 0, 0);
  touch(s.canvas, "pointerup", 0, 0, 10);
  press(document.body, "Escape");
  s.others.hand.set(true);
  expect(s.store.addElement).not.toHaveBeenCalled();
  expect(s.canvas.dataset.boardSticker).toBeUndefined();
  expect(s.tool.get()).toBe(true);
});

describe("beforePlace", () => {
  it("runs before the element is added, so the host can hold the viewport", () => {
    const s = setup();
    s.tool.set(true);
    fire(s.canvas, "pointerdown", { clientX: 110, clientY: 120 });
    expect(s.beforePlace).toHaveBeenCalledTimes(1);
    expect(s.beforePlace.mock.invocationCallOrder[0]).toBeLessThan(
      s.store.batch.mock.invocationCallOrder[0],
    );
  });
});
