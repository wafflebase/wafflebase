import { describe, expect, it, vi } from "vitest";
import { render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Element, SlidesEditor, SlidesStore } from "@wafflebase/slides";
import { HEADER_CONTROL_SIZE } from "@/components/header-placement";
import { TooltipProvider } from "@/components/ui/tooltip";

const { exportBoard } = vi.hoisted(() => ({
  exportBoard: vi.fn(async (opts: unknown) => void opts),
}));
vi.mock("./board-export", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./board-export")>();
  return { ...actual, exportBoard };
});

import { BOARD_EXPORT_PAD, boardExportRegion } from "./board-export";
import { BoardExportMenu } from "./board-export-menu";
import { useBoardExportHandoff } from "./board-export-handoff";
import { HeaderPlacementContext } from "@/components/header-placement";
import { DropdownMenu, DropdownMenuContent } from "@/components/ui/dropdown-menu";

const el = (id: string, x: number, y: number, w = 100, h = 100) =>
  ({ id, type: "shape", frame: { x, y, w, h, rotation: 0 }, data: { kind: "rect" } }) as unknown as Element;
const elements = [el("a", 0, 0), el("b", 1000, 500, 200, 50)];

describe("boardExportRegion", () => {
  it("covers every element, padded", () => {
    expect(boardExportRegion(elements)).toEqual({
      x: -BOARD_EXPORT_PAD,
      y: -BOARD_EXPORT_PAD,
      w: 1200 + 2 * BOARD_EXPORT_PAD,
      h: 550 + 2 * BOARD_EXPORT_PAD,
    });
  });

  it("covers only the selection when ids are given", () => {
    expect(boardExportRegion(elements, ["b"])).toEqual({
      x: 1000 - BOARD_EXPORT_PAD,
      y: 500 - BOARD_EXPORT_PAD,
      w: 200 + 2 * BOARD_EXPORT_PAD,
      h: 50 + 2 * BOARD_EXPORT_PAD,
    });
  });

  it("is undefined for an empty board", () => {
    expect(boardExportRegion([])).toBeUndefined();
  });
});

describe("BoardExportMenu", () => {
  function setup(selection: string[]) {
    const doc = { slides: [{ elements }] };
    const store = { read: () => doc } as unknown as SlidesStore;
    const editor = {
      getSelection: () => selection,
      onSelectionChange: () => () => {},
    } as unknown as SlidesEditor;
    render(
      <TooltipProvider>
        <BoardExportMenu store={store} editor={editor} title="Retro" />
      </TooltipProvider>,
    );
    return doc;
  }

  it("exports the whole board as PNG", async () => {
    exportBoard.mockClear();
    const doc = setup([]);
    await userEvent.click(screen.getByRole("button", { name: "Download" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Download as PNG" }));
    await vi.waitFor(() => expect(exportBoard).toHaveBeenCalled());
    expect(exportBoard).toHaveBeenCalledWith({ doc, format: "png", title: "Retro", ids: undefined });
  });

  it("wears the dock's floating surface and a fingertip floor", () => {
    setup([]);
    const button = screen.getByRole("button", { name: "Download" });
    // Foreground, not muted: a muted icon all but vanished on the white plane.
    expect(button.className).toContain("text-foreground");
    expect(button.className).not.toContain("text-muted-foreground");
    expect(button.className).toContain("shadow-md");
    expect(button.className).toContain("pointer-coarse:size-11");
  });

  it("disables selection export with nothing selected", async () => {
    setup([]);
    await userEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(
      screen.getByRole("menuitem", { name: "Download selection as PNG" }).getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("exports only the top-level selection as PDF", async () => {
    exportBoard.mockClear();
    setup(["b", "nested-member"]);
    await userEvent.click(screen.getByRole("button", { name: "Download" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Download selection as PDF" }));
    await vi.waitFor(() => expect(exportBoard).toHaveBeenCalled());
    expect(exportBoard).toHaveBeenCalledWith(
      expect.objectContaining({ format: "pdf", ids: ["b"] }),
    );
  });

  describe("in the header's export slot", () => {
    const store = { read: () => ({ slides: [{ elements }] }) } as unknown as SlidesStore;
    const editor = {
      getSelection: () => [],
      onSelectionChange: () => () => {},
    } as unknown as SlidesEditor;

    it("is a header control on a wide screen, not a floating one", () => {
      render(
        <TooltipProvider>
          <BoardExportMenu inHeader store={store} editor={editor} title="Retro" />
        </TooltipProvider>,
      );
      const button = screen.getByRole("button", { name: "Download" });
      expect(button.className).not.toContain("shadow-md");
      expect(button).toHaveClass(HEADER_CONTROL_SIZE);
    });

    it("renders labelled rows inside the phone header's More menu", () => {
      render(
        <DropdownMenu open>
          <DropdownMenuContent>
            <HeaderPlacementContext.Provider value="menu">
              <BoardExportMenu inHeader store={store} editor={editor} title="Retro" />
            </HeaderPlacementContext.Provider>
          </DropdownMenuContent>
        </DropdownMenu>,
      );
      expect(screen.getByRole("group", { name: "Export" })).toBeDefined();
      expect(screen.getByRole("menuitem", { name: "Download as PNG" })).toBeDefined();
      expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
    });
  });
});

// The view hands its store to a host that draws the menu in its header, and
// draws no floating menu of its own once it has.
describe("useBoardExportHandoff", () => {
  const store = {} as SlidesStore;
  const editor = null as SlidesEditor | null;

  it("hands the store up, and takes it back on unmount", () => {
    const onChange = vi.fn();
    const { result, unmount } = renderHook(() =>
      useBoardExportHandoff(onChange, store, editor),
    );
    expect(result.current).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith({ store, editor });
    unmount();
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("hands up nothing until the store exists", () => {
    const onChange = vi.fn();
    renderHook(() => useBoardExportHandoff(onChange, null, editor));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  // The share-link layout has no SiteHeader, so its menu floats.
  it("leaves the menu to the view when no host takes it", () => {
    const { result } = renderHook(() =>
      useBoardExportHandoff(undefined, store, editor),
    );
    expect(result.current).toBe(false);
  });
});
