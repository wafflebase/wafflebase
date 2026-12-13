/**
 * The documents list's keyboard model (use-list-keyboard.ts): arrows move
 * between rows, Space opens quick look on a document (Shift+Space and Space
 * on a folder select), Delete trashes through the same Undo path as
 * the menus, F2 renames, and `/` jumps to search.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
    warning: vi.fn(),
  }),
}));

vi.mock("@/api/documents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/documents")>()),
  deleteDocuments: vi.fn(async (ids: string[]) => ({ deleted: ids })),
  restoreDocuments: vi.fn(async () => []),
}));
vi.mock("@/api/folders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/folders")>()),
  deleteFolder: vi.fn(async () => {}),
}));

import { deleteDocuments } from "@/api/documents";
import { deleteFolder } from "@/api/folders";
import { DocumentList } from "@/app/documents/document-list";
import type { Document, Folder } from "@/types/documents";

/** Newest first, so the list renders them in the order given. */
function doc(id: string, title: string, i = 0, canManage = true): Document {
  return {
    id,
    title,
    type: "doc",
    workspaceId: "ws-1",
    canManage,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: new Date(Date.UTC(2026, 10, 1) - i * 60_000).toISOString(),
  } as unknown as Document;
}

const archive: Folder = {
  id: "f-1",
  name: "Archive",
  parentId: null,
  authorID: null,
  createdAt: "2026-11-01T00:00:00.000Z",
} as Folder;

function renderList(props: Parameters<typeof DocumentList>[0]) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <MemoryRouter>
          <DocumentList {...props} />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const threeDocs = () => [
  doc("d1", "Roadmap", 0),
  doc("d2", "Budget", 1),
  doc("d3", "Plan", 2),
];

const link = (name: string) => screen.getByRole("link", { name });
const checkbox = (name: string) =>
  screen.getByRole("checkbox", { name: `Select ${name}` }) as HTMLElement;

describe("DocumentList keyboard", () => {
  beforeEach(() => {
    toastSuccess.mockReset();
    toastError.mockReset();
    vi.mocked(deleteDocuments).mockClear();
    vi.mocked(deleteFolder).mockClear();
  });

  it("moves focus between rows with the arrows, Home and End", () => {
    renderList({ data: threeDocs() });
    link("Roadmap").focus();

    const down = fireEvent.keyDown(link("Roadmap"), { key: "ArrowDown" });
    expect(down).toBe(false); // default prevented: the page doesn't scroll
    expect(document.activeElement).toBe(link("Budget"));

    fireEvent.keyDown(link("Budget"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(link("Roadmap"));

    fireEvent.keyDown(link("Roadmap"), { key: "End" });
    expect(document.activeElement).toBe(link("Plan"));
    fireEvent.keyDown(link("Plan"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(link("Plan"));
    fireEvent.keyDown(link("Plan"), { key: "Home" });
    expect(document.activeElement).toBe(link("Roadmap"));
  });

  it("toggles the focused row's selection with Shift+Space", () => {
    renderList({ data: threeDocs() });
    link("Budget").focus();

    const space = fireEvent.keyDown(link("Budget"), { key: " ", shiftKey: true });
    expect(space).toBe(false);
    expect(checkbox("Budget").getAttribute("data-state")).toBe("checked");
    expect(checkbox("Roadmap").getAttribute("data-state")).toBe("unchecked");

    fireEvent.keyDown(link("Budget"), { key: " ", shiftKey: true });
    expect(checkbox("Budget").getAttribute("data-state")).toBe("unchecked");
  });

  it("opens quick look on the focused document with Space", () => {
    renderList({ data: threeDocs() });
    link("Budget").focus();

    expect(fireEvent.keyDown(link("Budget"), { key: " " })).toBe(false);
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Budget");
    expect(dialog.textContent).toContain("2 of 3");
    // Not a selection (the modal hides the list from the a11y tree).
    expect(
      screen
        .getByRole("checkbox", { name: "Select Budget", hidden: true })
        .getAttribute("data-state"),
    ).toBe("unchecked");

    // ←/→ walk the list in its shown order.
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expect(screen.getByRole("dialog").textContent).toContain("Plan");
  });

  it("selects a folder with Space instead of opening it", () => {
    const onNavigateFolder = vi.fn();
    renderList({
      data: [],
      workspaceId: "ws-1",
      folders: [archive],
      onNavigateFolder,
    });
    const folder = screen.getByRole("button", { name: "Archive" });
    folder.focus();
    expect(fireEvent.keyDown(folder, { key: " " })).toBe(false);
    expect(checkbox("Archive").getAttribute("data-state")).toBe("checked");
    expect(onNavigateFolder).not.toHaveBeenCalled();
  });

  it("extends the selection with Shift+Arrow", () => {
    renderList({ data: threeDocs() });
    link("Roadmap").focus();

    fireEvent.keyDown(link("Roadmap"), { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(link("Budget"), { key: "ArrowDown", shiftKey: true });

    expect(document.activeElement).toBe(link("Plan"));
    for (const name of ["Roadmap", "Budget", "Plan"]) {
      expect(checkbox(name).getAttribute("data-state")).toBe("checked");
    }
  });

  it("trashes the focused document with Delete, with an Undo", async () => {
    renderList({ data: threeDocs() });
    link("Budget").focus();
    fireEvent.keyDown(link("Budget"), { key: "Delete" });

    await waitFor(() => expect(deleteDocuments).toHaveBeenCalledWith(["d2"]));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const [message, options] = toastSuccess.mock.calls[0];
    expect(message).toBe("Moved “Budget” to Trash");
    expect(options.action.label).toBe("Undo");
  });

  it("trashes the whole selection when the focused row is in it", async () => {
    renderList({ data: threeDocs() });
    fireEvent.click(checkbox("Roadmap"));
    fireEvent.click(checkbox("Plan"));
    link("Plan").focus();
    fireEvent.keyDown(link("Plan"), { key: "Backspace" });

    await waitFor(() => expect(deleteDocuments).toHaveBeenCalled());
    expect([...vi.mocked(deleteDocuments).mock.calls[0][0]].sort()).toEqual([
      "d1",
      "d3",
    ]);
  });

  it("refuses Delete on a document the person can't manage", () => {
    renderList({ data: [doc("d1", "Theirs", 0, false)] });
    link("Theirs").focus();
    fireEvent.keyDown(link("Theirs"), { key: "Delete" });
    expect(deleteDocuments).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalled();
  });

  it("confirms before deleting a folder from the keyboard", async () => {
    renderList({
      data: [],
      workspaceId: "ws-1",
      folders: [archive],
      onNavigateFolder: vi.fn(),
    });
    const folder = screen.getByRole("button", { name: "Archive" });
    folder.focus();
    fireEvent.keyDown(folder, { key: "Delete" });

    expect(
      await screen.findByRole("dialog", { name: "Delete “Archive”?" }),
    ).toBeTruthy();
    expect(deleteFolder).not.toHaveBeenCalled();
  });

  it("opens Rename with F2", async () => {
    renderList({ data: threeDocs() });
    link("Budget").focus();
    fireEvent.keyDown(link("Budget"), { key: "F2" });

    expect(await screen.findByText("Rename document")).toBeTruthy();
    expect(
      (screen.getByDisplayValue("Budget") as HTMLInputElement).value,
    ).toBe("Budget");
  });

  it("focuses the search box with /", () => {
    renderList({ data: threeDocs() });
    const search = screen.getByLabelText("Search documents by title");

    const slash = fireEvent.keyDown(document.body, { key: "/" });
    expect(slash).toBe(false); // the `/` doesn't land in the box
    expect(document.activeElement).toBe(search);
  });

  it("leaves keys alone while typing in the search box", () => {
    renderList({ data: threeDocs() });
    const search = screen.getByLabelText(
      "Search documents by title",
    ) as HTMLInputElement;
    search.focus();

    expect(fireEvent.keyDown(search, { key: "/" })).toBe(true);
    expect(fireEvent.keyDown(search, { key: "ArrowDown" })).toBe(true);
    fireEvent.keyDown(search, { key: "Delete" });
    expect(document.activeElement).toBe(search);
    expect(deleteDocuments).not.toHaveBeenCalled();
  });

  it("leaves modified keys to the browser", () => {
    renderList({ data: threeDocs() });
    link("Roadmap").focus();
    expect(
      fireEvent.keyDown(link("Roadmap"), { key: "ArrowDown", metaKey: true }),
    ).toBe(true);
    expect(document.activeElement).toBe(link("Roadmap"));
  });

  it("stops listening for / once the list unmounts", () => {
    const { unmount } = renderList({ data: threeDocs() });
    unmount();
    expect(fireEvent.keyDown(document.body, { key: "/" })).toBe(true);
  });

  it("leaves selection mode so / can reach the search box", () => {
    renderList({ data: threeDocs() });
    const roadmap = link("Roadmap");
    roadmap.focus();
    fireEvent.keyDown(roadmap, { key: " ", shiftKey: true });
    expect(screen.queryByLabelText("Search documents by title")).toBeNull();

    fireEvent.keyDown(document.body, { key: "/" });
    expect(document.activeElement).toBe(
      screen.getByLabelText("Search documents by title"),
    );
    expect(checkbox("Roadmap").getAttribute("data-state")).toBe("unchecked");
  });
});
