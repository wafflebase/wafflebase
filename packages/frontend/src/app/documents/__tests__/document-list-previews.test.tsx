/**
 * Quick look and the Recents row as the documents list wires them
 * (docs/design/document-thumbnails.md): the row menu opens quick look, Open
 * navigates like a row click, and Recents shows only on an unfiltered
 * workspace root.
 */

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// Recents come from the workspace-wide endpoint, not the list's `data`.
const recent = vi.hoisted(() => ({ docs: [] as unknown[] }));
vi.mock("@/api/workspaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workspaces")>()),
  fetchRecentWorkspaceDocuments: vi.fn(() => Promise.resolve(recent.docs)),
}));

vi.mock("@/lib/document-thumbnail", () => ({
  backfillBlobThumbnail: vi.fn(() => Promise.resolve(null)),
  bindThumbnailQueryClient: vi.fn(),
}));

import { DocumentList } from "@/app/documents/document-list";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Document } from "@/types/documents";

function doc(id: string, title: string, minutesAgo: number): Document {
  return {
    id,
    title,
    type: "doc",
    description: "",
    workspaceId: "ws-1",
    canManage: true,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: new Date(
      Date.UTC(2026, 10, 1) - minutesAgo * 60_000,
    ).toISOString(),
  };
}

const DOCS = [doc("a", "Alpha", 0), doc("b", "Beta", 1), doc("c", "Gamma", 2)];

function renderList(props: Parameters<typeof DocumentList>[0]) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <MemoryRouter initialEntries={["/list"]}>
          <Routes>
            <Route path="/list" element={<DocumentList {...props} />} />
            <Route path="/d/:id" element={<p>Opened document</p>} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("DocumentList previews", () => {
  it("opens quick look from the row menu and Open navigates", () => {
    renderList({ data: DOCS });
    const trigger = screen.getByRole("button", { name: "Actions for Beta" });
    fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Quick look" }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Beta")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Open" }));
    expect(screen.getByText("Opened document")).toBeTruthy();
  });

  it("shows the workspace-wide Recents on the workspace root", async () => {
    // Documents from inside folders, none of them in the root list.
    recent.docs = [
      doc("x", "Deep one", 0),
      doc("y", "Deep two", 1),
      doc("z", "Deep three", 2),
    ];
    renderList({
      data: [doc("a", "Alpha", 9)],
      workspaceId: "ws-1",
      onNavigateFolder: vi.fn(),
    });
    const recents = await screen.findByRole("region", { name: "Recent" });
    expect(within(recents).getAllByRole("button")).toHaveLength(3);
    expect(within(recents).getByText("Deep one")).toBeTruthy();
    expect(within(recents).queryByText("Alpha")).toBeNull();
  });

  it("hides Recents inside a folder and outside a workspace", () => {
    const { unmount } = renderList({
      data: DOCS,
      workspaceId: "ws-1",
      folderId: "f1",
      onNavigateFolder: vi.fn(),
    });
    expect(screen.queryByRole("region", { name: "Recent" })).toBeNull();
    unmount();

    renderList({ data: DOCS });
    expect(screen.queryByRole("region", { name: "Recent" })).toBeNull();
  });
});
