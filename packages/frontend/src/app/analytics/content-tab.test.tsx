import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

import { HttpError } from "@/api/http-error";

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
  const tree = (preset: "30" | "90") => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ContentTab
          workspaceId="ws-1"
          preset={preset}
          onPresetChange={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(tree("30"));
  return { ...view, setPreset: (p: "30" | "90") => view.rerender(tree(p)) };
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
    await screen.findByText("All documents");

    expect(stat("All documents")).toBe("15");
    expect(stat("Created in range")).toBe("4");
    expect(stat("Edited in range")).toBe("6");
    // A pre-formatted string passes through Stat unchanged.
    expect(stat("Storage used")).toBe("2.0 KB");
  });

  it("formats large counts with the locale's group separators", async () => {
    renderTab({ ...content(), totalDocuments: 12345 });
    await screen.findByText("All documents");
    expect(stat("All documents")).toBe(new Intl.NumberFormat().format(12345));
  });

  it("lists documents by type", async () => {
    renderTab();
    await screen.findByText("All documents");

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

    expect(
      screen.getByRole("heading", { name: "Longest without an edit" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Not edited in the last 90 days, oldest first. Up to 20 shown.",
      ),
    ).toBeTruthy();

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

  it("keeps the range picker and last data on screen while a new range loads", async () => {
    const { setPreset } = renderTab();
    await screen.findByText("Old minutes");

    // The next range never answers, so the tab stays in its loading state.
    vi.mocked(getWorkspaceContent).mockReturnValue(new Promise(() => {}));
    setPreset("90");

    await waitFor(() => expect(getWorkspaceContent).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("combobox", { name: "Date range" })).toBeTruthy();
    expect(screen.getByText("Old minutes")).toBeTruthy();
    // The old range's numbers are marked as being replaced, the picker not.
    const region = screen.getByText("Old minutes").closest("[aria-busy]");
    expect(region?.getAttribute("aria-busy")).toBe("true");
    expect(region?.className).toContain("opacity-60");
    expect(
      screen
        .getByRole("combobox", { name: "Date range" })
        .closest("[aria-busy]"),
    ).toBeNull();
  });

  it("is not marked busy once its range has loaded", async () => {
    renderTab();
    await screen.findByText("Old minutes");
    const region = screen.getByText("Old minutes").closest("[aria-busy]");
    expect(region?.getAttribute("aria-busy")).toBe("false");
    expect(region?.className).not.toContain("opacity-60");
  });

  it("offers a retry when the first load fails", async () => {
    vi.mocked(getWorkspaceContent).mockRejectedValue(new Error("down"));
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ContentTab workspaceId="ws-1" preset="30" onPresetChange={() => {}} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(
      await screen.findByText("Couldn't load content analytics."),
    ).toBeTruthy();

    vi.mocked(getWorkspaceContent).mockResolvedValue(content());
    screen.getByRole("button", { name: "Try again" }).click();
    expect(await screen.findByText("All documents")).toBeTruthy();
  });

  it("says the workspace is gone instead of offering a retry on a 404", async () => {
    vi.mocked(getWorkspaceContent).mockRejectedValue(
      new HttpError("Not found", 404),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ContentTab workspaceId="ws-1" preset="30" onPresetChange={() => {}} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(
      await screen.findByText(
        "This workspace doesn't exist, or you no longer have access to it.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});
