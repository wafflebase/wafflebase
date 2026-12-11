import { fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  CAN_REACT_ATTR,
  isReactKey,
  isReactToLastKey,
  REACT_EVENT,
  useReactToLastShortcut,
} from "@/components/chat/react-shortcut";

const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);

describe("isReactKey", () => {
  it("is R alone", () => {
    expect(isReactKey(key({ key: "r" }))).toBe(true);
    expect(isReactKey(key({ key: "R" }))).toBe(true);
    expect(isReactKey(key({ key: "r", metaKey: true }))).toBe(false);
    expect(isReactKey(key({ key: "R", shiftKey: true }))).toBe(false);
    expect(isReactKey(key({ key: "t" }))).toBe(false);
  });
});

describe("isReactToLastKey", () => {
  it("is Mod+Shift+\\ by code, whatever Shift made of the key", () => {
    expect(
      isReactToLastKey(
        key({ code: "Backslash", key: "|", metaKey: true, shiftKey: true }),
      ),
    ).toBe(true);
    expect(
      isReactToLastKey(
        key({ code: "Backslash", key: "|", ctrlKey: true, shiftKey: true }),
      ),
    ).toBe(true);
    expect(
      isReactToLastKey(key({ code: "Backslash", key: "\\", metaKey: true })),
    ).toBe(false);
    expect(
      isReactToLastKey(
        key({ code: "Backslash", shiftKey: true, metaKey: true, altKey: true }),
      ),
    ).toBe(false);
  });
});

function View({ onReact }: { onReact: (id: string) => void }) {
  const composer = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  useReactToLastShortcut(composer, log);
  const row = (id: string, can: boolean) => (
    <div
      key={id}
      data-testid={id}
      {...(can ? { [CAN_REACT_ATTR]: "" } : {})}
      ref={(el) => {
        el?.addEventListener(REACT_EVENT, () => onReact(id));
      }}
    />
  );
  return (
    <>
      <div ref={log}>
        {row("a", true)}
        {row("b", true)}
        {/* A pending send at the tail cannot take one. */}
        {row("pending", false)}
      </div>
      <div ref={composer}>
        <textarea aria-label="Message" />
      </div>
      <textarea aria-label="Elsewhere" />
    </>
  );
}

describe("useReactToLastShortcut", () => {
  const combo = { code: "Backslash", key: "|", metaKey: true, shiftKey: true };

  it("opens the newest reactable row's picker from the composer", () => {
    const onReact = vi.fn();
    const { getByLabelText } = render(<View onReact={onReact} />);
    fireEvent.keyDown(getByLabelText("Message"), combo);
    expect(onReact).toHaveBeenCalledWith("b");
  });

  it("leaves the key alone outside the composer", () => {
    const onReact = vi.fn();
    const { getByLabelText } = render(<View onReact={onReact} />);
    fireEvent.keyDown(getByLabelText("Elsewhere"), combo);
    expect(onReact).not.toHaveBeenCalled();
  });
});
