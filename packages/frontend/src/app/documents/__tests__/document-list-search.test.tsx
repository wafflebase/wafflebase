import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { searchWorkspaceDocuments } from "@/api/workspaces";
import { DocumentList } from "@/app/documents/document-list";
import { DocumentSearchBox } from "@/app/documents/document-search";
import type { SearchScope } from "@/app/documents/use-document-search";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Document, Folder } from "@/types/documents";

// The list's sr-only status region repeats the visible count and search
// status for screen readers; these assertions are about the visible copy.
const VISIBLE = { ignore: "script, style, [role=status]" };

vi.mock("@/api/workspaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workspaces")>()),
  searchWorkspaceDocuments: vi.fn(),
}));

function doc(id: string, title: string, folderId: string | null): Document {
  return {
    id,
    title,
    type: "doc",
    workspaceId: "ws-1",
    folderId,
    canManage: true,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  } as unknown as Document;
}

function folder(id: string, name: string, parentId: string | null): Folder {
  return {
    id,
    name,
    parentId,
    authorID: 1,
    createdAt: "2026-11-01T00:00:00.000Z",
  };
}

const FOLDERS = [
  folder("f-proj", "Projects", null),
  folder("f-notes", "Meeting notes", "f-proj"),
  folder("f-mkt", "Marketing", null),
];

/** The page's URL state, held in React state for the test. */
/** Changes the query as the URL would (Back, a link), not through the box. */
let setQueryFromOutside: (query: string) => void = () => {};

function Harness({
  folderId = null,
  onNavigateFolder = () => {},
}: {
  folderId?: string | null;
  onNavigateFolder?: (id: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  setQueryFromOutside = setQuery;
  const [scope, setScope] = useState<SearchScope>("all");
  return (
    <DocumentList
      data={[doc("here", "Here only", folderId)]}
      workspaceId="ws-1"
      folders={FOLDERS}
      folderId={folderId}
      onNavigateFolder={onNavigateFolder}
      search={{
        query,
        onQueryChange: setQuery,
        scope,
        onScopeChange: setScope,
      }}
    />
  );
}

function renderHarness(props: Parameters<typeof Harness>[0] = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(["me"], { id: 1 });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <Harness {...props} />
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function typeQuery(value: string) {
  fireEvent.change(screen.getByLabelText("Search documents by title"), {
    target: { value },
  });
  // Past the debounce, then let the mocked request settle.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });
}

/**
 * Let the renders that follow a response finish. The list's cell renderers
 * are inline, so each render remounts a cell's content and an element
 * found mid-flight can be detached by the time it is clicked.
 */
async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
}

describe("DocumentList search", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(searchWorkspaceDocuments).mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("searches the whole workspace and shows where each result lives", async () => {
    vi.mocked(searchWorkspaceDocuments).mockResolvedValue({
      documents: [doc("d1", "Weekly meeting", "f-notes")],
      hasMore: false,
    });
    renderHarness();
    await typeQuery("meeting");

    expect(searchWorkspaceDocuments).toHaveBeenCalledWith(
      "ws-1",
      { q: "meeting", folderId: null, types: [] },
      expect.anything(),
    );
    // A folder one level down matches by name, and the document two levels
    // down comes from the server — neither is in the current folder.
    expect(
      await screen.findByRole("button", {
        name: "Home / Projects / Meeting notes",
      }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Home / Projects" })).toBeTruthy();
    expect(screen.queryByText("Here only")).toBeNull();
    // The matched part of the title is marked.
    expect(screen.getAllByText("meeting", { selector: "mark" })).toHaveLength(1);
    expect(screen.getByText("2 results", VISIBLE)).toBeTruthy();
  });

  it("narrows to the current folder and offers the wider scope when empty", async () => {
    vi.mocked(searchWorkspaceDocuments).mockResolvedValue({
      documents: [],
      hasMore: false,
    });
    renderHarness({ folderId: "f-mkt" });
    await typeQuery("roadmap");

    fireEvent.click(screen.getByRole("button", { name: "In “Marketing”" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(searchWorkspaceDocuments).toHaveBeenLastCalledWith(
      "ws-1",
      { q: "roadmap", folderId: "f-mkt", types: [] },
      expect.anything(),
    );
    expect(screen.getByText("No results in “Marketing”")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Search everywhere" }));
    expect(
      screen.getByRole("button", { name: "Everywhere" }).getAttribute(
        "aria-pressed",
      ),
    ).toBe("true");
  });

  it("opens a result's folder from its location", async () => {
    vi.mocked(searchWorkspaceDocuments).mockResolvedValue({
      documents: [doc("d1", "Budget", "f-mkt")],
      hasMore: false,
    });
    const onNavigateFolder = vi.fn();
    renderHarness({ onNavigateFolder });
    await typeQuery("budget");

    await screen.findByRole("button", { name: "Home / Marketing" });
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Home / Marketing" }));
    expect(onNavigateFolder).toHaveBeenCalledWith("f-mkt");
  });

  it("leaves search on Escape and shows the folder again", async () => {
    vi.mocked(searchWorkspaceDocuments).mockResolvedValue({
      documents: [doc("d1", "Budget", "f-mkt")],
      hasMore: false,
    });
    renderHarness();
    await typeQuery("budget");
    await screen.findByRole("button", { name: "Home / Marketing" });
    expect(screen.queryByText("Here only")).toBeNull();

    fireEvent.keyDown(screen.getByLabelText("Search documents by title"), {
      key: "Escape",
    });
    expect(screen.getByText("Here only")).toBeTruthy();
    expect(
      (screen.getByLabelText("Search documents by title") as HTMLInputElement)
        .value,
    ).toBe("");
  });

  it("says when more documents matched than came back", async () => {
    vi.mocked(searchWorkspaceDocuments).mockResolvedValue({
      documents: [doc("d1", "Plan A", null), doc("d2", "Plan B", null)],
      hasMore: true,
    });
    renderHarness();
    await typeQuery("plan");
    expect(
      await screen.findByText("First 2 documents — type more to narrow", VISIBLE),
    ).toBeTruthy();
  });

  it("sends one request for a burst of typing, after the pause", async () => {
    vi.mocked(searchWorkspaceDocuments).mockResolvedValue({
      documents: [],
      hasMore: false,
    });
    renderHarness();
    const box = screen.getByLabelText("Search documents by title");
    for (const value of ["b", "bu", "bud", "budg"]) {
      fireEvent.change(box, { target: { value } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
    }
    expect(searchWorkspaceDocuments).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(searchWorkspaceDocuments).toHaveBeenCalledTimes(1);
    expect(vi.mocked(searchWorkspaceDocuments).mock.calls[0][1].q).toBe("budg");
  });

  it.each([
    ["within the debounce", 100],
    ["after the debounce", 300],
  ])("does not show a finished search's results under a new one, %s", async (_, pauseMs) => {
    vi.mocked(searchWorkspaceDocuments).mockImplementation((_ws, p) =>
      p.q === "budget"
        ? Promise.resolve({
            documents: [doc("d1", "Budget", null)],
            hasMore: false,
          })
        : new Promise(() => {}),
    );
    renderHarness();
    await typeQuery("budget");
    expect(await screen.findByText("Budget", { selector: "mark" })).toBeTruthy();

    fireEvent.keyDown(screen.getByLabelText("Search documents by title"), {
      key: "Escape",
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(pauseMs);
    });
    await typeQuery("meeting");
    expect(screen.getByText("Searching…", VISIBLE)).toBeTruthy();
    expect(screen.queryByText("Budget", { selector: "mark" })).toBeNull();
  });

  it("keeps a cached result shown again in a new search while it is edited", async () => {
    // Only the first request answers; every later one stays in flight.
    vi.mocked(searchWorkspaceDocuments)
      .mockResolvedValueOnce({
        documents: [doc("d1", "Budget", null)],
        hasMore: false,
      })
      .mockImplementation(() => new Promise(() => {}));
    renderHarness();
    await typeQuery("budget");
    expect(await screen.findByText("Budget", { selector: "mark" })).toBeTruthy();

    const box = screen.getByLabelText("Search documents by title");
    fireEvent.keyDown(box, { key: "Escape" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    // The same query again: its cached rows come back while it refetches.
    await typeQuery("budget");
    expect(screen.getByText("Budget", { selector: "mark" })).toBeTruthy();
    // Edited before that refetch answers, the rows stay up meanwhile.
    await typeQuery("budget plan");
    expect(screen.queryByText("Searching…", VISIBLE)).toBeNull();
    expect(screen.getByText("Budget", { selector: "mark" })).toBeTruthy();
  });

  it("offers a retry when the search fails", async () => {
    vi.mocked(searchWorkspaceDocuments)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({
        documents: [doc("d1", "Budget", null)],
        hasMore: false,
      });
    renderHarness();
    await typeQuery("budget");

    expect(await screen.findByText("Couldn't search documents")).toBeTruthy();
    expect(screen.getByText("Search failed", VISIBLE)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Budget", { selector: "mark" })).toBeTruthy();
    expect(screen.queryByText("Couldn't search documents")).toBeNull();
  });
});

describe("DocumentList search selection", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(searchWorkspaceDocuments).mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("acts on search results and clears the selection when the query changes", async () => {
    vi.mocked(searchWorkspaceDocuments).mockImplementation(async (_ws, p) => ({
      documents:
        p.q === "budget"
          ? [doc("d1", "Budget", "f-mkt")]
          : [doc("d2", "Plan", null)],
      hasMore: false,
    }));
    renderHarness();
    await typeQuery("budget");
    await screen.findByRole("checkbox", { name: "Select Budget" });
    await settle();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Budget" }));

    // The result is not in the folder's rows, yet the bulk bar knows it
    // and lets its owner act on it.
    expect(screen.getByText("1 selected", VISIBLE)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Move to Trash" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);

    // The bulk bar stands in for the toolbar while rows are selected, so
    // the query changes the way Back would change it.
    act(() => setQueryFromOutside("plan"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    await screen.findByRole("checkbox", { name: "Select Plan" });
    expect(screen.queryByText("1 selected", VISIBLE)).toBeNull();
  });
});

describe("DocumentSearchBox", () => {
  function Box({ value }: { value: string }) {
    return (
      <DocumentSearchBox value={value} onChange={() => {}} placeholder="" />
    );
  }

  it("keeps typed text when an older value echoes back late", () => {
    let sendValue: (v: string) => void = () => {};
    function Lagging() {
      // The parent hands back whatever it was last told, one step behind.
      const [value, setValue] = useState("");
      sendValue = setValue;
      return (
        <DocumentSearchBox
          value={value}
          onChange={() => {}}
          placeholder=""
        />
      );
    }
    render(<Lagging />);
    const box = screen.getByLabelText(
      "Search documents by title",
    ) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "회" } });
    fireEvent.change(box, { target: { value: "회의" } });
    act(() => sendValue("회"));
    expect(box.value).toBe("회의");
    act(() => sendValue("회의"));
    expect(box.value).toBe("회의");
  });

  it("keeps the newest text when an earlier value repeats before the echoes", () => {
    let sendValue: (v: string) => void = () => {};
    function Lagging() {
      const [value, setValue] = useState("");
      sendValue = setValue;
      return (
        <DocumentSearchBox value={value} onChange={() => {}} placeholder="" />
      );
    }
    render(<Lagging />);
    const box = screen.getByLabelText(
      "Search documents by title",
    ) as HTMLInputElement;
    for (const value of ["a", "ab", "a"]) {
      fireEvent.change(box, { target: { value } });
    }
    for (const echo of ["a", "ab", "a"]) {
      act(() => sendValue(echo));
      expect(box.value).toBe("a");
    }
  });

  it("takes a value it did not send, such as Back or a folder change", () => {
    const { rerender } = render(<Box value="budget" />);
    const box = screen.getByLabelText(
      "Search documents by title",
    ) as HTMLInputElement;
    expect(box.value).toBe("budget");
    rerender(<Box value="" />);
    expect(box.value).toBe("");
  });
});


describe("DocumentList search paging", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(searchWorkspaceDocuments).mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * Coming Back to `?q=doc&page=2`: the query and page arrive from the URL
   * at mount, and the results only once the search answers. Until then the
   * list has no rows and `shownQuery` is "" — neither may reset the page.
   */
  it("keeps the URL's page while a restored search is still answering", async () => {
    let answer!: (r: { documents: Document[]; hasMore: boolean }) => void;
    vi.mocked(searchWorkspaceDocuments).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const onPageIndexChange = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(["me"], { id: 1 });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <TooltipProvider>
            <DocumentList
              data={[]}
              workspaceId="ws-1"
              folders={FOLDERS}
              onNavigateFolder={() => {}}
              pageIndex={1}
              onPageIndexChange={onPageIndexChange}
              search={{
                query: "doc",
                onQueryChange: () => {},
                scope: "all",
                onScopeChange: () => {},
              }}
            />
          </TooltipProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(searchWorkspaceDocuments).toHaveBeenCalled();
    // Pending: no rows, no shown query — and no reset or clamp yet.
    expect(onPageIndexChange).not.toHaveBeenCalled();

    await act(async () => {
      answer({
        documents: Array.from({ length: 60 }, (_, i) =>
          doc(`d${i}`, `doc ${i}`, null),
        ),
        hasMore: false,
      });
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(onPageIndexChange).not.toHaveBeenCalled();
    expect(screen.getByText("51–60 of 60")).toBeTruthy();
  });
});
