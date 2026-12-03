import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommentThreadCard } from "@/components/comments/components/CommentThreadCard";
import { CommentDocumentContext } from "@/components/comments/comment-document";
import { addReply, createThread } from "@/components/comments/thread";
import type { CommentAnchor } from "@/types/comments";

const { reportComment, fetchMyCommentReports, fetchBlocks } = vi.hoisted(
  () => ({
    reportComment: vi.fn(() => Promise.resolve({ id: "r1", status: "open" })),
    fetchMyCommentReports: vi.fn(() => Promise.resolve(new Set<string>())),
    fetchBlocks: vi.fn(() => Promise.resolve([] as unknown[])),
  }),
);
vi.mock("@/api/moderation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/moderation")>()),
  reportComment,
  fetchMyCommentReports,
  fetchBlocks,
}));

const anchor: CommentAnchor = {
  kind: "sheet-cell",
  tabId: "tab1",
  rowId: "r1",
  colId: "c1",
};

/** A thread opened by user 7 ("mallory") with a reply from user 1 (me). */
function thread() {
  let n = 0;
  const id = () => `id-${++n}`;
  const t = createThread(
    anchor,
    "spam spam spam",
    { userId: "7", username: "mallory" },
    id,
    id,
    () => 1_000,
  );
  return addReply(t, "please stop", { userId: "1", username: "me" }, id, () => 2_000);
}

function renderCard(path = "/s/doc-1") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const t = thread();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/s/:id"
            element={
              <CommentThreadCard
                thread={t}
                currentUserId="1"
                onReply={vi.fn()}
                onResolveToggle={vi.fn()}
                onEdit={vi.fn()}
                onDelete={vi.fn()}
              />
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return t;
}

function openMenu(index: number) {
  const trigger = screen.getAllByRole("button", { name: "More actions" })[index];
  for (const type of ["pointerdown", "pointerup", "click"]) {
    fireEvent(
      trigger,
      new PointerEvent(type, { bubbles: true, cancelable: true, button: 0 }),
    );
  }
}

describe("CommentThreadCard — Report", () => {
  beforeEach(() => {
    reportComment.mockClear();
    fetchMyCommentReports.mockResolvedValue(new Set());
    fetchBlocks.mockResolvedValue([]);
  });

  it("offers Report on somebody else's comment and Edit/Delete on mine", async () => {
    renderCard();
    // Both comments have a menu now: mallory's first, mine second.
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "More actions" })).toHaveLength(2),
    );
    openMenu(0);
    expect(await screen.findByRole("menuitem", { name: "Report" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
  });

  it("sends the comment, its thread, author and text", async () => {
    const t = renderCard();
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "More actions" })).toHaveLength(2),
    );
    openMenu(0);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Report" }));
    fireEvent.click(await screen.findByRole("radio", { name: "Spam" }));
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    await waitFor(() =>
      expect(reportComment).toHaveBeenCalledWith("doc-1", {
        targetType: "comment",
        targetId: t.comments[0].id,
        threadId: t.id,
        snapshot: "spam spam spam",
        authorId: 7,
        reason: "spam",
      }),
    );
    // Hidden for the reporter at once.
    expect(await screen.findByText("You reported this comment")).toBeInTheDocument();
  });

  it("collapses a comment I reported earlier, until I ask to see it", async () => {
    const t = thread();
    fetchMyCommentReports.mockResolvedValue(new Set([t.comments[0].id]));
    renderCard();
    expect(await screen.findByText("You reported this comment")).toBeInTheDocument();
    expect(screen.queryByText("spam spam spam")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByText("spam spam spam")).toBeInTheDocument();
  });

  it("collapses a comment from somebody I blocked", async () => {
    fetchBlocks.mockResolvedValue([
      {
        user: { id: 7, username: "mallory", photo: null },
        createdAt: "2026-12-01T00:00:00.000Z",
      },
    ]);
    renderCard();
    expect(await screen.findByText("Comment from a blocked user")).toBeInTheDocument();
    expect(screen.getByText("please stop")).toBeInTheDocument();
  });
});

describe("CommentThreadCard on a share link", () => {
  beforeEach(() => {
    reportComment.mockClear();
    fetchMyCommentReports.mockResolvedValue(new Set());
    fetchBlocks.mockResolvedValue([
      {
        user: { id: 7, username: "mallory", photo: null },
        createdAt: "2026-12-01T00:00:00.000Z",
      },
    ]);
  });

  /** `/shared/:token` names no `:id`; the shared view provides the document. */
  function renderShared(currentUserId: string) {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const t = thread();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/shared/tok-1"]}>
          <Routes>
            <Route
              path="/shared/:token"
              element={
                <CommentDocumentContext.Provider
                  value={{ documentId: "doc-1", shareToken: "tok-1" }}
                >
                  <CommentThreadCard
                    thread={t}
                    currentUserId={currentUserId}
                    onReply={vi.fn()}
                    onResolveToggle={vi.fn()}
                    onEdit={vi.fn()}
                    onDelete={vi.fn()}
                  />
                </CommentDocumentContext.Provider>
              }
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return t;
  }

  it("collapses a blocked user's comment for a signed-in reader", async () => {
    renderShared("1");
    expect(await screen.findByText("Comment from a blocked user")).toBeInTheDocument();
    expect(fetchMyCommentReports).toHaveBeenCalledWith("doc-1");
  });

  it("reports by the document id, with the token as proof of access", async () => {
    const t = renderShared("1");
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "More actions" })).toHaveLength(2),
    );
    openMenu(0);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Report" }));
    fireEvent.click(await screen.findByRole("radio", { name: "Spam" }));
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    await waitFor(() =>
      expect(reportComment).toHaveBeenCalledWith(
        "doc-1",
        expect.objectContaining({
          shareToken: "tok-1",
          targetId: t.comments[0].id,
        }),
      ),
    );
  });

  it("leaves an anonymous guest alone: no block list, no Report", async () => {
    fetchBlocks.mockClear();
    renderShared("anon-1234");
    expect(screen.getByText("spam spam spam")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
    expect(fetchBlocks).not.toHaveBeenCalled();
  });
});
