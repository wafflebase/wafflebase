import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/api/templates", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/templates")>()),
  browseTemplates: vi.fn(),
  createFromTemplate: vi.fn(),
}));
vi.mock("@/api/onboarding-state", () => ({
  ONBOARDING_QUERY_KEY: ["onboarding"],
  fetchOnboardingState: vi.fn(),
}));

import { browseTemplates } from "@/api/templates";
import { fetchOnboardingState } from "@/api/onboarding-state";
import { DocumentList } from "@/app/documents/document-list";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Document } from "@/types/documents";

function doc(id: number, title: string, sampleKey?: string): Document {
  return {
    id,
    title,
    type: "doc",
    workspaceId: "ws-1",
    canManage: true,
    sampleKey: sampleKey ?? null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  } as unknown as Document;
}

function renderList(props: Parameters<typeof DocumentList>[0]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <DocumentList {...props} />
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const startNew = () =>
  screen.queryByRole("region", { name: "Start a new document" });

async function openEmptyStateNewMenu() {
  // The toolbar's New is the first; an empty folder's outline New follows.
  const triggers = screen.getAllByRole("button", { name: "New" });
  fireEvent.pointerDown(triggers[triggers.length - 1], {
    button: 0,
    ctrlKey: false,
  });
  return screen.findByRole("menu");
}

describe("DocumentList start-new panel", () => {
  beforeEach(() => {
    vi.mocked(fetchOnboardingState).mockRejectedValue(new Error("404"));
    vi.mocked(browseTemplates).mockResolvedValue({
      items: [],
      nextCursor: null,
    });
  });

  it("replaces the root's empty state with the Start a new panel", () => {
    renderList({ data: [], workspaceId: "ws-1" });
    expect(startNew()).toBeTruthy();
    expect(screen.getByText("Nothing here yet")).toBeTruthy();
    expect(screen.queryByText("No documents yet")).toBeNull();
  });

  it("keeps the folder's own empty state", () => {
    renderList({ data: [], workspaceId: "ws-1", folderId: "f-1" });
    expect(screen.getByText("This folder is empty")).toBeTruthy();
    expect(startNew()).toBeNull();
  });

  it("offers New from template in the empty-state New menu", async () => {
    renderList({ data: [], workspaceId: "ws-1", folderId: "f-1" });
    const menu = await openEmptyStateNewMenu();
    expect(menu.textContent).toContain("New from template");
    expect(menu.textContent).toContain("Upload files");
  });

  it("keeps Import reachable beneath the root's panel, with one New", () => {
    renderList({ data: [], workspaceId: "ws-1" });
    // The panel covers creating; a second New would repeat the toolbar's.
    expect(screen.getAllByRole("button", { name: "New" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Upload files…" })).toBeTruthy();
  });

  it("drops New from template on the workspace-less list", async () => {
    renderList({ data: [], folderId: "f-1" });
    const menu = await openEmptyStateNewMenu();
    expect(menu.textContent).not.toContain("New from template");
  });

  it("drops the featured templates on the workspace-less list", () => {
    renderList({ data: [] });
    expect(startNew()).toBeTruthy();
    expect(screen.queryByText("Featured templates")).toBeNull();
  });

  it("hides the header row over an empty list", () => {
    const { unmount } = renderList({ data: [], workspaceId: "ws-1" });
    // Sort buttons and Select all over no rows would do nothing.
    expect(screen.queryAllByRole("columnheader")).toHaveLength(0);
    expect(
      screen.queryByRole("checkbox", { name: "Select all on this page" }),
    ).toBeNull();
    unmount();

    renderList({ data: [doc(1, "Budget")], workspaceId: "ws-1" });
    expect(screen.getAllByRole("columnheader").length).toBeGreaterThan(0);
  });

  it("shows the compact panel above a list holding only samples", () => {
    renderList({ data: [doc(1, "Welcome", "welcome")], workspaceId: "ws-1" });
    expect(startNew()).toBeTruthy();
    // Compact: no empty-state copy, the list is not empty.
    expect(screen.queryByText("Nothing here yet")).toBeNull();
  });

  it("hides the compact panel once the user has a document of their own", () => {
    renderList({
      data: [doc(1, "Welcome", "welcome"), doc(2, "Budget")],
      workspaceId: "ws-1",
    });
    expect(startNew()).toBeNull();
  });

  it("hides the compact panel inside a folder", () => {
    renderList({
      data: [doc(1, "Welcome", "welcome")],
      workspaceId: "ws-1",
      folderId: "f-1",
    });
    expect(startNew()).toBeNull();
  });

  it("keeps the toolbar's New beside the search, one row on a phone", () => {
    // Both toolbar states are two rows on a phone only while New shares
    // the search's row: wrapped onto a third, it made the list jump 58px
    // each time a checkbox was ticked or cleared.
    renderList({ data: [doc(1, "Budget")], workspaceId: "ws-1" });
    const search = screen.getByRole("searchbox");
    const row = screen.getAllByRole("button", { name: "New" })[0].parentElement!;
    expect(row.contains(search)).toBe(true);
    expect(row.className).toContain("sm:contents");
  });
});
