import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentSearchResult } from "@/api/workspaces";
import { useDocumentsSource } from "@/components/quick-switcher/sources/documents-source";
import type { SwitcherContext } from "@/components/quick-switcher/types";
import type { Document, DocumentType } from "@/types/documents";

const recentSpy = vi.fn<(w: string, limit?: number) => Promise<Document[]>>();
const searchSpy =
  vi.fn<
    (
      w: string,
      params: { q: string; folderId?: string | null; types?: readonly string[] },
      signal?: AbortSignal,
    ) => Promise<DocumentSearchResult>
  >();

vi.mock("@/api/workspaces", () => ({
  fetchRecentWorkspaceDocuments: (w: string, limit?: number) =>
    recentSpy(w, limit),
  searchWorkspaceDocuments: (
    w: string,
    params: { q: string },
    signal?: AbortSignal,
  ) => searchSpy(w, params, signal),
}));

const doc = (id: string, title: string, type: DocumentType = "doc") =>
  ({
    id,
    title,
    type,
    description: "",
    createdAt: "2026-12-01T00:00:00Z",
    workspaceId: "w1",
  }) satisfies Document;

const docs = (n: number, prefix = "Plan") =>
  Array.from({ length: n }, (_, i) => doc(`d${i}`, `${prefix} ${i}`));

const ctx = (over: Partial<SwitcherContext> = {}): SwitcherContext => ({
  workspaceId: "w1",
  workspaceRef: "team",
  query: "",
  open: true,
  activeChannelId: null,
  chatEnabled: true,
  ...over,
});

function setup(initial: SwitcherContext, client = newClient()) {
  const location = { current: "/w/team/home" };
  function Probe() {
    const l = useLocation();
    location.current = l.pathname + l.search;
    return null;
  }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/w/team/home"]}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                <Probe />
                {children}
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const hook = renderHook((props: SwitcherContext) => useDocumentsSource(props), {
    wrapper,
    initialProps: initial,
  });
  return { ...hook, location, client };
}

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

describe("useDocumentsSource", () => {
  beforeEach(() => {
    recentSpy.mockReset();
    searchSpy.mockReset();
  });

  it("fetches nothing while closed", () => {
    const { result } = setup(ctx({ open: false }));
    expect(recentSpy).not.toHaveBeenCalled();
    expect(searchSpy).not.toHaveBeenCalled();
    expect(result.current.rows).toEqual([]);
  });

  it("shows the five most recent documents with nothing typed", async () => {
    recentSpy.mockResolvedValue(docs(6, "Recent"));
    const { result } = setup(ctx());
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.rows).toHaveLength(5));
    expect(result.current.id).toBe("documents");
    expect(result.current.heading).toBe("Recent documents");
    expect(result.current.loading).toBe(false);
    expect(result.current.rows[0]).toMatchObject({
      key: "doc-d0",
      label: "Recent 0",
    });
    // The documents list's Recents row asks for 6 under the same key.
    expect(recentSpy).toHaveBeenCalledWith("team", 6);
  });

  it("debounces the search and shows the first six hits", async () => {
    recentSpy.mockResolvedValue(docs(2, "Recent"));
    searchSpy.mockResolvedValue({ documents: docs(8), hasMore: false });
    const { result, rerender } = setup(ctx());
    await waitFor(() => expect(result.current.rows).toHaveLength(2));

    rerender(ctx({ query: "p" }));
    rerender(ctx({ query: "pl" }));
    rerender(ctx({ query: " pla " }));
    // Recents do not answer a typed query, so they never stand in for one:
    // the section holds its slot, loading, until the search answers.
    expect(result.current.heading).toBe("Documents");
    expect(result.current.rows).toEqual([]);
    expect(result.current.loading).toBe(true);
    expect(searchSpy).not.toHaveBeenCalled();

    await waitFor(() => expect(result.current.rows).toHaveLength(6));
    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(searchSpy.mock.calls[0][0]).toBe("team");
    expect(searchSpy.mock.calls[0][1]).toEqual({
      q: "pla",
      folderId: null,
      types: [],
    });
    expect(searchSpy.mock.calls[0][2]).toBeInstanceOf(AbortSignal);
    expect(result.current.rows).toHaveLength(6);
    expect(result.current.loading).toBe(false);
  });

  it("keeps the last results up while the next query loads", async () => {
    recentSpy.mockResolvedValue([]);
    let finish: (r: DocumentSearchResult) => void = () => {};
    searchSpy.mockResolvedValueOnce({
      documents: [doc("a", "Alpha plan")],
      hasMore: false,
    });
    searchSpy.mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    );
    const { result, rerender } = setup(ctx({ query: "plan" }));
    await waitFor(() => expect(result.current.rows).toHaveLength(1));

    rerender(ctx({ query: "plans" }));
    await waitFor(() => expect(searchSpy).toHaveBeenCalledTimes(2));
    expect(result.current.rows.map((r) => r.label)).toEqual(["Alpha plan"]);
    expect(result.current.loading).toBe(true);

    act(() => finish({ documents: [doc("b", "Beta plans")], hasMore: false }));
    await waitFor(() =>
      expect(result.current.rows.map((r) => r.label)).toEqual(["Beta plans"]),
    );
  });

  it("reports a failed search, settled, instead of no results", async () => {
    recentSpy.mockResolvedValue(docs(3, "Recent"));
    searchSpy.mockRejectedValue(new Error("502"));
    const { result } = setup(ctx({ query: "budget" }));
    await waitFor(() => expect(searchSpy).toHaveBeenCalled());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.rows).toEqual([]);
    expect(result.current.heading).toBe("Documents");
    expect(result.current.error).toBe("Couldn't search documents.");
    expect(result.current.onRetry).toBeTypeOf("function");
  });

  it("asks again on retry and clears the error when it answers", async () => {
    recentSpy.mockResolvedValue([]);
    searchSpy.mockRejectedValueOnce(new Error("502"));
    let finish: (r: DocumentSearchResult) => void = () => {};
    searchSpy.mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    );
    const { result } = setup(ctx({ query: "budget" }));
    await waitFor(() => expect(result.current.error).toBeDefined());

    act(() => result.current.onRetry!());
    // Loading again while the retry is out, with no error showing.
    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.error).toBeUndefined();
    expect(searchSpy).toHaveBeenCalledTimes(2);

    act(() =>
      finish({ documents: [doc("b", "Budget 2027")], hasMore: false }),
    );
    await waitFor(() =>
      expect(result.current.rows.map((r) => r.label)).toEqual(["Budget 2027"]),
    );
    expect(result.current.error).toBeUndefined();
  });

  it("reports failed recents with a retry while nothing is typed", async () => {
    recentSpy.mockRejectedValueOnce(new Error("502"));
    let finish: (d: Document[]) => void = () => {};
    recentSpy.mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    );
    const { result } = setup(ctx());
    await waitFor(() =>
      expect(result.current.error).toBe("Couldn't load recent documents."),
    );
    expect(result.current.loading).toBe(false);
    expect(result.current.heading).toBe("Recent documents");

    act(() => result.current.onRetry!());
    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.error).toBeUndefined();
    expect(recentSpy).toHaveBeenCalledTimes(2);
    expect(searchSpy).not.toHaveBeenCalled();

    act(() => finish(docs(2, "Recent")));
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    expect(result.current.error).toBeUndefined();
  });

  it("has no error while nothing is typed", async () => {
    recentSpy.mockResolvedValue(docs(2, "Recent"));
    const { result } = setup(ctx());
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    expect(result.current.error).toBeUndefined();
    expect(result.current.onRetry).toBeUndefined();
  });

  it("shares the documents list's search cache", async () => {
    recentSpy.mockResolvedValue([]);
    // Never answers: the rows can only come from the cache.
    searchSpy.mockReturnValue(new Promise(() => {}));
    const client = newClient();
    client.setQueryData(
      ["workspaces", "team", "documents", "search", {
        q: "plan",
        folderId: null,
        types: [],
      }],
      { q: "plan", documents: [doc("x", "Cached plan")], hasMore: false },
    );
    const { result } = setup(ctx({ query: "plan" }), client);
    await waitFor(() =>
      expect(result.current.rows.map((r) => r.label)).toEqual(["Cached plan"]),
    );
  });

  it("renders the type icon and highlights the match", async () => {
    recentSpy.mockResolvedValue([]);
    searchSpy.mockResolvedValue({
      documents: [doc("s1", "Budget plan", "sheet")],
      hasMore: false,
    });
    const { result } = setup(ctx({ query: "plan" }));
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    const { container } = render(<div>{result.current.rows[0].render()}</div>);
    expect(container.querySelector("svg")).toHaveClass("text-type-sheet");
    expect(screen.getByText("plan").tagName).toBe("MARK");
  });

  it("opens the document's editor route", async () => {
    recentSpy.mockResolvedValue([doc("42", "Numbers", "sheet")]);
    const { result, location } = setup(ctx());
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    act(() => result.current.rows[0].onPick());
    expect(location.current).toBe("/s/42");
  });
});
