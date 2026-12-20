import { describe, expect, it } from "vitest";
import {
  CHAT_SHORTCUT_CATEGORIES,
  CHAT_SHORTCUTS,
  chatShortcut,
} from "@/app/chat/chat-shortcuts";
import { formatCombo } from "@wafflebase/core/keymap";
import { modalSurfaceOpen } from "@/components/quick-switcher/mod-k";

const key = (init: KeyboardEventInit & { keyCode?: number }) => {
  const e = new KeyboardEvent("keydown", { cancelable: true, ...init });
  if (init.keyCode !== undefined) {
    Object.defineProperty(e, "keyCode", { value: init.keyCode });
  }
  return e;
};

describe("chatShortcut", () => {
  it("maps Alt+arrows to channel moves, with Shift for unread", () => {
    expect(chatShortcut(key({ key: "ArrowUp", altKey: true }))).toBe("prev");
    expect(chatShortcut(key({ key: "ArrowDown", altKey: true }))).toBe("next");
    expect(
      chatShortcut(key({ key: "ArrowUp", altKey: true, shiftKey: true })),
    ).toBe("prev-unread");
    expect(
      chatShortcut(key({ key: "ArrowDown", altKey: true, shiftKey: true })),
    ).toBe("next-unread");
  });

  it("leaves Mod+K to the shell's quick switcher", () => {
    expect(chatShortcut(key({ key: "k", metaKey: true }))).toBeNull();
    expect(
      chatShortcut(key({ key: "ㅏ", code: "KeyK", ctrlKey: true })),
    ).toBeNull();
  });

  it("maps Shift+Esc to mark everything read, and only that combination", () => {
    expect(chatShortcut(key({ key: "Escape", shiftKey: true }))).toBe(
      "mark-all-read",
    );
    expect(chatShortcut(key({ key: "Escape" }))).toBeNull();
    expect(
      chatShortcut(key({ key: "Escape", shiftKey: true, metaKey: true })),
    ).toBeNull();
  });

  it("ignores near misses", () => {
    expect(chatShortcut(key({ key: "ArrowUp" }))).toBeNull();
    expect(
      chatShortcut(key({ key: "ArrowUp", altKey: true, metaKey: true })),
    ).toBeNull();
    expect(chatShortcut(key({ key: "ArrowLeft", altKey: true }))).toBeNull();
    expect(
      chatShortcut(key({ key: "k", metaKey: true, shiftKey: true })),
    ).toBeNull();
    expect(
      chatShortcut(key({ key: "k", metaKey: true, altKey: true })),
    ).toBeNull();
  });

  it("leaves a key something else already handled", () => {
    const e = key({ key: "ArrowUp", altKey: true });
    e.preventDefault();
    expect(chatShortcut(e)).toBeNull();
  });

  it("leaves an IME composition alone", () => {
    expect(
      chatShortcut(key({ key: "k", metaKey: true, isComposing: true })),
    ).toBeNull();
    expect(
      chatShortcut(key({ key: "Process", altKey: true, keyCode: 229 })),
    ).toBeNull();
  });
});

describe("modalSurfaceOpen", () => {
  it.each(["dialog", "alertdialog", "menu", "listbox"])(
    "is true while a %s is in the DOM",
    (role) => {
      const doc = document.implementation.createHTMLDocument("t");
      expect(modalSurfaceOpen(doc)).toBe(false);
      const el = doc.createElement("div");
      el.setAttribute("role", role);
      doc.body.append(el);
      expect(modalSurfaceOpen(doc)).toBe(true);
    },
  );
});

describe("chat shortcut sheet", () => {
  it("maps Mod+/ to the sheet", () => {
    expect(chatShortcut(key({ key: "/", code: "Slash", metaKey: true }))).toBe("help");
    expect(chatShortcut(key({ key: "/", code: "Slash", ctrlKey: true }))).toBe("help");
    expect(chatShortcut(key({ key: "/" }))).toBeNull();
  });

  it("writes combos the platform's way", () => {
    expect(formatCombo("Mod+K", true)).toBe("⌘K");
    expect(formatCombo("Alt+Shift+↑", true)).toBe("⌥⇧↑");
    expect(formatCombo("Mod+K", false)).toBe("Ctrl+K");
    expect(formatCombo("Alt+Shift+↑", false)).toBe("Alt+Shift+↑");
  });

  it("lists the formatting syntax and its keys", () => {
    expect(CHAT_SHORTCUT_CATEGORIES).toContain("Formatting");
    const formatting = CHAT_SHORTCUTS.filter((s) => s.category === "Formatting");
    const keys = formatting.flatMap((s) => s.keys);
    for (const k of ["Mod+B", "*bold*", "Mod+I", "_italic_", "Mod+Shift+X", "Mod+E", "```", "> quote"]) {
      expect(keys).toContain(k);
    }
    expect(CHAT_SHORTCUTS.flatMap((s) => s.keys)).toContain("Mod+Enter");
  });

  it("lists every key the page binds, and Mod+K, which the shell binds", () => {
    const keys = CHAT_SHORTCUTS.flatMap((s) => s.keys);
    for (const k of ["Mod+K", "Alt+↑", "Alt+Shift+↓", "Mod+/", "↑", "Home"]) {
      expect(keys).toContain(k);
    }
  });
});
