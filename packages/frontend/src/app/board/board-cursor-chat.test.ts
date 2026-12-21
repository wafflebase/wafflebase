// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCursorChat } from "./board-cursor-chat";

function setup() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const publish = vi.fn();
  const chat = createCursorChat({ container, publish });
  const bubble = container.querySelector<HTMLElement>("[data-board-cursor-chat]")!;
  const input = bubble.querySelector("input")!;
  return { container, publish, chat, bubble, input };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("createCursorChat", () => {
  it("draws the bubble from the theme tokens, not a fixed hex", () => {
    const { bubble } = setup();
    // jsdom drops a whole cssText it cannot parse; the bubble must still
    // start hidden and positioned.
    expect(bubble.style.display).toBe("none");
    expect(bubble.style.position).toBe("absolute");
    expect(bubble.style.background).toContain("var(--foreground");
    expect(bubble.style.cssText).not.toMatch(/#[0-9a-f]{3,6}\b/i);
  });

  it("opens at the pointer, publishes what is typed, and Esc clears it", () => {
    const { chat, bubble, input, publish } = setup();
    chat.open({ x: 10, y: 20 });
    expect(chat.isOpen()).toBe(true);
    expect(bubble.style.display).toBe("block");
    expect(bubble.style.transform).toBe("translate(24px, 38px)");

    input.value = "hi";
    input.dispatchEvent(new Event("input"));
    expect(publish).toHaveBeenLastCalledWith("hi");

    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(chat.isOpen()).toBe(false);
    expect(bubble.style.display).toBe("none");
    expect(publish).toHaveBeenLastCalledWith(null);
    chat.dispose();
  });

  it("leaves Enter and Escape to an IME composition", () => {
    const { chat, input, publish } = setup();
    chat.open({ x: 0, y: 0 });
    input.value = "안녕";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229 }));
    expect(chat.isOpen()).toBe(true);
    expect(publish).toHaveBeenLastCalledWith("안녕");
    chat.dispose();
  });
});
