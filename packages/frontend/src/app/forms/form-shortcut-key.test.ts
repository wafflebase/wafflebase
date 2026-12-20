import { afterEach, describe, expect, it } from "vitest";

import { isShortcutSheetKey } from "./form-shortcut-key";

afterEach(() => {
  document.body.innerHTML = "";
});

const on = (target: Element, init: KeyboardEventInit) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(e, "target", { value: target });
  return e;
};

// jsdom is not a Mac, so Mod is Ctrl.
const modSlash = { key: "/", code: "Slash", ctrlKey: true };

describe("isShortcutSheetKey", () => {
  it("opens on Mod+/ anywhere, even in a text field", () => {
    const input = document.body.appendChild(document.createElement("input"));
    expect(isShortcutSheetKey(on(document.body, modSlash))).toBe(true);
    expect(isShortcutSheetKey(on(input, modSlash))).toBe(true);
  });

  it("keeps ? as an alias outside text fields", () => {
    const input = document.body.appendChild(document.createElement("input"));
    expect(isShortcutSheetKey(on(document.body, { key: "?", shiftKey: true }))).toBe(true);
    expect(isShortcutSheetKey(on(input, { key: "?", shiftKey: true }))).toBe(false);
  });

  it("stays out of dialogs, menus and IME compositions", () => {
    const dialog = document.body.appendChild(document.createElement("div"));
    dialog.setAttribute("role", "dialog");
    const inner = dialog.appendChild(document.createElement("button"));
    expect(isShortcutSheetKey(on(inner, modSlash))).toBe(false);
    expect(isShortcutSheetKey(on(document.body, { ...modSlash, isComposing: true }))).toBe(false);
    expect(isShortcutSheetKey(on(document.body, { ...modSlash, shiftKey: true }))).toBe(false);
  });
});
