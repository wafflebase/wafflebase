/**
 * Moving folders from the documents list. The dialog opens on the list's own
 * workspace, and a folder goes wherever the person points it — including
 * another workspace.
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
  moveDocuments: vi.fn(async (ids: string[]) => ({ moved: ids })),
}));
vi.mock("@/api/folders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/folders")>()),
  fetchFolders: vi.fn(async () => []),
  moveFolder: vi.fn(async () => ({})),
}));
vi.mock("@/api/workspaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workspaces")>()),
  fetchWorkspaces: vi.fn(async () => [
    { id: "ws-1", slug: "team", name: "Team" },
    { id: "ws-2", slug: "other", name: "Other" },
  ]),
}));

import { moveDocuments } from "@/api/documents";
import { moveFolder } from "@/api/folders";
import { HttpError } from "@/api/http-error";
import { DocumentList } from "@/app/documents/document-list";
import type { Document, Folder } from "@/types/documents";

const FOLDERS = [
  { id: "f-1", name: "Archive", parentId: null },
] as unknown as Folder[];
const DOC = {
  id: "d1",
  title: "Roadmap",
  type: "doc",
  workspaceId: "ws-1",
  canManage: true,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
} as unknown as Document;

function renderList(data: Document[]) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <MemoryRouter>
          {/* The route hands over the slug, not the id. */}
          <DocumentList
            data={data}
            workspaceId="team"
            folders={FOLDERS}
            onNavigateFolder={() => {}}
          />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

async function openMoveDialog() {
  fireEvent.pointerDown(
    screen.getByRole("button", { name: "Actions for Archive" }),
    { button: 0, ctrlKey: false },
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: "Move to…" }));
}

async function chooseWorkspace(name: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Workspace" }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("option", { name }));
}

const ACCESS_NOTE = /Only members of the new workspace will have access/;

describe("DocumentList move", () => {
  beforeEach(() => {
    toastSuccess.mockReset();
    toastError.mockReset();
    vi.mocked(moveDocuments).mockClear();
    vi.mocked(moveFolder).mockClear();
    // Radix Select scrolls its options into view; jsdom has no layout.
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
  });

  it("knows its own workspace when the view holds only folders", async () => {
    renderList([]);
    // The id arrives with the workspaces query.
    await new Promise((r) => setTimeout(r, 0));
    await openMoveDialog();
    expect(
      (await screen.findByRole("combobox", { name: "Workspace" })).textContent,
    ).toBe("Team");
    expect(screen.queryByText(ACCESS_NOTE)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await waitFor(() =>
      expect(moveFolder).toHaveBeenCalledWith("f-1", null, "ws-1"),
    );
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Folder moved"),
    );
  });

  it("moves a folder to another workspace, saying who keeps access", async () => {
    renderList([DOC]);
    await openMoveDialog();
    await chooseWorkspace("Other");
    expect(screen.getByText(ACCESS_NOTE)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await waitFor(() =>
      expect(moveFolder).toHaveBeenCalledWith("f-1", null, "ws-2"),
    );
  });

  it("shows the refusal, and leaves the selected documents where they are", async () => {
    vi.mocked(moveFolder).mockRejectedValueOnce(
      new HttpError("This folder contains 1 document you do not own.", 403),
    );
    renderList([DOC]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Archive" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Roadmap" }));
    fireEvent.click(screen.getByRole("button", { name: "Move to…" }));
    await chooseWorkspace("Other");
    fireEvent.click(screen.getByRole("button", { name: "Move" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "This folder contains 1 document you do not own.",
      ),
    );
    expect(moveDocuments).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
