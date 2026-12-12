/**
 * The New folder and Rename folder dialogs submit through a <form>: the
 * browser holds the submit while an IME is composing, and the pending
 * mutation blocks a second Enter from creating a second folder.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  }),
}));

// Never settles, so the first create stays in flight for the whole test.
vi.mock("@/api/folders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/folders")>()),
  createFolder: vi.fn(() => new Promise(() => {})),
  renameFolder: vi.fn(async () => ({})),
}));

import { createFolder, renameFolder } from "@/api/folders";
import { DocumentList } from "@/app/documents/document-list";
import type { Folder } from "@/types/documents";

const archive: Folder = {
  id: "f-1",
  name: "Archive",
  parentId: null,
  authorID: null,
  createdAt: "2026-11-01T00:00:00.000Z",
} as Folder;

function renderList() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <MemoryRouter>
          <DocumentList
            data={[]}
            workspaceId="ws-1"
            folders={[archive]}
            onNavigateFolder={vi.fn()}
          />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

async function openNewFolder() {
  fireEvent.pointerDown(screen.getByRole("button", { name: "New" }), {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: "New folder" }));
  return screen.findByLabelText("Name");
}

describe("DocumentList folder dialogs", () => {
  beforeEach(() => {
    vi.mocked(createFolder).mockClear();
    vi.mocked(renameFolder).mockClear();
  });

  it("creates one folder however often Enter is pressed", async () => {
    renderList();
    const input = await openNewFolder();
    fireEvent.change(input, { target: { value: "  Plans  " } });
    const form = input.closest("form")!;
    fireEvent.submit(form);
    await waitFor(() => expect(createFolder).toHaveBeenCalledTimes(1));
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(createFolder).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createFolder).mock.calls[0][1]).toEqual({
      name: "Plans",
      parentId: null,
    });
  });

  it("does not create a folder with a blank name", async () => {
    renderList();
    const input = await openNewFolder();
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.submit(input.closest("form")!);
    expect(createFolder).not.toHaveBeenCalled();
    expect(
      (screen.getByRole("button", { name: "Create" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("renames a folder through the form, with the old name selected", async () => {
    renderList();
    const folder = screen.getByRole("button", { name: "Archive" });
    folder.focus();
    fireEvent.keyDown(folder, { key: "F2" });
    const input = (await screen.findByLabelText("Name")) as HTMLInputElement;
    fireEvent.focus(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("Archive".length);

    fireEvent.change(input, { target: { value: "Old stuff" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() =>
      expect(renameFolder).toHaveBeenCalledWith("f-1", "Old stuff"),
    );
  });
});
