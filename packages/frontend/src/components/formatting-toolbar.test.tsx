import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CellStyle, Spreadsheet } from "@wafflebase/sheets";
import { TooltipProvider } from "@/components/ui/tooltip";
import { createSheetZoomController } from "@/app/spreadsheet/sheet-zoom";
import { FormattingToolbar } from "./formatting-toolbar";
import { foldGeometry } from "../../tests/helpers/fold-geometry";

const viewport = vi.hoisted(() => ({ mobile: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => viewport.mobile }));

// Its first load outlasts what a query waits for.
beforeAll(() => import("@/app/spreadsheet/sheet-font-control"));

/**
 * A stand-in for the `Spreadsheet` the toolbar reads its state from. Only the
 * methods the toolbar calls exist; `applyStyle` records what it was asked to
 * write and feeds it back as the active style, the way the real sheet does.
 */
function fakeSpreadsheet(initial?: CellStyle) {
  let style: CellStyle | undefined = initial;
  const listeners = new Set<() => void>();
  const applyStyle = vi.fn(async (patch: Partial<CellStyle>) => {
    style = { ...(style ?? {}), ...patch };
    listeners.forEach((listener) => listener());
  });
  const toggleStyle = vi.fn();
  const returnFocusToGrid = vi.fn();
  const spreadsheet = {
    getActiveStyle: async () => style,
    getActiveEffectiveAlign: async () => "left" as const,
    isSelectionMerged: () => false,
    canMergeSelection: () => false,
    hasFilter: () => false,
    isCheckboxActive: () => false,
    isListActive: () => false,
    onSelectionChange: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    applyStyle,
    toggleStyle,
    returnFocusToGrid,
  } as unknown as Spreadsheet;
  return { spreadsheet, applyStyle, toggleStyle, returnFocusToGrid };
}

function renderToolbar(initial?: CellStyle) {
  const fake = fakeSpreadsheet(initial);
  render(
    <TooltipProvider>
      <FormattingToolbar spreadsheet={fake.spreadsheet} />
    </TooltipProvider>,
  );
  return fake;
}

async function openMoreFormats() {
  await userEvent.click(screen.getByRole("button", { name: "More formats" }));
  return screen.findByRole("menu");
}

describe("FormattingToolbar number formats", () => {
  it("labels the currency button with the currency it applies", async () => {
    const { applyStyle } = renderToolbar();
    // jsdom reports en-US, whose currency is the US dollar.
    const button = screen.getByRole("button", {
      name: "Format as currency (USD)",
    });
    await userEvent.click(button);
    expect(applyStyle).toHaveBeenCalledWith({
      nf: "currency",
      cu: "USD",
      dp: 2,
    });
  });

  it("offers Google's format list without inert rows", async () => {
    renderToolbar();
    const menu = await openMoreFormats();
    const labels = within(menu)
      .getAllByRole("menuitemcheckbox")
      .map((item) => item.textContent);
    expect(labels).toEqual([
      "Plain text",
      "Number1,000.12",
      "Percent10.12%",
      "Scientific1.00E+03",
      "Accounting($1,000.12)",
      "Financial(1,000.12)",
      "Currency$1,000.12",
      "Currency rounded$1,000",
      "Date2008-09-26",
      "Time15:59:00",
      "Date time2008-09-26 15:59:00",
    ]);
    expect(within(menu).queryByText(/US examples|preview/i)).toBeNull();
  });

  it("checks only the applied format", async () => {
    renderToolbar({ nf: "currency", cu: "USD", dp: 0 });
    const menu = await openMoreFormats();
    await waitFor(() => {
      const checked = within(menu)
        .getAllByRole("menuitemcheckbox")
        .filter((item) => item.getAttribute("aria-checked") === "true")
        .map((item) => item.textContent);
      expect(checked).toEqual(["Currency rounded$1,000"]);
    });
  });

  it("applies the chosen preset's full style", async () => {
    const { applyStyle } = renderToolbar();
    const menu = await openMoreFormats();
    await userEvent.click(within(menu).getByText("Scientific"));
    expect(applyStyle).toHaveBeenCalledWith({ nf: "scientific", dp: 2 });
  });
});

describe("FormattingToolbar text style", () => {
  it("has an underline toggle", async () => {
    const { toggleStyle } = renderToolbar();
    await userEvent.click(screen.getByRole("button", { name: "Underline" }));
    expect(toggleStyle).toHaveBeenCalledWith("u");
  });
});

describe("FormattingToolbar font", () => {
  afterEach(() => {
    viewport.mobile = false;
    localStorage.clear();
  });

  it.each([false, true])("shows the default font and applies a pick (phone: %s)", async (phone) => {
    viewport.mobile = phone;
    const { applyStyle, returnFocusToGrid } = renderToolbar();
    const family = await screen.findByRole("button", { name: "Font" });
    expect(family.textContent).toBe("Arial");
    expect(screen.getByRole<HTMLInputElement>("spinbutton", { name: "Font size" }).value).toBe("10");

    await userEvent.click(family);
    await userEvent.click(
      within(await screen.findByRole("menu")).getByRole("menuitemcheckbox", { name: "Georgia" }),
    );
    await waitFor(() => expect(applyStyle).toHaveBeenCalledWith({ ff: "Georgia" }));
    await waitFor(() => expect(returnFocusToGrid).toHaveBeenCalled());
    expect(family.textContent).toBe("Georgia");

    await userEvent.click(screen.getByRole("button", { name: "Increase font size" }));
    expect(applyStyle).toHaveBeenLastCalledWith({ fs: 11 });
  });

  it("applies a typed size once and returns to the grid", async () => {
    const { applyStyle, returnFocusToGrid } = renderToolbar({ fs: 10.5 });
    const input = await screen.findByRole<HTMLInputElement>("spinbutton", { name: "Font size" });
    await waitFor(() => expect(input.value).toBe("10.5"));
    // What the real one does: it takes focus, which leaves the field.
    returnFocusToGrid.mockImplementation(() => input.blur());
    input.focus();
    await userEvent.keyboard("{Control>}a{/Control}");
    await userEvent.clear(input);
    await userEvent.type(input, "24{Enter}");
    await waitFor(() => expect(returnFocusToGrid).toHaveBeenCalled());
    expect(applyStyle.mock.calls).toEqual([[{ fs: 24 }]]);
  });
});

describe("FormattingToolbar zoom", () => {
  it("shows the sheet's zoom in the view zone and changes it", async () => {
    const controller = createSheetZoomController();
    const fake = fakeSpreadsheet();
    render(
      <TooltipProvider>
        <FormattingToolbar
          spreadsheet={fake.spreadsheet}
          zoomController={controller}
        />
      </TooltipProvider>,
    );

    const trigger = screen.getByRole("button", { name: "Zoom, 100%" });
    // The view zone sits right after Undo / Redo / Paint format.
    const paint = screen.getByRole("button", { name: "Paint format" });
    expect(
      paint.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await userEvent.click(trigger);
    const menu = await screen.findByRole("menu");
    // A sheet has no Fit: the ladder from 50% to 200%.
    expect(within(menu).queryByText("Fit")).toBeNull();
    await userEvent.click(within(menu).getByText("150%"));
    expect(controller.get()).toBe(1.5);
    expect(
      await screen.findByRole("button", { name: "Zoom, 150%" }),
    ).toBeTruthy();
  });
});

describe("FormattingToolbar shortcuts", () => {
  it("announces the chords of its buttons", async () => {
    renderToolbar();
    // jsdom is not a Mac, so Mod is Ctrl.
    expect(
      screen.getByRole("button", { name: "Bold" }).getAttribute("aria-keyshortcuts"),
    ).toBe("Control+B");
    expect(
      screen
        .getByRole("button", { name: "Strikethrough" })
        .getAttribute("aria-keyshortcuts"),
    ).toBe("Control+Shift+X Alt+Shift+5");
    expect(
      screen.getByRole("button", { name: "Redo" }).getAttribute("aria-keyshortcuts"),
    ).toBe("Control+Shift+Z Control+Y");
  });

  it.each([false, true])("opens find by touch (phone: %s)", async (phone) => {
    viewport.mobile = phone;
    const onOpenFind = vi.fn();
    render(
      <TooltipProvider>
        <FormattingToolbar
          spreadsheet={fakeSpreadsheet().spreadsheet}
          onOpenFind={onOpenFind}
        />
      </TooltipProvider>,
    );
    if (phone) {
      await userEvent.click(
        screen.getByRole("button", { name: "More formatting options" }),
      );
      await userEvent.click(screen.getByRole("menuitem", { name: "Find" }));
    } else {
      await userEvent.click(screen.getByRole("button", { name: "Find" }));
    }
    viewport.mobile = false;
    expect(onOpenFind).toHaveBeenCalledTimes(1);
  });

  it("opens the shortcut sheet from its keyboard button", async () => {
    const onOpenShortcuts = vi.fn();
    const fake = fakeSpreadsheet();
    render(
      <TooltipProvider>
        <FormattingToolbar
          spreadsheet={fake.spreadsheet}
          onOpenShortcuts={onOpenShortcuts}
        />
      </TooltipProvider>,
    );
    const button = screen.getByRole("button", { name: "Keyboard shortcuts" });
    expect(button.getAttribute("aria-keyshortcuts")).toBe("Control+/");
    await userEvent.click(button);
    expect(onOpenShortcuts).toHaveBeenCalledTimes(1);
  });
});

describe("FormattingToolbar overflow", () => {
  afterEach(() => {
    viewport.mobile = false;
  });

  function renderFull() {
    const fake = fakeSpreadsheet();
    const view = render(
      <TooltipProvider>
        <FormattingToolbar
          spreadsheet={fake.spreadsheet}
          zoomController={createSheetZoomController()}
          onOpenShortcuts={() => {}}
        />
      </TooltipProvider>,
    );
    return { ...fake, container: view.container };
  }

  it("pins history and zoom, and folds the rest from one strip", () => {
    const { container } = renderFull();
    const strip = screen.getByTestId("toolbar-contextual");
    for (const name of ["Undo", "Redo", "Paint format", "Zoom, 100%"]) {
      expect(strip.contains(screen.getByRole("button", { name }))).toBe(false);
    }
    for (const name of [
      "Format as currency (USD)",
      "More formats",
      "Bold",
      "Text color",
      "Cell borders",
      "Horizontal align",
      "Insert chart",
      "Insert image",
      "Keyboard shortcuts",
    ]) {
      expect(strip.contains(screen.getByRole("button", { name }))).toBe(true);
    }
    // The strip folds its own top-level children, so each must be a real
    // element and none may grow or squeeze the row: the row holds them at
    // their size and only the strip itself gives up room.
    expect(strip.parentElement?.className).toContain("[&>*]:shrink-0");
    // The one image input lives outside the strip, so the More menu's copy
    // of the image button cannot mount a second one.
    const inputs = container.querySelectorAll('input[type="file"]');
    expect(inputs).toHaveLength(1);
    expect(strip.contains(inputs[0])).toBe(false);
  });

  it("keeps More hidden while everything fits", () => {
    renderFull();
    // jsdom has no layout, so nothing folds and More stays idle.
    const more = screen.getByRole("button", {
      name: "More formatting options",
      hidden: true,
    });
    expect(more.hasAttribute("data-toolbar-more-idle")).toBe(true);
    expect(screen.queryByTestId("toolbar-overflow-menu")).toBeNull();
  });

  it("closes a color palette after a pick", async () => {
    const { applyStyle } = renderFull();
    await userEvent.click(screen.getByRole("button", { name: "Text color" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Reset" }));
    expect(applyStyle).toHaveBeenCalledWith({ tc: "" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("leaves the phone strip and its pinned menu unchanged", () => {
    viewport.mobile = true;
    renderFull();
    expect(screen.queryByTestId("toolbar-contextual")).toBeNull();
    expect(
      screen.getByRole("button", { name: "More formatting options" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Bold" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Underline" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Insert chart" })).toBeNull();
  });
});

/**
 * The folded state, with stubbed geometry: a strip too narrow for any
 * control folds them all into the ⋮ menu, which renders the same controls
 * a second time. These pin what that duplicate render must not break.
 */
describe("FormattingToolbar folded", () => {
  const geometry = foldGeometry({ stripWidth: 0 });
  beforeEach(() => geometry.install());
  afterEach(() => {
    geometry.restore();
    vi.restoreAllMocks();
  });

  async function openMore() {
    const fake = fakeSpreadsheet();
    const view = render(
      <TooltipProvider>
        <FormattingToolbar
          spreadsheet={fake.spreadsheet}
          onInsertImage={() => {}}
        />
      </TooltipProvider>,
    );
    await act(async () => {});
    const more = screen.getByRole("button", { name: "More formatting options" });
    expect(more.hasAttribute("data-toolbar-more-idle")).toBe(false);
    await userEvent.click(more);
    const menu = await screen.findByTestId("toolbar-overflow-menu");
    return { ...fake, menu, container: view.container };
  }

  it("holds the font pickers when they do not fit", async () => {
    const { menu, applyStyle } = await openMore();
    expect(await within(menu).findByRole("button", { name: "Font" })).toBeTruthy();
    await userEvent.click(
      await within(menu).findByRole("button", { name: "Increase font size" }),
    );
    expect(applyStyle).toHaveBeenCalledWith({ fs: 11 });
    expect(screen.getByTestId("toolbar-overflow-menu")).toBeTruthy();
  });

  it("opens one color palette from the folded copy and closes it on a pick", async () => {
    const { menu, applyStyle } = await openMore();
    await userEvent.click(within(menu).getByRole("button", { name: "Text color" }));
    // The ⋮ popover is a dialog too; the palette is the one holding Reset.
    // A shared open state would open the strip copy's palette as well.
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Reset" })).toHaveLength(1),
    );
    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(applyStyle).toHaveBeenCalledWith({ tc: "" });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Reset" })).toBeNull(),
    );
  });

  it("opens the one file input from the folded image button", async () => {
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    const { menu, container } = await openMore();
    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(1);
    await userEvent.click(within(menu).getByRole("button", { name: "Insert image" }));
    expect(click).toHaveBeenCalledTimes(1);
    expect(click.mock.contexts[0]).toBe(container.querySelector('input[type="file"]'));
  });
});
