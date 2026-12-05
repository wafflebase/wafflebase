/**
 * Sample documents in the documents list (docs/design/onboarding.md § 2): a
 * "Sample" badge after the title, and a one-click "Remove samples" that moves
 * them to the Trash with the usual Undo.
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
  removeSampleDocuments: vi.fn(async () => ({ removed: 1 })),
  restoreDocuments: vi.fn(async () => []),
}));

import { removeSampleDocuments, restoreDocuments } from "@/api/documents";
import { DocumentList } from "@/app/documents/document-list";
import type { Document } from "@/types/documents";

function doc(
  id: string,
  title: string,
  over: Partial<Document> = {},
): Document {
  return {
    id,
    title,
    type: "note",
    workspaceId: "ws-1",
    canManage: true,
    sampleKey: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...over,
  } as unknown as Document;
}

const welcome = (over: Partial<Document> = {}) =>
  doc("s1", "Welcome to Wafflebase", { sampleKey: "welcome", ...over });

function renderList(props: Parameters<typeof DocumentList>[0]) {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MemoryRouter>
          <DocumentList {...props} />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { invalidate };
}

describe("DocumentList samples", () => {
  beforeEach(() => {
    toastSuccess.mockReset();
    toastError.mockReset();
    vi.mocked(removeSampleDocuments).mockClear();
    vi.mocked(restoreDocuments).mockClear();
  });

  it("badges a sample after its title, and only a sample", () => {
    renderList({ data: [welcome(), doc("d1", "Roadmap")], workspaceId: "ws-1" });

    const badges = screen.getAllByLabelText("Sample document");
    expect(badges).toHaveLength(1);
    expect(badges[0].textContent).toBe("Sample");
    // Same cell as the sample's title, not the other row's.
    const title = screen.getByText("Welcome to Wafflebase");
    expect(title.parentElement).toBe(badges[0].parentElement);
  });

  it("offers no Remove samples when there is no sample", () => {
    renderList({ data: [doc("d1", "Roadmap")], workspaceId: "ws-1" });
    expect(screen.queryByRole("button", { name: "Remove samples" })).toBeNull();
  });

  it("hides Remove samples from someone who cannot manage the sample", () => {
    renderList({
      data: [welcome({ canManage: false })],
      workspaceId: "ws-1",
    });
    // The badge still shows: it describes the document, not the viewer.
    expect(screen.getByLabelText("Sample document")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove samples" })).toBeNull();
  });

  it("hides Remove samples on the all-workspaces list", () => {
    renderList({ data: [welcome()] });
    expect(screen.queryByRole("button", { name: "Remove samples" })).toBeNull();
  });

  it("removes the samples, refreshes the list, and Undo restores them", async () => {
    const { invalidate } = renderList({
      data: [welcome(), doc("d1", "Roadmap")],
      workspaceId: "ws-1",
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove samples" }));

    await waitFor(() =>
      expect(removeSampleDocuments).toHaveBeenCalledWith("ws-1"),
    );
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const [message, options] = toastSuccess.mock.calls[0];
    expect(message).toBe("Moved 1 sample to Trash");
    expect(options.action.label).toBe("Undo");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["documents"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["workspaces"] });

    options.action.onClick();
    await waitFor(() => expect(restoreDocuments).toHaveBeenCalledWith(["s1"]));
  });

  it("says nothing when the samples were already gone", async () => {
    vi.mocked(removeSampleDocuments).mockResolvedValueOnce({ removed: 0 });
    renderList({ data: [welcome()], workspaceId: "ws-1" });

    fireEvent.click(screen.getByRole("button", { name: "Remove samples" }));

    await waitFor(() => expect(removeSampleDocuments).toHaveBeenCalled());
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("reports a failure", async () => {
    vi.mocked(removeSampleDocuments).mockRejectedValueOnce(new Error("boom"));
    renderList({ data: [welcome()], workspaceId: "ws-1" });

    fireEvent.click(screen.getByRole("button", { name: "Remove samples" }));

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
