import { fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLogViewport } from "@/components/chat/use-log-viewport";

let resize: () => void;
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb: () => void) {
        resize = cb;
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

function setup(atBottom: boolean) {
  const onScroll = vi.fn();
  function Host() {
    const scrollRef = useRef<HTMLDivElement>(null);
    const composerRef = useRef<HTMLDivElement>(null);
    const atBottomRef = useRef(atBottom);
    useLogViewport({ scrollRef, composerRef, atBottomRef, onScroll });
    return (
      <>
        <div
          data-testid="log"
          ref={(el) => {
            scrollRef.current = el;
            if (el && !Object.hasOwn(el, "clientHeight")) size(el, 600);
          }}
        >
          <textarea aria-label="edit" />
        </div>
        <div ref={composerRef}>
          <textarea aria-label="composer" defaultValue="half a draft" />
        </div>
      </>
    );
  }
  const view = render(<Host />);
  return { ...view, onScroll, log: view.getByTestId("log") };
}

const size = (el: HTMLElement, height: number) => {
  Object.defineProperty(el, "clientHeight", { configurable: true, value: height });
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: 2000 });
};

const touch = (el: Element, type: "touchStart" | "touchMove", x: number, y: number) =>
  fireEvent[type](el, { touches: [{ clientX: x, clientY: y }] });

describe("useLogViewport", () => {
  it("keeps a reader at the end there when the keyboard shortens the log", () => {
    const { log, onScroll } = setup(true);
    log.scrollTop = 1400;
    size(log, 300);
    resize();
    expect(log.scrollTop).toBe(2000);
    expect(onScroll).toHaveBeenCalled();
  });

  it("leaves someone reading history where they are", () => {
    const { log } = setup(false);
    log.scrollTop = 500;
    size(log, 300);
    resize();
    expect(log.scrollTop).toBe(500);
  });

  it("ignores the observer's first report", () => {
    const { log } = setup(true);
    log.scrollTop = 10;
    resize();
    expect(log.scrollTop).toBe(10);
  });

  it("puts the keyboard away once the log is dragged toward older messages", () => {
    const { log, getByLabelText } = setup(true);
    const composer = getByLabelText("composer") as HTMLTextAreaElement;
    composer.focus();
    composer.setSelectionRange(4, 4);
    touch(log, "touchStart", 100, 300);
    touch(log, "touchMove", 100, 330);
    expect(composer).toHaveFocus();
    touch(log, "touchMove", 100, 360);
    expect(composer).not.toHaveFocus();
    expect(composer).toHaveValue("half a draft");
    expect(composer.selectionStart).toBe(4);
  });

  it("measures from where the drag turned back", () => {
    const { log, getByLabelText } = setup(true);
    getByLabelText("composer").focus();
    touch(log, "touchStart", 100, 300);
    touch(log, "touchMove", 100, 200);
    expect(getByLabelText("composer")).toHaveFocus();
    touch(log, "touchMove", 100, 255);
    expect(getByLabelText("composer")).not.toHaveFocus();
  });

  it("keeps focus on a sideways drag, and in an edit inside the log", () => {
    const { log, getByLabelText } = setup(true);
    getByLabelText("composer").focus();
    touch(log, "touchStart", 100, 300);
    touch(log, "touchMove", 200, 360);
    expect(getByLabelText("composer")).toHaveFocus();
    getByLabelText("edit").focus();
    touch(log, "touchStart", 100, 300);
    touch(log, "touchMove", 100, 400);
    expect(getByLabelText("edit")).toHaveFocus();
  });
});
