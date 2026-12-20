import { describe, expect, it } from "vitest";
import { isModK } from "@/components/quick-switcher/mod-k";

const key = (init: KeyboardEventInit & { keyCode?: number }) => {
  const e = new KeyboardEvent("keydown", { cancelable: true, ...init });
  if (init.keyCode !== undefined) {
    Object.defineProperty(e, "keyCode", { value: init.keyCode });
  }
  return e;
};

describe("isModK", () => {
  it("takes Cmd+K on a Mac and Ctrl+K elsewhere", () => {
    expect(isModK(key({ key: "k", code: "KeyK", metaKey: true }), true)).toBe(true);
    expect(isModK(key({ key: "K", code: "KeyK", ctrlKey: true }), false)).toBe(true);
  });

  it("leaves a Mac's Ctrl+K to the text field (kill-line)", () => {
    expect(isModK(key({ key: "k", code: "KeyK", ctrlKey: true }), true)).toBe(false);
    expect(isModK(key({ key: "k", code: "KeyK", metaKey: true }), false)).toBe(false);
  });

  it("reads the physical key on a non-Latin layout", () => {
    // A Korean layout types ㅏ on the K key.
    expect(isModK(key({ key: "ㅏ", code: "KeyK", metaKey: true }), true)).toBe(true);
    expect(isModK(key({ key: "л", code: "KeyK", ctrlKey: true }), false)).toBe(true);
  });

  it("ignores K without exactly Mod, or with other modifiers", () => {
    expect(isModK(key({ key: "k", code: "KeyK" }))).toBe(false);
    expect(
      isModK(key({ key: "k", code: "KeyK", ctrlKey: true, shiftKey: true })),
    ).toBe(false);
    expect(
      isModK(key({ key: "k", code: "KeyK", ctrlKey: true, altKey: true })),
    ).toBe(false);
    expect(isModK(key({ key: "j", code: "KeyJ", ctrlKey: true }))).toBe(false);
  });

  it("leaves an IME composition or an already handled event alone", () => {
    expect(
      isModK(key({ key: "k", code: "KeyK", ctrlKey: true, isComposing: true })),
    ).toBe(false);
    expect(
      isModK(key({ key: "Process", code: "KeyK", ctrlKey: true, keyCode: 229 })),
    ).toBe(false);
    const handled = key({ key: "k", code: "KeyK", ctrlKey: true });
    handled.preventDefault();
    expect(isModK(handled)).toBe(false);
  });
});
