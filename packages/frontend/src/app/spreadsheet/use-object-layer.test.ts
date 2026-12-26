import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isMac } from "@wafflebase/core/keymap";
import { isObjectKeyEvent, useObjectKeyboardShortcuts } from "./use-object-layer";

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

describe("keys pressed on what is over the grid", () => {
  it.each([
    ["a panel", "<aside><button></button></aside>"],
    ["an open list", '<div role="listbox"><button></button></div>'],
    ["a dialog", '<div role="dialog"><button></button></div>'],
  ])("belong to %s, not to the object", (_, html) => {
    document.body.innerHTML = html;
    const seen: boolean[] = [];
    const listen = (event: KeyboardEvent) => seen.push(isObjectKeyEvent(event));
    document.addEventListener("keydown", listen, true);
    for (const target of [document.querySelector("button")!, document.body]) {
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }),
      );
    }
    document.removeEventListener("keydown", listen, true);
    document.body.innerHTML = "";
    expect(seen).toEqual([false, true]);
  });
});

describe("typing with an object selected", () => {
  it.each(["a", "가", "5", "F2"])("%s goes to the cell and lets go of it", (key) => {
    const m = mount();
    const event = press(key);
    expect(m.onDeselect).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(false);
    m.hook.unmount();
  });

  it("keeps the object for Space on a button over the grid", () => {
    const m = mount();
    document.body.innerHTML = "<div data-sheet-container><button></button></div>";
    document
      .querySelector("button")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    expect(m.onDeselect).not.toHaveBeenCalled();
    document.body.innerHTML = "";
    m.hook.unmount();
  });

  it("keeps the object for a shortcut", () => {
    const m = mount();
    press("c", MOD);
    expect(m.onDeselect).not.toHaveBeenCalled();
    m.hook.unmount();
  });
});
