import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SlideTransition } from "@wafflebase/slides";
import { TransitionSection } from "@/app/slides/motion-panel/transition-section";

afterEach(cleanup);

function setup(transition?: SlideTransition) {
  const setSlideTransition = vi.fn();
  const store = {
    read: () => ({ slides: [{ id: "s1", transition }] }),
    batch: (fn: () => void) => fn(),
    setSlideTransition,
  };
  render(
    <TransitionSection
      store={store as unknown as Parameters<typeof TransitionSection>[0]["store"]}
      slideId="s1"
    />,
  );
  return setSlideTransition;
}
const after = () => screen.getByLabelText(/after this many seconds/);

describe("TransitionSection auto-advance", () => {
  it("sets a time on a slide without a transition", () => {
    const set = setup();
    fireEvent.change(after(), { target: { value: "2.5" } });
    expect(set).toHaveBeenCalledWith("s1", { type: "none", durationMs: 500, advanceAfterMs: 2500 });
  });

  it("clears it, and with it the last thing the slide had", () => {
    const set = setup({ type: "none", durationMs: 500, advanceAfterMs: 2500 });
    fireEvent.change(after(), { target: { value: "" } });
    expect(set).toHaveBeenCalledWith("s1", undefined);
  });

  it("keeps the transition when clicks stop advancing", () => {
    const set = setup({ type: "push", durationMs: 700, direction: "up" });
    fireEvent.click(screen.getByRole("checkbox"));
    expect(set).toHaveBeenCalledWith("s1", {
      type: "push", durationMs: 700, direction: "up", advanceOnClick: false,
    });
  });
});
