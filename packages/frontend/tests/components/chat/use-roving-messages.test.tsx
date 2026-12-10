import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  ROW_ATTR,
  useRovingMessages,
} from "@/components/chat/use-roving-messages";

function Log({ ids, onType }: { ids: string[]; onType?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const roving = useRovingMessages(ref, ids, { onType });
  return (
    <div ref={ref} onKeyDown={roving.onKeyDown} onFocus={roving.onFocus}>
      {ids.map((id) => (
        <div
          key={id}
          {...{ [ROW_ATTR]: id }}
          data-testid={id}
          tabIndex={roving.activeId === id ? 0 : -1}
        />
      ))}
      <textarea aria-label="composer" />
    </div>
  );
}

describe("useRovingMessages", () => {
  it("hands a printable key to the composer and lets it land", () => {
    const onType = vi.fn();
    render(<Log ids={["a", "b"]} onType={onType} />);
    const row = screen.getByTestId("b");
    act(() => row.focus());
    const typed = fireEvent.keyDown(row, { key: "h" });
    expect(onType).toHaveBeenCalledTimes(1);
    // Not prevented: the key lands wherever focus went.
    expect(typed).toBe(true);
    fireEvent.keyDown(row, { key: "H", shiftKey: true });
    expect(onType).toHaveBeenCalledTimes(2);
  });

  it("keeps the row's own letters, modified keys and IME keys", () => {
    const onType = vi.fn();
    render(<Log ids={["a"]} onType={onType} />);
    const row = screen.getByTestId("a");
    act(() => row.focus());
    for (const key of ["r", "e", "t", "c", "u", "E"]) {
      fireEvent.keyDown(row, { key });
    }
    fireEvent.keyDown(row, { key: "k", metaKey: true });
    fireEvent.keyDown(row, { key: "ㅎ", isComposing: true });
    fireEvent.keyDown(row, { key: "Process", keyCode: 229 });
    fireEvent.keyDown(row, { key: " " });
    expect(onType).not.toHaveBeenCalled();
  });

  it("moves focus to the neighbour when the focused row goes away", () => {
    const { rerender } = render(<Log ids={["a", "b", "c"]} />);
    act(() => screen.getByTestId("b").focus());
    rerender(<Log ids={["a", "c"]} />);
    expect(document.activeElement).toBe(screen.getByTestId("c"));
    expect(screen.getByTestId("c").tabIndex).toBe(0);
  });

  it("leaves focus alone when it was elsewhere", () => {
    const { rerender } = render(<Log ids={["a", "b", "c"]} />);
    act(() => screen.getByTestId("b").focus());
    const composer = screen.getByLabelText("composer");
    act(() => composer.focus());
    rerender(<Log ids={["a", "c"]} />);
    expect(document.activeElement).toBe(composer);
    expect(screen.getByTestId("c").tabIndex).toBe(0);
  });
});
