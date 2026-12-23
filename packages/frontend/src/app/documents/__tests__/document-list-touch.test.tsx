import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/document-thumbnail", () => ({
  backfillBlobThumbnail: vi.fn(() => Promise.resolve(null)),
  bindThumbnailQueryClient: vi.fn(),
}));

import { DocumentList } from "@/app/documents/document-list";
import { VIEW_STORAGE_KEY } from "@/app/documents/use-documents-view";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LONG_PRESS_MS } from "@/hooks/use-long-press";
import type { Document, Folder } from "@/types/documents";

function doc(id: string, title: string): Document {
  return {
    id,
    title,
    type: "doc",
    description: "",
    workspaceId: "ws-1",
    canManage: true,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  };
}

const folder: Folder = {
  id: "f1",
  name: "Reports",
  parentId: null,
  authorID: 1,
  createdAt: "2026-10-01T00:00:00.000Z",
};

const DOCS = [doc("a", "Alpha"), doc("b", "Beta")];

function Path() {
  return <output data-testid="path">{useLocation().pathname}</output>;
}

function listTree(
  props: Parameters<typeof DocumentList>[0],
  client = new QueryClient(),
) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <DocumentList {...props} />
          <Path />
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function renderList(props: Parameters<typeof DocumentList>[0]) {
  return render(listTree(props));
}

function mockCoarse(coarse: boolean) {
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        matches: coarse && query === "(pointer: coarse)",
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

const point = { touches: [{ clientX: 10, clientY: 10 }] };

/** A finger resting on `el` past the hold time, then lifting. */
function hold(el: Element) {
  fireEvent.touchStart(el, point);
  act(() => vi.advanceTimersByTime(LONG_PRESS_MS + 10));
  fireEvent.touchEnd(el, { touches: [] });
  // A real lift would follow with a click; the row must swallow it.
  fireEvent.click(el);
}

// An open (modal) menu hides the rest of the page from the a11y tree.
const rowOf = (title: string) =>
  screen.getByRole("link", { name: title, hidden: true }).closest("tr")!;
const menu = () => screen.queryByRole("menu");

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("DocumentList on a touch screen", () => {
  it("opens a row's menu on a long-press of its title, without opening the doc", () => {
    renderList({ data: DOCS });
    hold(screen.getByRole("link", { name: "Beta" }));
    expect(menu()).toBeTruthy();
    expect(
      screen.getByRole("menuitem", { name: /Quick look/i }),
    ).toBeTruthy();
    expect(screen.getByTestId("path").textContent).toBe("/");
    // The open menu is Beta's: its trigger says so.
    expect(
      within(rowOf("Beta"))
        .getByRole("button", { name: "Actions for Beta", hidden: true })
        .getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("does not open the menu from a hold on the row's checkbox or trigger", () => {
    renderList({ data: DOCS });
    const row = rowOf("Alpha");
    const checkbox = within(row).getByRole("checkbox", { name: "Select Alpha" });
    fireEvent.touchStart(checkbox, point);
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS + 10));
    fireEvent.touchEnd(checkbox, { touches: [] });
    expect(menu()).toBeNull();

    const trigger = within(row).getByRole("button", { name: "Actions for Alpha" });
    fireEvent.touchStart(trigger, point);
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS + 10));
    fireEvent.touchEnd(trigger, { touches: [] });
    expect(menu()).toBeNull();
  });

  it("does not open the menu when a second finger lands on the checkbox", () => {
    renderList({ data: DOCS });
    const row = rowOf("Alpha");
    const body = row.querySelector("td:last-child")!;
    const checkbox = within(row).getByRole("checkbox", { name: "Select Alpha" });
    fireEvent.touchStart(body, point);
    fireEvent.touchStart(checkbox, {
      touches: [point.touches[0], { clientX: 40, clientY: 10 }],
    });
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS + 10));
    expect(menu()).toBeNull();
  });

  it("does not reopen a menu whose row left and came back", () => {
    const client = new QueryClient();
    const { rerender } = render(listTree({ data: DOCS }, client));
    hold(screen.getByRole("link", { name: "Beta" }));
    expect(menu()).toBeTruthy();
    // Another member trashes Beta while its menu is open...
    rerender(listTree({ data: [DOCS[0]] }, client));
    expect(menu()).toBeNull();
    // ...and restores it: no gesture, so no menu.
    rerender(listTree({ data: DOCS }, client));
    expect(menu()).toBeNull();
  });

  it("keeps a row's menu open across a refresh that reorders rows", () => {
    const client = new QueryClient();
    const { rerender } = render(listTree({ data: DOCS }, client));
    hold(screen.getByRole("link", { name: "Beta" }));
    rerender(listTree({ data: [...DOCS].reverse() }, client));
    expect(menu()).toBeTruthy();
  });

  it("still lets the trigger's tap through after a hold on the row", () => {
    renderList({ data: DOCS });
    hold(screen.getByRole("link", { name: "Alpha" }));
    fireEvent.keyDown(menu()!, { key: "Escape" });
    expect(menu()).toBeNull();
    // No touchstart reset in between on the row's own handler: the trigger
    // tap must not be eaten as the click that ends a hold.
    const trigger = within(rowOf("Alpha")).getByRole("button", {
      name: "Actions for Alpha",
    });
    fireEvent.touchStart(trigger, point);
    fireEvent.pointerDown(trigger, { pointerType: "touch" });
    fireEvent.touchEnd(trigger, { touches: [] });
    fireEvent.click(trigger);
    expect(menu()).toBeTruthy();
  });

  it("opens the same menu on a mouse right-click", () => {
    renderList({ data: DOCS });
    fireEvent.contextMenu(rowOf("Alpha"));
    expect(menu()).toBeTruthy();
  });

  it("leaves rows undraggable on a coarse pointer and draggable on a mouse", () => {
    mockCoarse(true);
    const { unmount } = renderList({ data: DOCS });
    expect(rowOf("Alpha").getAttribute("draggable")).not.toBe("true");
    unmount();
    mockCoarse(false);
    renderList({ data: DOCS });
    expect(rowOf("Alpha").getAttribute("draggable")).toBe("true");
  });

  it("opens the doc on a tap even with a selection left elsewhere", () => {
    const stray = document.createElement("p");
    stray.textContent = "stray text";
    document.body.appendChild(stray);
    renderList({ data: DOCS });
    window.getSelection()!.selectAllChildren(stray);
    fireEvent.click(rowOf("Alpha").querySelector("td:last-child")!);
    expect(screen.getByTestId("path").textContent).toBe("/d/a");
    stray.remove();
  });

  it("opens a card's menu on a long-press in the grid", () => {
    window.localStorage.setItem(VIEW_STORAGE_KEY, "grid");
    renderList({
      data: DOCS,
      workspaceId: "ws-1",
      folders: [folder],
      onNavigateFolder: () => {},
    });
    hold(screen.getByRole("group", { name: "Beta" }));
    expect(menu()).toBeTruthy();
    expect(screen.getByTestId("path").textContent).toBe("/");
  });

  it("opens a folder card's menu on a long-press of its title button", () => {
    window.localStorage.setItem(VIEW_STORAGE_KEY, "grid");
    // A folder card's title is a button that fills it; a hold there is
    // the card's, and its lift must not open the folder.
    const onNavigateFolder = vi.fn();
    renderList({
      data: DOCS,
      workspaceId: "ws-1",
      folders: [{ ...folder, id: "f2", name: "Plans" }],
      onNavigateFolder,
    });
    hold(screen.getByRole("button", { name: "Plans" }));
    expect(
      screen
        .getByRole("button", { name: "Actions for Plans", hidden: true })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    expect(onNavigateFolder).not.toHaveBeenCalled();
  });
});
