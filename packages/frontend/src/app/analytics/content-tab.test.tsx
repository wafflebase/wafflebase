import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

import {
  getWorkspaceContent,
  type WorkspaceContent,
} from "@/api/workspace-insights";
import { ContentTab } from "./content-tab";

vi.mock("@/api/workspace-insights", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workspace-insights")>()),
  getWorkspaceContent: vi.fn(),
}));

const DAY = 24 * 60 * 60_000;

function content(): WorkspaceContent {
  return {
    totalDocuments: 15,
    storageBytes: 2048,
    byType: [
      { type: "sheet", count: 12 },
      { type: "doc", count: 3 },
    ],
    createdByDay: [],
    createdInRange: 4,
    editedInRange: 6,
    stale: [
      {
        id: "d9",
        type: "note",
        title: "Old minutes",
        folderId: null,
        updatedAt: new Date(Date.now() - 120 * DAY).toISOString(),
      },
    ],
    mostDiscussed: [
      { id: "d1", type: "doc", title: "Roadmap", mentions: 4 },
      { id: "d2", type: "sheet", title: "Budget", mentions: 1 },
    ],
  };
}

function renderTab(data: WorkspaceContent = content()) {
  vi.mocked(getWorkspaceContent).mockResolvedValue(data);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ContentTab workspaceId="ws-1" preset="30" onPresetChange={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** The `<tr>` / `<li>` holding the given text. */
function row(text: string, tag = "tr"): HTMLElement {
  const el = screen.getByText(text).closest(tag);
  if (!el) throw new Error(`No row for ${text}`);
  return el as HTMLElement;
}

/** A stat tile's value, found by its label. */
function stat(label: string): string | null | undefined {
  return screen.getByText(label).previousSibling?.textContent;
}

describe("ContentTab", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows the totals with storage in readable units", async () => {
    renderTab();
    await screen.findByText("Total documents");

    expect(stat("Total documents")).toBe("15");
    expect(stat("Created")).toBe("4");
    expect(stat("Edited")).toBe("6");
    expect(stat("Storage")).toBe("2.0 KB");
  });

  it("lists documents by type", async () => {
    renderTab();
    await screen.findByText("Total documents");

    expect(within(row("Sheets")).getByText("12")).toBeTruthy();
    expect(within(row("Docs")).getByText("3")).toBeTruthy();
  });

  it("pluralizes chat mentions", async () => {
    renderTab();
    await screen.findByText("Roadmap");

    const roadmap = row("Roadmap", "li");
    expect(
      within(roadmap)
        .getByRole("link", { name: "Roadmap" })
        .getAttribute("href"),
    ).toBe("/d/d1");
    expect(within(roadmap).getByText("4 mentions")).toBeTruthy();
    expect(within(row("Budget", "li")).getByText("1 mention")).toBeTruthy();
  });

  it("lists stale documents with how long ago they were edited", async () => {
    renderTab();
    await screen.findByText("Old minutes");

    const stale = row("Old minutes", "li");
    expect(
      within(stale)
        .getByRole("link", { name: "Old minutes" })
        .getAttribute("href"),
    ).toMatch(/\/d9$/);
    expect(within(stale).getByText(/4 months ago/)).toBeTruthy();
  });

  it("shows empty notes when there is nothing to list", async () => {
    renderTab({
      ...content(),
      byType: [],
      stale: [],
      mostDiscussed: [],
    });
    expect(await screen.findByText("No documents yet.")).toBeTruthy();
    expect(
      screen.getByText("No documents were mentioned in chat in this range."),
    ).toBeTruthy();
    expect(
      screen.getByText("Every document was edited in the last 90 days."),
    ).toBeTruthy();
    expect(
      screen.getByText("No documents created in this range."),
    ).toBeTruthy();
  });
});
