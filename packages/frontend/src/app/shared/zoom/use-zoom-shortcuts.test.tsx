import { afterEach, describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { FIT_ZOOM, createZoomController } from "./zoom-controller";
import { ZOOM_RANGES } from "./zoom-ladder";
import {
  isZoomShortcutTarget,
  useZoomShortcuts,
  zoomShortcutAction,
} from "./use-zoom-shortcuts";

const key = (k: string, code: string, mods: Partial<KeyboardEventInit> = {}) => ({
  key: k,
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("zoomShortcutAction", () => {
  it("maps Mod+= / Mod++ / Mod+- / Mod+0 with ⌘ on Apple", () => {
    expect(zoomShortcutAction(key("=", "Equal", { metaKey: true }), true)).toBe("in");
    expect(zoomShortcutAction(key("+", "Equal", { metaKey: true, shiftKey: true }), true)).toBe("in");
    expect(zoomShortcutAction(key("-", "Minus", { metaKey: true }), true)).toBe("out");
    expect(zoomShortcutAction(key("0", "Digit0", { metaKey: true }), true)).toBe("reset");
  });

  it("accepts the numpad", () => {
    expect(zoomShortcutAction(key("+", "NumpadAdd", { ctrlKey: true }), false)).toBe("in");
    expect(zoomShortcutAction(key("-", "NumpadSubtract", { ctrlKey: true }), false)).toBe("out");
  });

  it("uses Ctrl, not ⌘, off Apple — and the reverse", () => {
    expect(zoomShortcutAction(key("=", "Equal", { ctrlKey: true }), false)).toBe("in");
    expect(zoomShortcutAction(key("=", "Equal", { metaKey: true }), false)).toBeNull();
    expect(zoomShortcutAction(key("=", "Equal", { ctrlKey: true }), true)).toBeNull();
  });

  // Alt is the Tauri page-zoom chord (CmdOrCtrl+Alt+=) and must stay out.
  it("ignores Alt chords and plain keys", () => {
    expect(zoomShortcutAction(key("=", "Equal", { metaKey: true, altKey: true }), true)).toBeNull();
    expect(zoomShortcutAction(key("=", "Equal"), true)).toBeNull();
    expect(zoomShortcutAction(key("a", "KeyA", { metaKey: true }), true)).toBeNull();
  });
});

describe("isZoomShortcutTarget", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  function mount(html: string): HTMLElement {
    document.body.innerHTML = html;
    return document.body;
  }

  it("claims the body and ordinary elements", () => {
    mount(`<button id="b">x</button>`);
    expect(isZoomShortcutTarget(document.body)).toBe(true);
    expect(isZoomShortcutTarget(document.getElementById("b"))).toBe(true);
  });

  it("leaves text entry outside a zoom surface to the browser", () => {
    mount(`<input id="i" /><textarea id="t"></textarea><div id="c" contenteditable="true"><span id="s">x</span></div>`);
    expect(isZoomShortcutTarget(document.getElementById("i"))).toBe(false);
    expect(isZoomShortcutTarget(document.getElementById("t"))).toBe(false);
    expect(isZoomShortcutTarget(document.getElementById("s"))).toBe(false);
  });

  it("claims text entry inside a zoom surface (the editor's own inputs)", () => {
    mount(`<div data-zoom-surface><textarea id="ime"></textarea><div contenteditable="true"><span id="cm">x</span></div></div>`);
    expect(isZoomShortcutTarget(document.getElementById("ime"))).toBe(true);
    expect(isZoomShortcutTarget(document.getElementById("cm"))).toBe(true);
  });

  it("does not treat contenteditable=false as text entry", () => {
    mount(`<div contenteditable="false"><span id="s">x</span></div>`);
    expect(isZoomShortcutTarget(document.getElementById("s"))).toBe(true);
  });
});

describe("useZoomShortcuts", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  const controller = () =>
    createZoomController({ range: ZOOM_RANGES.slides, resetTo: FIT_ZOOM, supportsFit: true });

  function press(target: EventTarget, init: KeyboardEventInit): KeyboardEvent {
    const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(e);
    return e;
  }

  it("steps and resets the controller, consuming the key", () => {
    const c = controller();
    c.setFitScale(0.43);
    renderHook(() => useZoomShortcuts(c, { isApple: true }));
    const e = press(document.body, { key: "=", code: "Equal", metaKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(c.get()).toBe(0.5);
    expect(c.getSource()).toBe("shortcut");
    press(document.body, { key: "-", code: "Minus", metaKey: true, repeat: true });
    expect(c.get()).toBe(0.25);
    press(document.body, { key: "0", code: "Digit0", metaKey: true });
    expect(c.get()).toBe(FIT_ZOOM);
  });

  // A ctrl+scroll over the toolbar page-zooms the whole app, and the reflex
  // to undo it is Mod+0. When the document is already at its opening view
  // there is nothing of ours to reset, so the key reaches the browser.
  it("lets Mod+0 through to the browser when already at the opening view", () => {
    const c = controller();
    renderHook(() => useZoomShortcuts(c, { isApple: true }));
    const e = press(document.body, { key: "0", code: "Digit0", metaKey: true });
    expect(e.defaultPrevented).toBe(false);
    expect(c.get()).toBe(FIT_ZOOM);
  });

  // A host can stand the chords down for a mode the hook cannot see, e.g.
  // a board image crop that owns the keyboard.
  it("leaves a key to the host's own gate", () => {
    const c = controller();
    let cropping = true;
    renderHook(() => useZoomShortcuts(c, { isApple: true, shouldHandle: () => !cropping }));
    const e = press(document.body, { key: "=", code: "Equal", metaKey: true });
    expect(e.defaultPrevented).toBe(false);
    expect(c.get()).toBe(FIT_ZOOM);
    cropping = false;
    press(document.body, { key: "=", code: "Equal", metaKey: true });
    expect(c.get()).not.toBe(FIT_ZOOM);
  });

  it("does not consume a chord aimed at a title field", () => {
    const c = controller();
    document.body.innerHTML = `<input id="title" />`;
    renderHook(() => useZoomShortcuts(c, { isApple: true }));
    const e = press(document.getElementById("title")!, { key: "=", code: "Equal", metaKey: true });
    expect(e.defaultPrevented).toBe(false);
    expect(c.get()).toBe(FIT_ZOOM);
  });

  it("zooms from the editor's hidden input inside the surface", () => {
    const c = controller();
    document.body.innerHTML = `<div data-zoom-surface><textarea id="ime"></textarea></div>`;
    renderHook(() => useZoomShortcuts(c, { isApple: true }));
    const e = press(document.getElementById("ime")!, { key: "=", code: "Equal", metaKey: true });
    expect(e.defaultPrevented).toBe(true);
    expect(c.get()).not.toBe(FIT_ZOOM);
  });

  it("does nothing when disabled, without a controller, or after unmount", () => {
    const c = controller();
    const { rerender, unmount } = renderHook(
      ({ enabled }) => useZoomShortcuts(c, { enabled, isApple: true }),
      { initialProps: { enabled: false } },
    );
    expect(press(document.body, { key: "=", code: "Equal", metaKey: true }).defaultPrevented).toBe(false);
    rerender({ enabled: true });
    expect(press(document.body, { key: "=", code: "Equal", metaKey: true }).defaultPrevented).toBe(true);
    unmount();
    const before = c.get();
    expect(press(document.body, { key: "=", code: "Equal", metaKey: true }).defaultPrevented).toBe(false);
    expect(c.get()).toBe(before);

    renderHook(() => useZoomShortcuts(null, { isApple: true }));
    expect(press(document.body, { key: "=", code: "Equal", metaKey: true }).defaultPrevented).toBe(false);
  });

  it("leaves a key someone already handled alone", () => {
    const c = controller();
    const first = (e: Event) => e.preventDefault();
    window.addEventListener("keydown", first, true);
    renderHook(() => useZoomShortcuts(c, { isApple: true }));
    press(document.body, { key: "=", code: "Equal", metaKey: true });
    window.removeEventListener("keydown", first, true);
    expect(c.get()).toBe(FIT_ZOOM);
  });
});
