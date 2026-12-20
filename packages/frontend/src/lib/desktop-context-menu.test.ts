import { afterEach, describe, expect, it } from "vitest";
import {
  installDesktopContextMenuGuard,
  keepsNativeContextMenu,
} from "./desktop-context-menu";

const noSelection = { isCollapsed: true, toString: () => "" };
const selected = (text: string) => ({ isCollapsed: false, toString: () => text });

afterEach(() => {
  document.body.innerHTML = "";
  document.getSelection()?.removeAllRanges();
});

describe("keepsNativeContextMenu", () => {
  it("drops the menu over plain page chrome", () => {
    const div = document.createElement("div");
    expect(keepsNativeContextMenu(div, noSelection)).toBe(false);
    expect(keepsNativeContextMenu(null, null)).toBe(false);
  });

  it("keeps it in text fields, for spelling suggestions and Paste", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const child = document.createElement("span");
    editable.appendChild(child);
    document.body.append(input, textarea, editable);

    expect(keepsNativeContextMenu(input, noSelection)).toBe(true);
    expect(keepsNativeContextMenu(textarea, noSelection)).toBe(true);
    expect(keepsNativeContextMenu(child, noSelection)).toBe(true);
  });

  it("keeps it over a link, for Copy Link and Open Link in New Window", () => {
    const a = document.createElement("a");
    a.href = "https://example.com/d/1";
    const span = document.createElement("span");
    a.appendChild(span);
    document.body.append(a);
    expect(keepsNativeContextMenu(span, noSelection)).toBe(true);
    const bare = document.createElement("a");
    document.body.append(bare);
    expect(keepsNativeContextMenu(bare, noSelection)).toBe(false);
  });

  it("does not count a checkbox as a text field", () => {
    const box = document.createElement("input");
    box.type = "checkbox";
    expect(keepsNativeContextMenu(box, noSelection)).toBe(false);
  });

  it("keeps it over a text selection, for Copy and Look Up", () => {
    const div = document.createElement("div");
    expect(keepsNativeContextMenu(div, selected("hello"))).toBe(true);
    expect(keepsNativeContextMenu(div, { isCollapsed: false, toString: () => "" })).toBe(false);
  });
});

describe("installDesktopContextMenuGuard", () => {
  const rightClick = (target: Element) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };

  it("cancels the default menu outside text, and uninstalls", () => {
    const div = document.createElement("div");
    document.body.appendChild(div);
    const uninstall = installDesktopContextMenuGuard(document);

    expect(rightClick(div).defaultPrevented).toBe(true);
    uninstall();
    expect(rightClick(div).defaultPrevented).toBe(false);
  });

  it("leaves text fields alone", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    const uninstall = installDesktopContextMenuGuard(document);

    expect(rightClick(input).defaultPrevented).toBe(false);
    uninstall();
  });
});
