import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { foldGeometry } from "../../helpers/fold-geometry";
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

function renderToolbar(
  editor = makeEditor(),
  editContext: "body" | "footnote" = "body",
) {
  return render(
    <TooltipProvider>
      <DocsFormattingToolbar
        editor={editor}
        editContext={editContext}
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

  it("inserts a footnote from the body, and only from there", async () => {
    const insertFootnote = vi.fn();
    const editor = new Proxy(makeEditor(), {
      get: (target, prop) =>
        prop === "insertFootnote" ? insertFootnote : Reflect.get(target, prop),
    });
    const { unmount } = renderToolbar(editor);
    await userEvent.click(screen.getByRole("button", { name: "Insert footnote" }));
    expect(insertFootnote).toHaveBeenCalledTimes(1);
    unmount();

    renderToolbar(editor, "footnote");
    const button = screen.getByRole("button", { name: "Insert footnote" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("has the footnote in the phone's menu too, and types in it next", async () => {
    viewport.mobile = true;
    const focus = vi.fn();
    renderToolbar(
      new Proxy(makeEditor(), {
        get: (target, prop) => (prop === "focus" ? focus : Reflect.get(target, prop)),
      }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "More formatting options" }),
    );
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Footnote/ }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    // Once by the item and once more after the menu took the focus.
    expect(focus).toHaveBeenCalledTimes(2);
  });

  it("keeps the More button idle while everything fits", () => {
    renderToolbar();
    const more = screen.getByRole("button", { name: "More formatting options" });
    expect(more.hasAttribute("data-toolbar-more-idle")).toBe(true);
    expect(screen.getByTestId("toolbar-contextual").contains(more)).toBe(false);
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

/**
 * The folded state, with stubbed geometry: a strip too narrow for any
 * control folds them all into the ⋮ menu, which renders the same
 * controls a second time. These pin what that duplicate render must not
 * break — the folded copy still drives the toolbar's own dialogs, and
 * only once.
 */
describe("DocsFormattingToolbar folded", () => {
  const geometry = foldGeometry({ stripWidth: 0 });
  beforeEach(() => {
    viewport.mobile = false;
    geometry.install();
  });
  afterEach(() => geometry.restore());

  async function openMore() {
    renderToolbar();
    await act(async () => {});
    const more = screen.getByRole("button", { name: "More formatting options" });
    expect(more.hasAttribute("data-toolbar-more-idle")).toBe(false);
    await userEvent.click(more);
    return screen.findByTestId("toolbar-overflow-menu");
  }

  it("hides the folded controls in the strip and shows them in the menu", async () => {
    const menu = await openMore();
    const strip = screen.getByTestId("toolbar-contextual");
    const stripBold = within(strip).getByRole("button", { name: "Bold", hidden: true });
    expect(stripBold.closest("[data-toolbar-folded]")).not.toBeNull();
    const menuBold = within(menu).getByRole("button", { name: "Bold" });
    expect(menuBold.closest("[data-toolbar-folded]")).toBeNull();
  });

  it("opens one Page setup dialog from the folded copy", async () => {
    const menu = await openMore();
    await userEvent.click(within(menu).getByRole("button", { name: "Page setup" }));
    // By name: the ⋮ popover is itself a `dialog`. A dialog mounted inside
    // the strip would be rendered again by the menu copy — two of them.
    await waitFor(() =>
      expect(screen.getAllByRole("dialog", { name: "Page setup" })).toHaveLength(1),
    );
  });

  it("opens one More fonts dialog from the folded Font picker", async () => {
    const menu = await openMore();
    await userEvent.click(within(menu).getByRole("button", { name: "Font" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /More fonts/ }));
    // The picker owns this dialog per instance, so only the menu copy's opens.
    await waitFor(() =>
      expect(screen.getAllByRole("dialog", { name: "Fonts" })).toHaveLength(1),
    );
  });
});
