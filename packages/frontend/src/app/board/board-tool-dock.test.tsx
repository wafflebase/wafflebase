import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { InsertKind, SlidesEditor } from "@wafflebase/slides";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SHAPE_PICKER_CATEGORIES } from "../slides/shape-picker-helpers";
import { BoardToolDock, type BoardToolDockProps } from "./board-tool-dock";
import { DEFAULT_INK_STATE, createInkTool } from "./board-ink";
import { STICKY_COLORS } from "./sticky";
import { createHandTool } from "./board-hand";
import { createDrawingTools } from "./board-drawing-extras";
import { BOARD_STICKERS } from "./stickers/catalog";
import { createStickerTool } from "./stickers/sticker-tool";
import { boardShapes } from "./board-shapes";
import { BOARD_OVERLAY_ATTR } from "./fit-insets";
import { formatCombo } from "@wafflebase/core/keymap";

// jsdom has no matchMedia; the dock lays its trays out as on a desktop.
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

/** An idle editor whose insert mode can be driven from the test. */
function fakeEditor() {
  let mode: InsertKind | null = null;
  const listeners = new Set<() => void>();
  return {
    getInsertMode: () => mode,
    setInsertMode: vi.fn((next: InsertKind | null) => {
      mode = next;
      listeners.forEach((l) => l());
    }),
    onInsertModeChange: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  } as unknown as SlidesEditor & { setInsertMode: ReturnType<typeof vi.fn> };
}

/**
 * Renders the dock into a host of the given width (`clientWidth` is what
 * the layout reads; jsdom lays nothing out, so it is pinned here).
 */
function renderDock(
  editor: SlidesEditor = fakeEditor(),
  {
    hand = createHandTool(),
    drawingTools = createDrawingTools(),
    hostWidth,
    ...props
  }: {
    hand?: ReturnType<typeof createHandTool>;
    drawingTools?: ReturnType<typeof createDrawingTools>;
    hostWidth?: number;
  } & Partial<BoardToolDockProps> = {},
) {
  const host = document.createElement("div");
  if (hostWidth !== undefined) {
    Object.defineProperty(host, "clientWidth", { value: hostWidth });
  }
  document.body.appendChild(host);
  const ui = (extra: Partial<BoardToolDockProps> = {}) => (
    <TooltipProvider>
      <BoardToolDock
        editor={editor}
        hand={hand}
        drawingTools={drawingTools}
        ink={createInkTool(DEFAULT_INK_STATE)}
        {...props}
        {...extra}
      />
    </TooltipProvider>
  );
  const view = render(ui(), { container: host });
  return {
    editor,
    hand,
    drawingTools,
    rerender: (extra: Partial<BoardToolDockProps>) => view.rerender(ui(extra)),
  };
}

const button = (name: string) => screen.getByRole("button", { name });
const pressed = (name: string) => button(name).getAttribute("aria-pressed");
const tray = (name: string) => screen.queryByRole("toolbar", { name });

describe("BoardToolDock", () => {
  it("is a labelled toolbar that fits avoid and focus release covers", () => {
    renderDock();
    const dock = screen.getByRole("toolbar", { name: "Board tools" });
    // On the wrapper, so a fit avoids the tray above the dock too.
    expect(dock.parentElement!.hasAttribute(BOARD_OVERLAY_ATTR)).toBe(true);
    expect(dock.hasAttribute("data-canvas-toolbar")).toBe(true);
    expect(dock.getAttribute("aria-orientation")).toBe("horizontal");
  });

  it("holds one button per tool, FigJam's arrangement", () => {
    renderDock();
    const dock = screen.getByRole("toolbar", { name: "Board tools" });
    const names = Array.from(dock.querySelectorAll("button")).map((b) =>
      b.getAttribute("aria-label"),
    );
    expect(names).toEqual([
      "Select",
      "Selection tools",
      "Draw",
      "Sticky note",
      "Shape",
      "Text box",
      "Section",
      "More tools",
    ]);
  });

  it("names the shortcut in a tool's tooltip", async () => {
    renderDock();
    await userEvent.hover(button("Text box"));
    expect((await screen.findByRole("tooltip")).textContent).toContain("Text box (T)");
  });

  it("names every shape and line key in the Shape tooltip and aria-keyshortcuts", async () => {
    renderDock();
    const shape = button("Shape");
    expect(shape.getAttribute("aria-keyshortcuts")).toBe("R O L Shift+L X");
    await userEvent.hover(shape);
    const tip = (await screen.findByRole("tooltip")).textContent ?? "";
    for (const combo of [formatCombo("R"), formatCombo("O"), formatCombo("L"), formatCombo("Shift+L"), formatCombo("X")]) {
      expect(tip).toContain(combo);
    }
  });

  it("moves focus between tools with the arrow keys", async () => {
    renderDock();
    // Tab in, as a keyboard user would: focus that arrives without a Tab is
    // handed back to the canvas (issue #882), which is the point of it.
    await userEvent.tab();
    expect(document.activeElement).toBe(button("Select"));
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(button("Selection tools"));
    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(button("Select"));
    // The last ENABLED tool: this dock has no sections, so Section is
    // disabled and skipped.
    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(button("More tools"));
  });

  it("shows no tray while nothing with choices is live", () => {
    renderDock();
    expect(document.querySelector("[data-dock-tray]")).toBeNull();
  });
});

describe("BoardToolDock pointer tools", () => {
  it("switches to the hand from the Select menu, and the button becomes it", async () => {
    const { hand } = renderDock();
    expect(pressed("Select")).toBe("true");
    await userEvent.click(button("Selection tools"));
    await userEvent.click(screen.getByRole("menuitemradio", { name: /Hand/ }));
    expect(hand.get()).toBe(true);
    expect(pressed("Hand")).toBe("true");
    expect(screen.queryByRole("button", { name: "Select" })).toBeNull();
  });

  it("follows hand state changed elsewhere (the H key, Esc)", () => {
    const { hand } = renderDock();
    act(() => hand.set(true));
    expect(pressed("Hand")).toBe("true");
    act(() => hand.set(false));
    expect(pressed("Select")).toBe("true");
  });

  it("arms the lasso from the menu", async () => {
    const { drawingTools } = renderDock();
    await userEvent.click(button("Selection tools"));
    await userEvent.click(screen.getByRole("menuitemradio", { name: /Lasso select/ }));
    expect(drawingTools.lasso.get()).toBe(true);
    expect(pressed("Lasso select")).toBe("true");
  });

  it("goes back to Select from the menu, disarming the hand and insert tools", async () => {
    const editor = fakeEditor();
    const { hand } = renderDock(editor);
    act(() => hand.set(true));
    await userEvent.click(button("Selection tools"));
    await userEvent.click(screen.getByRole("menuitemradio", { name: /^Select/ }));
    expect(hand.get()).toBe(false);
    expect(editor.setInsertMode).toHaveBeenCalledWith(null);
    expect(pressed("Select")).toBe("true");
  });

  it("is not live while the laser is, and Select disarms it", async () => {
    const { drawingTools } = renderDock();
    act(() => drawingTools.laser.set(true));
    expect(pressed("Select")).toBe("false");
    await userEvent.click(button("Select"));
    expect(drawingTools.laser.get()).toBe(false);
    expect(pressed("Select")).toBe("true");
  });

  it("disarms the ritual tools when Select is clicked", async () => {
    const disarmExtraTools = vi.fn();
    renderDock(fakeEditor(), { ritualMode: "comment", disarmExtraTools });
    expect(pressed("Select")).toBe("false");
    await userEvent.click(button("Select"));
    expect(disarmExtraTools).toHaveBeenCalled();
  });
});

describe("BoardToolDock draw tray", () => {
  it("arms the pen from Draw and shows its tray while any ink tool is live", async () => {
    const editor = fakeEditor();
    renderDock(editor);
    await userEvent.click(button("Draw"));
    expect(editor.setInsertMode).toHaveBeenCalledWith("freeform");
    const drawTray = tray("Drawing tools");
    expect(drawTray).toBeTruthy();
    for (const name of ["Marker", "Highlighter", "Eraser", "Thin", "Smart shapes"]) {
      expect(within(drawTray!).getByRole(name === "Smart shapes" ? "switch" : "button", { name })).toBeTruthy();
    }
    await userEvent.click(button("Eraser"));
    expect(tray("Drawing tools")).toBeTruthy();
    act(() => editor.setInsertMode(null));
    expect(tray("Drawing tools")).toBeNull();
  });
});

describe("BoardToolDock shape tray", () => {
  it("arms a rectangle first, then whichever shape was used last", async () => {
    const editor = fakeEditor();
    renderDock(editor);
    await userEvent.click(button("Shape"));
    expect(editor.setInsertMode).toHaveBeenLastCalledWith("rect");
    await userEvent.click(button("Speech bubble"));
    expect(editor.setInsertMode).toHaveBeenLastCalledWith("wedgeRoundRectCallout");
    act(() => editor.setInsertMode(null));
    await userEvent.click(button("Shape"));
    expect(editor.setInsertMode).toHaveBeenLastCalledWith("wedgeRoundRectCallout");
  });

  it("holds the curated shapes and the lines, in whiteboard words", () => {
    const editor = fakeEditor();
    renderDock(editor);
    act(() => editor.setInsertMode("rect"));
    const shapeTray = tray("Shapes and lines")!;
    for (const { label } of boardShapes()) {
      expect(within(shapeTray).getByRole("button", { name: label })).toBeTruthy();
    }
    for (const name of ["Line", "Arrow", "Connector", "Curved"]) {
      expect(within(shapeTray).getByRole("button", { name })).toBeTruthy();
    }
    // No freehand entry: the Draw tool is the board's one way to draw.
    for (const name of ["Scribble", "Elbow connector", "Curved connector"]) {
      expect(within(shapeTray).queryByRole("button", { name })).toBeNull();
    }
  });

  it("disables the shape and line choices while the dock is", () => {
    const editor = fakeEditor();
    renderDock(editor, { disabled: true });
    // A key (R) can arm a shape before the workspace resolves.
    act(() => editor.setInsertMode("rect"));
    const shapeTray = tray("Shapes and lines")!;
    for (const b of within(shapeTray).getAllByRole("button")) {
      expect((b as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("keeps the shape tray up while a line is armed, and offers the full catalogue", async () => {
    const editor = fakeEditor();
    renderDock(editor);
    act(() => editor.setInsertMode("connector:arrow"));
    expect(pressed("Shape")).toBe("true");
    expect(screen.queryByRole("button", { name: "Heptagon" })).toBeNull();
    await userEvent.click(button("More shapes…"));
    await userEvent.click(button("Heptagon"));
    expect(editor.setInsertMode).toHaveBeenLastCalledWith("heptagon");
    const total = SHAPE_PICKER_CATEGORIES.reduce((n, c) => n + c.kinds.length, 0);
    expect(total).toBeGreaterThan(boardShapes().length);
  });
});

describe("BoardToolDock sticky tray", () => {
  it("drops a sticky at once and raises the colour tray", async () => {
    const onInsertSticky = vi.fn();
    renderDock(fakeEditor(), { onInsertSticky });
    // A command: nothing armed for a screen reader to announce.
    expect(pressed("Sticky note")).toBeNull();
    await userEvent.click(button("Sticky note"));
    expect(onInsertSticky).toHaveBeenCalledWith(STICKY_COLORS[0].value);
    expect(tray("Sticky note color")).toBeTruthy();
    expect(pressed("Yellow")).toBe("true");
    // One live tool at a time: Select lets go while the tray is up.
    expect(pressed("Select")).toBe("false");
    // Not a popup trigger: an `aria-expanded` button keeps focus from the
    // canvas (issue #882).
    expect(button("Sticky note").hasAttribute("aria-expanded")).toBe(false);
  });

  it("ends Lasso and Laser when a sticky is dropped", async () => {
    const { drawingTools } = renderDock();
    act(() => drawingTools.lasso.set(true));
    act(() => drawingTools.laser.set(true));
    await userEvent.click(button("Sticky note"));
    expect(drawingTools.lasso.get()).toBe(false);
    expect(drawingTools.laser.get()).toBe(false);
    expect(tray("Sticky note color")).toBeTruthy();
  });

  it("recolours the sticky just dropped rather than dropping another", async () => {
    const onInsertSticky = vi.fn();
    const recolorSelectedStickies = vi.fn(() => true);
    renderDock(fakeEditor(), { onInsertSticky, recolorSelectedStickies });
    await userEvent.click(button("Sticky note"));
    await userEvent.click(button("Blue"));
    expect(recolorSelectedStickies).toHaveBeenCalledWith("#C7E5FF");
    expect(onInsertSticky).toHaveBeenCalledTimes(1);
    // The next sticky takes the colour picked.
    await userEvent.click(button("Sticky note"));
    expect(onInsertSticky).toHaveBeenLastCalledWith("#C7E5FF");
  });

  it("drops a sticky of the colour when no sticky is selected", async () => {
    const onInsertSticky = vi.fn();
    renderDock(fakeEditor(), { onInsertSticky, recolorSelectedStickies: () => false });
    await userEvent.click(button("Sticky note"));
    await userEvent.click(button("Green"));
    expect(onInsertSticky).toHaveBeenLastCalledWith("#CDEFC4");
  });

  it("closes on a press outside the dock, on Escape, or when another tool goes live", async () => {
    const editor = fakeEditor();
    renderDock(editor);
    await userEvent.click(button("Sticky note"));
    fireEvent.pointerDown(document.body);
    expect(tray("Sticky note color")).toBeNull();

    await userEvent.click(button("Sticky note"));
    await userEvent.keyboard("{Escape}");
    expect(tray("Sticky note color")).toBeNull();

    await userEvent.click(button("Sticky note"));
    act(() => editor.setInsertMode("text"));
    expect(tray("Sticky note color")).toBeNull();
  });

  it("takes the Escape that closes the tray, so it does not also deselect", async () => {
    renderDock();
    await userEvent.click(button("Sticky note"));
    const later = vi.fn();
    document.addEventListener("keydown", later);
    try {
      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      act(() => {
        document.body.dispatchEvent(esc);
      });
      expect(tray("Sticky note color")).toBeNull();
      expect(esc.defaultPrevented).toBe(true);
      expect(later).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", later);
    }
  });

  it("leaves an Escape something inner already took", async () => {
    renderDock();
    await userEvent.click(button("Sticky note"));
    const inner = document.createElement("div");
    document.body.appendChild(inner);
    const take = (e: KeyboardEvent) => e.preventDefault();
    // Capture on window runs before the dock's capture on document.
    window.addEventListener("keydown", take, true);
    try {
      act(() => {
        inner.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        );
      });
      expect(tray("Sticky note color")).toBeTruthy();
    } finally {
      window.removeEventListener("keydown", take, true);
      inner.remove();
    }
  });

  it("leaves an Escape aimed at a dialog or text field to it", async () => {
    renderDock();
    await userEvent.click(button("Sticky note"));
    for (const make of [
      () => {
        const dialog = document.createElement("div");
        dialog.setAttribute("role", "dialog");
        const inner = document.createElement("button");
        dialog.appendChild(inner);
        document.body.appendChild(dialog);
        return { target: inner, root: dialog };
      },
      () => {
        const input = document.createElement("input");
        document.body.appendChild(input);
        return { target: input, root: input };
      },
    ]) {
      const { target, root } = make();
      const seen = vi.fn();
      root.addEventListener("keydown", seen);
      try {
        act(() => {
          target.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
          );
        });
        expect(seen).toHaveBeenCalledTimes(1);
        expect(seen.mock.calls[0][0].defaultPrevented).toBe(false);
        expect(tray("Sticky note color")).toBeTruthy();
      } finally {
        root.remove();
      }
    }
  });

  it("closes when Select is picked, and Select reads as live again", async () => {
    renderDock();
    await userEvent.click(button("Sticky note"));
    expect(pressed("Select")).toBe("false");
    await userEvent.click(button("Select"));
    expect(tray("Sticky note color")).toBeNull();
    expect(pressed("Select")).toBe("true");
  });
});

describe("BoardToolDock stamp and more", () => {
  it("shows the stamp tray while the Stamp tool is armed", () => {
    const stampTray = <div role="group" aria-label="Stamp kinds" />;
    const { rerender } = renderDock(fakeEditor(), { stampTray });
    expect(tray("Stamps")).toBeNull();
    rerender({ stampTray, ritualMode: "stamp" });
    expect(tray("Stamps")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Stamp kinds" })).toBeTruthy();
  });

  it("keeps Insert image and Comment under +, and marks + live while Comment is", async () => {
    const commentTool = <button type="button" aria-label="Comment" />;
    const { rerender } = renderDock(fakeEditor(), { commentTool });
    expect(screen.queryByRole("button", { name: "Insert image" })).toBeNull();
    await userEvent.click(button("More tools"));
    expect(button("Insert image")).toBeTruthy();
    expect(button("Comment")).toBeTruthy();
    rerender({ commentTool, ritualMode: "comment" });
    expect(button("More tools").className).toContain("bg-selected");
  });
});

describe("BoardToolDock sticker tool", () => {
  it("works on a share link, where the rest of the dock is disabled", async () => {
    const stickerTool = createStickerTool();
    renderDock(fakeEditor(), { stickerTool, disabled: true });
    expect(button("Shape")).toHaveProperty("disabled", true);
    await userEvent.click(button("Sticker"));
    expect(stickerTool.get()).toBe(true);
    const [first] = within(tray("Stickers")!).getAllByRole("button");
    expect(first).toHaveProperty("disabled", false);
  });

  const stampTool = <button type="button" aria-label="Stamp" />;
  const dockNames = () =>
    Array.from(
      screen.getByRole("toolbar", { name: "Board tools" }).querySelectorAll("button"),
    ).map((b) => b.getAttribute("aria-label"));

  it("sits after Stamp, and raises its tray while armed", async () => {
    const stickerTool = createStickerTool();
    renderDock(fakeEditor(), { stickerTool, stampTool });
    expect(dockNames().slice(-3)).toEqual(["Stamp", "Sticker", "More tools"]);
    expect(tray("Stickers")).toBeNull();
    await userEvent.click(button("Sticker"));
    expect(pressed("Sticker")).toBe("true");
    expect(pressed("Select")).toBe("false");
    const first = within(tray("Stickers")!).getByRole("button", { name: BOARD_STICKERS[0].name });
    expect(first.getAttribute("aria-pressed")).toBe("true");
    act(() => stickerTool.set(false));
    expect(tray("Stickers")).toBeNull();
    expect(pressed("Select")).toBe("true");
  });

  it("is reachable and pickable from the keyboard", async () => {
    const stickerTool = createStickerTool();
    stickerTool.set(true);
    renderDock(fakeEditor(), { stickerTool });
    await userEvent.tab();
    const stickers = within(tray("Stickers")!).getAllByRole("button");
    expect(document.activeElement).toBe(stickers[0]);
    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(stickers.at(-1));
    await userEvent.keyboard("{Enter}");
    expect(stickerTool.getState().sticker.name).toBe(stickers.at(-1)!.getAttribute("aria-label"));
  });

  it("lets go when Select or Sticky note is picked", async () => {
    const stickerTool = createStickerTool();
    renderDock(fakeEditor(), { stickerTool });
    for (const name of ["Select", "Sticky note"]) {
      act(() => stickerTool.set(true));
      await userEvent.click(button(name));
      expect(stickerTool.get()).toBe(false);
      expect(tray("Stickers")).toBeNull();
    }
    // Arming it in turn closes the sticky tray for good.
    expect(tray("Sticky note color")).toBeTruthy();
    act(() => stickerTool.set(true));
    act(() => stickerTool.set(false));
    expect(tray("Sticky note color")).toBeNull();
  });

  it("folds under + on a narrow board, and marks it live", async () => {
    const stickerTool = createStickerTool();
    renderDock(fakeEditor(), { hostWidth: 375, stickerTool, stampTool });
    expect(dockNames()).not.toContain("Sticker");
    await userEvent.click(button("More tools"));
    const after = button("Stamp").compareDocumentPosition(button("Sticker"));
    expect(after & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(button("Sticker"));
    expect(tray("Stickers")).toBeTruthy();
    expect(button("More tools").className).toContain("bg-selected");
  });
});

describe("BoardToolDock on a narrow board", () => {
  it("keeps four create tools on the dock and folds the rest under +", async () => {
    const stampTool = <button type="button" aria-label="Stamp" />;
    const { hand } = renderDock(fakeEditor(), { hostWidth: 375, stampTool });
    const dock = screen.getByRole("toolbar", { name: "Board tools" });
    const names = Array.from(dock.querySelectorAll("button")).map((b) =>
      b.getAttribute("aria-label"),
    );
    // 44px each on a finger, in the ~285px left of the minimap toggle.
    expect(names).toEqual(["Select", "Draw", "Sticky note", "Shape", "More tools"]);
    expect(dock.querySelectorAll('[data-slot="separator"]')).toHaveLength(0);
    await userEvent.click(button("More tools"));
    for (const name of ["Lasso select", "Hand", "Text box", "Section", "Stamp", "Insert image"]) {
      expect(button(name)).toBeTruthy();
    }
    await userEvent.click(button("Hand"));
    expect(hand.get()).toBe(true);
    // The dock's Select button becomes the live pointer tool.
    expect(pressed("Hand")).toBe("true");
  });

  it("marks + live while the folded Text tool is armed", () => {
    const editor = fakeEditor();
    renderDock(editor, { hostWidth: 375 });
    act(() => editor.setInsertMode("text"));
    expect(button("More tools").className).toContain("bg-selected");
  });

  it("marks + live while the folded stamp is armed", () => {
    renderDock(fakeEditor(), { hostWidth: 375, ritualMode: "stamp" });
    expect(button("More tools").className).toContain("bg-selected");
  });

  it("pins itself bottom-left, clear of the minimap toggle", () => {
    renderDock(fakeEditor(), { hostWidth: 375 });
    const wrap = screen.getByRole("toolbar", { name: "Board tools" }).parentElement!;
    expect(wrap.className).toContain("left-3");
    // 12px edge + 96px for the collapsed "Map ⌄" toggle (73px wide on a
    // coarse pointer) and its gap.
    expect(wrap.style.maxWidth).toBe("calc(100% - 108px)");
  });
});
