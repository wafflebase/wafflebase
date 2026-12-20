import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DocsFormattingToolbar } from "@/app/docs/docs-formatting-toolbar";
import { createDocsZoomController } from "@/app/docs/docs-zoom";
import { DEFAULT_PAGE_SETUP, type EditorAPI } from "@wafflebase/docs";

const viewport = vi.hoisted(() => ({ mobile: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => viewport.mobile }));

/** An editor stub whose every method is a no-op returning `undefined`. */
function makeEditor(): EditorAPI {
  const named: Record<string, unknown> = {
    getSelectionStyle: () => ({}),
    getRangeStyleSummary: () => ({}),
    getBlockStyle: () => ({}),
    getBlockType: () => ({ type: "paragraph" }),
    getDocStyles: () => ({}),
    getPageSetup: () => structuredClone(DEFAULT_PAGE_SETUP),
    onCursorMove: () => () => {},
  };
  return new Proxy(named, {
    get(target, prop) {
      if (typeof prop === "symbol" || prop === "then") return undefined;
      if (prop in target) return target[prop as string];
      return vi.fn();
    },
  }) as unknown as EditorAPI;
}

function renderToolbar() {
  return render(
    <TooltipProvider>
      <DocsFormattingToolbar
        editor={makeEditor()}
        zoom={createDocsZoomController(false)}
      />
    </TooltipProvider>,
  );
}

/**
 * The desktop Docs toolbar folds its tail into a ⋮ More menu when the
 * window is too narrow (`ToolbarOverflow`), instead of squeezing every
 * button. jsdom has no layout, so nothing folds here: these pin the
 * structure — which controls fold, which stay pinned — and that the phone
 * toolbar keeps its own scrolling strip and pinned menu.
 */
describe("DocsFormattingToolbar overflow", () => {
  beforeEach(() => {
    viewport.mobile = false;
  });

  it("puts the formatting controls in the foldable strip on desktop", () => {
    renderToolbar();
    const strip = screen.getByTestId("toolbar-contextual");
    for (const name of [
      "Text style",
      "Bold",
      "Italic",
      "Underline",
      "Insert table",
      "Line spacing",
      "Page setup",
      "Keyboard shortcuts",
    ]) {
      expect(within(strip).getByRole("button", { name })).toBeTruthy();
    }
    // Undo/Redo, Paint format and Zoom stay pinned outside the strip.
    for (const name of ["Undo", "Redo", "Format painter", "Zoom, 100%"]) {
      const button = screen.getByRole("button", { name });
      expect(strip.contains(button)).toBe(false);
    }
  });

  it("keeps the More button idle while everything fits", () => {
    renderToolbar();
    const more = screen.getByRole("button", { name: "More formatting options" });
    expect(more.hasAttribute("data-toolbar-more-idle")).toBe(true);
    expect(screen.getByTestId("toolbar-contextual").contains(more)).toBe(false);
  });

  it("mounts the Page setup dialog outside the strip", () => {
    renderToolbar();
    const strip = screen.getByTestId("toolbar-contextual");
    fireEvent.click(within(strip).getByRole("button", { name: "Page setup" }));
    const dialog = screen.getByRole("dialog");
    expect(strip.contains(dialog)).toBe(false);
  });

  it("leaves the phone toolbar on its scrolling strip and pinned menu", () => {
    viewport.mobile = true;
    renderToolbar();
    expect(screen.queryByTestId("toolbar-contextual")).toBeNull();
    expect(screen.getByRole("button", { name: "Bold" })).toBeTruthy();
    // The phone omits the desktop-only controls...
    expect(screen.queryByRole("button", { name: "Text style" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Page setup" })).toBeNull();
    // ...and keeps its always-visible ⋮ menu, not the folding one.
    const more = screen.getByRole("button", { name: "More formatting options" });
    expect(more.hasAttribute("data-toolbar-more-idle")).toBe(false);
    expect(more.getAttribute("aria-haspopup")).toBe("menu");
  });
});
