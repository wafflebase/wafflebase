// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import type { Viewport } from "@wafflebase/board";
import { NO_INSETS } from "./fit-insets";
import { REVEAL_MARGIN, createKeyboardReveal, revealViewport } from "./board-keyboard-reveal";

const VP: Viewport = { panX: 10, panY: 20, zoom: 0.5 };
const HOST = { w: 390, h: 300 };

describe("revealViewport", () => {
  it("leaves a box that is already in view alone", () => {
    const box = { x: 50, y: 50, w: 100, h: 100 };
    expect(revealViewport(VP, box, HOST, NO_INSETS, "center")).toBeNull();
  });

  it("pans a box from under the keyboard to just above the dock", () => {
    const box = { x: 50, y: 400, w: 100, h: 100 };
    const next = revealViewport(VP, box, HOST, { ...NO_INSETS, bottom: 60 }, "center");
    expect(next).toEqual({ panX: 10, panY: 20 + (300 - 60 - REVEAL_MARGIN) - 500, zoom: 0.5 });
  });

  it("centres a box taller than the room, or shows its end", () => {
    const box = { x: 50, y: 100, w: 100, h: 600 };
    const centred = revealViewport(VP, box, HOST, NO_INSETS, "center")!;
    expect(box.y + (centred.panY - VP.panY) + 300).toBe(150);
    const end = revealViewport(VP, box, HOST, NO_INSETS, "end")!;
    expect(box.y + (end.panY - VP.panY) + 600).toBe(300 - REVEAL_MARGIN);
  });
});

describe("createKeyboardReveal", () => {
  function setup() {
    const world = { x: 50, y: 400, w: 100, h: 100 };
    const s = { vp: { panX: 0, panY: 0, zoom: 1 } as Viewport, editing: false, keyboard: false, h: 600 };
    const reveal = createKeyboardReveal({
      isTextEditing: () => s.editing,
      readBox: () => ({
        rect: { ...world, x: world.x + s.vp.panX, y: world.y + s.vp.panY },
        overflow: "center",
      }),
      keyboardOpen: () => s.keyboard,
      getViewport: () => s.vp,
      getHost: () => ({ w: 390, h: s.h }),
      getInsets: () => NO_INSETS,
      commit: (next) => {
        s.vp = next;
      },
    });
    const start = s.vp;
    s.editing = true;
    reveal.sync();
    expect(s.vp).toBe(start);
    s.keyboard = true;
    s.h = 300;
    reveal.sync();
    expect(s.vp.panY).toBe(300 - REVEAL_MARGIN - 500);
    return { s, reveal, start };
  }

  it("restores the earlier view when the edit ends", () => {
    const { s, reveal, start } = setup();
    // A taller keyboard (its suggestion bar) moves it again.
    s.h = 260;
    reveal.sync();
    expect(s.vp.panY).toBe(260 - REVEAL_MARGIN - 500);
    s.editing = false;
    reveal.sync();
    expect(s.vp).toBe(start);
  });

  it("leaves the plane where the user moved it", () => {
    const { s, reveal } = setup();
    const theirs = { panX: 5, panY: -50, zoom: 1.5 };
    s.vp = theirs;
    s.h = 260;
    reveal.sync();
    s.h = 300;
    reveal.sync();
    expect(s.vp).toBe(theirs);
    s.editing = false;
    reveal.sync();
    expect(s.vp).toBe(theirs);
  });
});
