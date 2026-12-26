import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pointer = vi.hoisted(() => ({ coarse: true }));
vi.mock("@/hooks/use-coarse-pointer", () => ({
  useCoarsePointer: () => pointer.coarse,
}));

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import { PullToRefresh } from "../pull-to-refresh";

const onRefresh = vi.fn();
let scroller: HTMLElement;

function mount() {
  const { container } = render(
    <div data-app-scroller>
      <PullToRefresh onRefresh={onRefresh} />
      <p>row</p>
    </div>,
  );
  scroller = container.querySelector("[data-app-scroller]")!;
}

function touch(type: string, points: Array<[number, number]>, cancelable = true) {
  const e = new Event(type, { bubbles: true, cancelable });
  Object.defineProperty(e, "touches", {
    value: points.map(([clientX, clientY]) => ({ clientX, clientY })),
  });
  act(() => void scroller.querySelector("p")!.dispatchEvent(e));
  return e;
}

const pull = (dx: number, dy: number, cancelable = true) => {
  touch("touchstart", [[100, 100]]);
  const move = touch("touchmove", [[100 + dx, 100 + dy]], cancelable);
  touch("touchend", []);
  return move;
};

beforeEach(() => {
  vi.useFakeTimers();
  onRefresh.mockReset().mockResolvedValue(undefined);
  pointer.coarse = true;
  toastError.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("PullToRefresh", () => {
  it("refreshes once after a full pull, and says so until it is done", async () => {
    mount();
    expect(pull(0, 200).defaultPrevented).toBe(true);
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(scroller.querySelector('[role="status"]')).toHaveTextContent(
      "Refreshing…",
    );
    // Another pull meanwhile starts nothing.
    pull(0, 200);
    expect(onRefresh).toHaveBeenCalledOnce();
    await act(async () => void (await vi.advanceTimersByTimeAsync(600)));
    expect(scroller.querySelector('[role="status"]')).toHaveTextContent("");
  });

  it("does nothing for a short pull, a sideways or an upward drag", () => {
    mount();
    pull(0, 40);
    expect(pull(150, 60).defaultPrevented).toBe(false);
    expect(pull(0, -200).defaultPrevented).toBe(false);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("leaves a scrolled list, a native scroll and an open menu alone", () => {
    mount();
    scroller.scrollTop = 30;
    pull(0, 200);
    scroller.scrollTop = 0;
    pull(0, 200, false);
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    document.body.append(menu);
    pull(0, 200);
    menu.remove();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("says when the refresh failed", async () => {
    onRefresh.mockRejectedValue(new Error("500"));
    mount();
    pull(0, 200);
    await act(async () => void (await vi.advanceTimersByTimeAsync(600)));
    expect(toastError).toHaveBeenCalledOnce();
  });

  // The query client pauses a request made offline, so it neither fails nor
  // finishes: asking it would leave the logo turning or claim success.
  it("says so at once when offline, without asking", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    mount();
    pull(0, 200);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledOnce();
  });

  it("is off for a mouse", () => {
    pointer.coarse = false;
    mount();
    pull(0, 200);
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
