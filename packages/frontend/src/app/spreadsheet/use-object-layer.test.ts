import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isMac } from "@wafflebase/core/keymap";
import { useObjectKeyboardShortcuts } from "./use-object-layer";

/** The platform modifier (⌘ on a Mac, Ctrl elsewhere) of the test host. */
const MOD = isMac ? { metaKey: true } : { ctrlKey: true };

function mount() {
  const onDelete = vi.fn();
  const onDeselect = vi.fn();
  const onUpdate = vi.fn();
  const hook = renderHook(() =>
    useObjectKeyboardShortcuts({
      selectedId: "obj",
      readOnly: false,
      items: [{ id: "obj", offsetX: 100, offsetY: 50 }],
      onDelete,
      onDeselect,
      onUpdate,
    }),
  );
  return { onDelete, onDeselect, onUpdate, hook };
}

function press(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  document.body.dispatchEvent(event);
  return event;
}

describe("useObjectKeyboardShortcuts", () => {
  let unmount: (() => void) | undefined;
  afterEach(() => {
    unmount?.();
    unmount = undefined;
  });

  it("deletes the selected object on a bare Delete or Backspace", () => {
    for (const key of ["Delete", "Backspace"]) {
      const m = mount();
      const event = press(key);
      expect(m.onDelete).toHaveBeenCalledWith("obj");
      expect(event.defaultPrevented).toBe(true);
      m.hook.unmount();
    }
  });

  it("does not delete on Mod+Backspace or Alt+Backspace", () => {
    const m = mount();
    unmount = m.hook.unmount;
    press("Backspace", MOD);
    press("Backspace", { altKey: true });
    expect(m.onDelete).not.toHaveBeenCalled();
  });

  it("nudges 1px on an arrow and 10px on Shift+arrow", () => {
    const m = mount();
    unmount = m.hook.unmount;
    press("ArrowRight");
    expect(m.onUpdate).toHaveBeenLastCalledWith("obj", {
      offsetX: 101,
      offsetY: 50,
    });
    press("ArrowUp", { shiftKey: true });
    expect(m.onUpdate).toHaveBeenLastCalledWith("obj", {
      offsetX: 100,
      offsetY: 40,
    });
  });

  it("leaves Mod and Alt arrows alone", () => {
    const m = mount();
    unmount = m.hook.unmount;
    const modArrow = press("ArrowLeft", MOD);
    press("ArrowLeft", { altKey: true });
    expect(m.onUpdate).not.toHaveBeenCalled();
    expect(modArrow.defaultPrevented).toBe(false);
  });

  it("ignores IME keydowns and keys another handler consumed", () => {
    const m = mount();
    unmount = m.hook.unmount;
    press("Backspace", { isComposing: true });
    press("Process", { keyCode: 229 });
    const consumed = new KeyboardEvent("keydown", {
      key: "Delete",
      bubbles: true,
      cancelable: true,
    });
    consumed.preventDefault();
    document.body.dispatchEvent(consumed);
    expect(m.onDelete).not.toHaveBeenCalled();
  });

  it("deselects on a bare Esc only", () => {
    const m = mount();
    unmount = m.hook.unmount;
    press("Escape", { shiftKey: true });
    expect(m.onDeselect).not.toHaveBeenCalled();
    const esc = press("Escape");
    expect(m.onDeselect).toHaveBeenCalledTimes(1);
    expect(esc.defaultPrevented).toBe(true);
  });
});
