import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { GuardRegistryContext } from "@/components/navigation-guard/use-navigation-guard";
import { BackActionHost } from "../back-action";
import { EdgeSwipeBack } from "../edge-swipe-back";
import { MobileEditPanel } from "../mobile-edit-panel";
import { SlidesPresentationMode } from "@/app/slides/slides-presentation-mode";

vi.mock("@wafflebase/slides", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wafflebase/slides")>()),
  startPresenter: () => ({ setDocument: () => {}, dispose: () => {} }),
}));

const traverse = vi.fn();
const editor = {
  pointermove: vi.fn(),
  pointercancel: vi.fn(),
  touchmove: vi.fn(),
  touchcancel: vi.fn(),
  touchend: vi.fn(),
};

const marker = window as { __WAFFLEBASE_DESKTOP__?: unknown };

function mount(screenUnder: React.ReactNode = null) {
  render(
    <GuardRegistryContext.Provider
      value={{ register: () => () => {}, traverse }}
    >
      <MemoryRouter>
        <EdgeSwipeBack />
        {screenUnder}
        <canvas data-testid="canvas" />
      </MemoryRouter>
    </GuardRegistryContext.Provider>,
  );
  const canvas = screen.getByTestId("canvas");
  for (const [type, fn] of Object.entries(editor)) {
    canvas.addEventListener(type, fn);
  }
  return canvas;
}

let now = 0;
/** jsdom has no Touch; the gesture reads only these fields. */
function touch(type: string, points: Array<[number, number]>) {
  const canvas = screen.getByTestId("canvas");
  const e = new Event(type, { bubbles: true, cancelable: true });
  const touches = points.map(([clientX, clientY]) => ({ clientX, clientY }));
  Object.defineProperties(e, {
    touches: { value: touches },
    changedTouches: { value: touches },
    timeStamp: { value: now },
  });
  act(() => void canvas.dispatchEvent(e));
  return e;
}

function drag(from: [number, number], to: [number, number], ms = 400) {
  now += 1000;
  touch("touchstart", [from]);
  const steps = 10;
  for (let i = 1; i <= steps; i++) {
    now += ms / steps;
    touch("touchmove", [
      [
        from[0] + ((to[0] - from[0]) * i) / steps,
        from[1] + ((to[1] - from[1]) * i) / steps,
      ],
    ]);
  }
  touch("touchend", []);
}

beforeEach(() => {
  vi.clearAllMocks();
  marker.__WAFFLEBASE_DESKTOP__ = { platform: "ios" };
  window.history.replaceState({ idx: 1 }, "");
  vi.stubGlobal(
    "TouchEvent",
    class extends Event {},
  );
});
afterEach(() => {
  delete marker.__WAFFLEBASE_DESKTOP__;
  window.history.replaceState(null, "");
  document.querySelectorAll("[data-test-overlay]").forEach((el) => el.remove());
  vi.unstubAllGlobals();
});

describe("EdgeSwipeBack", () => {
  it("goes back after a long enough drag from the edge", () => {
    mount();
    drag([8, 300], [180, 310]);
    expect(traverse).toHaveBeenCalledExactlyOnceWith(-1);
  });

  it("does not leave while a cell is being edited", () => {
    mount(
      <MobileEditPanel
        cellRef="A1"
        initialValue=""
        session={1}
        onCommit={vi.fn()}
        onCommitAndNext={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    drag([8, 300], [180, 310]);
    expect(traverse).not.toHaveBeenCalled();
  });

  it("does not leave a running slideshow", () => {
    mount();
    const { unmount } = render(
      <SlidesPresentationMode
        store={{ read: () => ({}), onChange: () => () => {} } as never}
        documentId="d"
        startSlideId="s"
        onExit={vi.fn()}
      />,
    );
    drag([8, 300], [180, 310]);
    expect(traverse).not.toHaveBeenCalled();
    unmount();
    drag([8, 300], [180, 310]);
    expect(traverse).toHaveBeenCalledOnce();
  });

  // As the sheets function browser does: it is in the page while closed.
  it("ignores a covering layer that is not shown", () => {
    mount();
    const layer = document.createElement("div");
    layer.dataset.coversScreen = "";
    layer.dataset.testOverlay = "";
    layer.style.display = "none";
    document.body.appendChild(layer);
    drag([8, 300], [180, 310]);
    expect(traverse).toHaveBeenCalledOnce();
    layer.style.display = "block";
    drag([8, 300], [180, 310]);
    expect(traverse).toHaveBeenCalledOnce();
  });

  it("goes back on a short flick, not on a short slow drag", () => {
    mount();
    drag([8, 300], [60, 300], 900);
    expect(traverse).not.toHaveBeenCalled();
    drag([8, 300], [70, 300], 80);
    expect(traverse).toHaveBeenCalledOnce();
  });

  it("keeps the drag from the editor and cancels what it saw begin", () => {
    mount();
    drag([8, 300], [180, 300]);
    expect(editor.touchmove).not.toHaveBeenCalled();
    expect(editor.touchend).not.toHaveBeenCalled();
    expect(editor.touchcancel).toHaveBeenCalledOnce();
  });

  it("leaves a vertical drag, a tap and a drag from inside to the page", () => {
    mount();
    drag([8, 300], [20, 480]);
    expect(editor.touchmove).toHaveBeenCalled();
    touch("touchstart", [[8, 300]]);
    touch("touchend", []);
    drag([60, 300], [300, 300]);
    expect(editor.touchend).toHaveBeenCalledTimes(3);
    expect(editor.touchcancel).not.toHaveBeenCalled();
    expect(traverse).not.toHaveBeenCalled();
  });

  it("gives way to a second finger", () => {
    mount();
    touch("touchstart", [[8, 300]]);
    touch("touchmove", [[100, 300]]);
    touch("touchstart", [
      [100, 300],
      [200, 300],
    ]);
    touch("touchend", []);
    expect(traverse).not.toHaveBeenCalled();
  });

  it("does nothing under an open dialog", () => {
    mount();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.dataset.testOverlay = "";
    document.body.append(dialog);
    drag([8, 300], [200, 300]);
    expect(traverse).not.toHaveBeenCalled();
  });

  it("does nothing with nowhere to go", () => {
    window.history.replaceState({ idx: 0 }, "");
    mount();
    drag([8, 300], [200, 300]);
    expect(traverse).not.toHaveBeenCalled();
    expect(editor.touchmove).toHaveBeenCalled();
  });

  it("is absent in a browser", () => {
    delete marker.__WAFFLEBASE_DESKTOP__;
    mount();
    drag([8, 300], [200, 300]);
    expect(traverse).not.toHaveBeenCalled();
    expect(document.querySelector('[data-slot="edge-swipe-cue"]')).toBeNull();
  });

  it("goes where the screen's Back does, over plain history", () => {
    // The screen's list is not known yet, so its Back is inert.
    mount(<BackActionHost fallback={null} mode="up" />);
    drag([8, 300], [200, 300]);
    expect(traverse).not.toHaveBeenCalled();
  });
});
