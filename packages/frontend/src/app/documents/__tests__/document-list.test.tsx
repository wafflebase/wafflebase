import { describe, it, expect, vi } from "vitest";
import { StrictMode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DocumentList } from "@/app/documents/document-list";
import type { ChannelSummary, ChatDiscussedDocument } from "@/api/chat";
import { chatKeys } from "@/components/chat/chat-cache";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Document } from "@/types/documents";

// The list's sr-only status region repeats the visible count and search
// status for screen readers; these assertions are about the visible copy.
const VISIBLE = { ignore: "script, style, [role=status]" };

function doc(id: number, title: string): Document {
  return {
    id,
    title,
    type: "doc",
    workspaceId: "ws-1",
    canManage: true,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  } as unknown as Document;
}

function listTree(
  props: Parameters<typeof DocumentList>[0],
  client = new QueryClient(),
) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <DocumentList {...props} />
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function renderList(
  props: Parameters<typeof DocumentList>[0],
  client = new QueryClient(),
) {
  return render(listTree(props, client));
}

/** `n` documents, newest first so page order matches their numbers. */
function manyDocs(n: number): Document[] {
  return Array.from({ length: n }, (_, i) => ({
    ...doc(i + 1, `Doc ${i + 1}`),
    updatedAt: new Date(Date.UTC(2026, 10, 1) - i * 60_000).toISOString(),
  }));
}

function channel(over: Partial<ChannelSummary> & { id: string }): ChannelSummary {
  return {
    kind: "public",
    name: over.id,
    topic: null,
    archived: false,
    isDefault: false,
    isMember: true,
    canManage: false,
    members: [],
    lastSeq: 10,
    lastReadSeq: 10,
    unreadCount: 0,
    mentionCount: 0,
    lastMessageAt: null,
    ...over,
  } as ChannelSummary;
}

/**
 * A client already holding what the workspace shell has fetched: the
 * signed-in user, the channel list, and the discussed documents.
 */
function chatClient(
  channels: ChannelSummary[],
  discussed: ChatDiscussedDocument[],
  chatEnabled = true,
): QueryClient {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  });
  client.setQueryData(["me"], { id: 1 });
  client.setQueryData(["workspaces"], [
    { id: "ws-1", name: "Team", slug: "team", createdAt: "", chatEnabled },
  ]);
  client.setQueryData(chatKeys.channels("ws-1"), channels);
  client.setQueryData(chatKeys.discussed("ws-1"), discussed);
  return client;
}

const TWO_HOURS_AGO = () => new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

// Slow even on an idle machine, so the default 5 s runs out when the machine is
// busy.
describe("DocumentList", { timeout: 20_000 }, () => {
  it("shows a title exactly as typed, not re-cased", () => {
    renderList({ data: [doc(1, "Meeting notes")] });
    const title = screen.getByText("Meeting notes");
    expect(title.className).not.toContain("capitalize");
    // The full title stays reachable when the cell truncates it.
    expect(title.getAttribute("title")).toBe("Meeting notes");
  });

  it("says the filter matched nothing rather than that nothing exists", () => {
    renderList({ data: [doc(1, "Budget")] });
    fireEvent.change(screen.getByLabelText("Search documents by title"), {
      target: { value: "zzzz" },
    });

    expect(screen.getByText("No documents match your filters")).toBeTruthy();
    expect(screen.queryByText("No documents yet")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByText("Budget")).toBeTruthy();
  });

  it("calls an empty folder empty, and an empty workspace new", () => {
    const { unmount } = renderList({ data: [], folderId: "f-1" });
    expect(screen.getByText("This folder is empty")).toBeTruthy();
    unmount();

    // The root's empty state is the first-run "Start a new…" panel
    // (docs/design/onboarding.md section 3).
    renderList({ data: [] });
    expect(screen.getByText("Nothing here yet")).toBeTruthy();
  });

  it("keeps Clear selection beside the count, not after the actions", () => {
    renderList({ data: [doc(1, "Budget"), doc(2, "Roadmap")] });
    fireEvent.click(screen.getAllByRole("checkbox")[1]);

    const count = screen.getByText("1 selected", VISIBLE);
    const clear = screen.getByRole("button", { name: "Clear selection" });
    // Same row as the count, so on a phone the ✕ can't wrap onto a line
    // of its own and push the table down.
    expect(clear.parentElement).toBe(count.parentElement);
    // Labels stay announced while a phone shows the actions icon-only.
    expect(screen.getByRole("button", { name: "Move to Trash" })).toBeTruthy();
  });

  it("marks active type filters with a neutral badge, not a second accent", async () => {
    renderList({ data: [doc(1, "Budget")] });
    fireEvent.pointerDown(screen.getByRole("button", { name: /^Type/ }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: /Docs/ }));

    const badge = screen.getByText("filters active").parentElement!;
    expect(badge.className).not.toContain("bg-primary");
  });

  it("shows pagination only when there is a second page", () => {
    const { unmount } = renderList({
      data: Array.from({ length: 50 }, (_, i) => doc(i + 1, `Doc ${i + 1}`)),
    });
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    unmount();

    renderList({ data: manyDocs(51) });
    expect(screen.getByRole("button", { name: "Next" })).toBeTruthy();
    expect(screen.getByText("1–50 of 51")).toBeTruthy();
  });

  it("stays on its page when the presence poll replaces the data", () => {
    const { rerender } = renderList({ data: manyDocs(51) });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("51–51 of 51")).toBeTruthy();

    // The 5 s poll hands over a new array of the same documents.
    rerender(listTree({ data: manyDocs(51) }));
    expect(screen.getByText("51–51 of 51")).toBeTruthy();
  });

  it("shows the caller's page and hands page changes back to it", () => {
    const onPageIndexChange = vi.fn();
    const props = { data: manyDocs(51), onPageIndexChange };
    // StrictMode replays mount effects; neither run may reset the URL's page.
    const { rerender } = render(
      <StrictMode>{listTree({ ...props, pageIndex: 1 })}</StrictMode>,
    );
    expect(screen.getByText("51–51 of 51")).toBeTruthy();
    expect(onPageIndexChange).not.toHaveBeenCalled();

    // The pager asks; the page moves only when the caller says so.
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(onPageIndexChange).toHaveBeenLastCalledWith(0);
    expect(screen.getByText("51–51 of 51")).toBeTruthy();

    // A re-sort still starts again on page 1, through the caller.
    onPageIndexChange.mockClear();
    fireEvent.click(screen.getByRole("button", { name: /^Title/ }));
    expect(onPageIndexChange).toHaveBeenCalledWith(0);

    // A page past the end (a stale URL) lands on the last one.
    onPageIndexChange.mockClear();
    rerender(<StrictMode>{listTree({ ...props, pageIndex: 7 })}</StrictMode>);
    expect(onPageIndexChange).toHaveBeenCalledWith(1);
  });

  it("selects the page with Select all, and every match only on request", () => {
    renderList({ data: manyDocs(51) });
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select all on this page" }),
    );
    expect(screen.getByText("50 selected", VISIBLE)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Select all 51" }));
    expect(screen.getByText("51 selected", VISIBLE)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Select all \d/ })).toBeNull();
  });

  it("drops a selected row that someone else removed", () => {
    const { rerender } = renderList({
      data: [doc(1, "Budget"), doc(2, "Roadmap")],
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Budget" }));
    expect(screen.getByText("1 selected", VISIBLE)).toBeTruthy();

    rerender(listTree({ data: [doc(2, "Roadmap")] }));
    expect(screen.queryByText("1 selected", VISIBLE)).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("announces the selection through one status region", () => {
    renderList({ data: [doc(1, "Budget"), doc(2, "Roadmap")] });
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Budget" }));
    expect(screen.getByRole("status")).toBe(status);
    expect(status.textContent).toBe("1 selected");
  });

  it("exposes the sort state on the column headers", () => {
    renderList({ data: [doc(1, "Budget")] });
    const modified = screen.getByRole("columnheader", { name: /Modified/ });
    expect(modified.getAttribute("aria-sort")).toBe("descending");
    const title = screen.getByRole("columnheader", { name: /Title/ });
    expect(title.getAttribute("aria-sort")).toBe("none");

    fireEvent.click(screen.getByRole("button", { name: /Title/ }));
    expect(title.getAttribute("aria-sort")).toBe("ascending");
    expect(modified.getAttribute("aria-sort")).toBe("none");
  });

  it("moves focus to the search box when Clear selection unmounts", () => {
    renderList({ data: [doc(1, "Budget"), doc(2, "Roadmap")] });
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Budget" }));
    const clear = screen.getByRole("button", { name: "Clear selection" });
    clear.focus();
    fireEvent.click(clear);
    expect(document.activeElement).toBe(
      screen.getByLabelText("Search documents by title"),
    );
  });

  it("leaves focus alone when the person had already left the list", () => {
    const { rerender } = renderList({
      data: [doc(1, "Budget"), doc(2, "Roadmap"), doc(3, "Plan")],
    });
    const roadmap = screen.getByRole("link", { name: "Roadmap" });
    roadmap.focus();
    // A click on blank space: focus goes to <body>, on purpose.
    roadmap.blur();

    rerender(listTree({ data: [doc(1, "Budget"), doc(3, "Plan")] }));
    expect(document.activeElement).toBe(document.body);
  });

  it("lands on page 1 when a filter shrinks the list under a far page", () => {
    const docs = manyDocs(120).map((d, i) => ({
      ...d,
      title: `${i % 2 ? "Beta" : "Alpha"} ${i}`,
    }));
    renderList({ data: docs });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("101–120 of 120")).toBeTruthy();

    // 60 matches: two pages. The reset to page 1 must not lose to a clamp to
    // "the last page" (page 2) computed from the same stale page 3.
    fireEvent.change(screen.getByLabelText("Search documents by title"), {
      target: { value: "Alpha" },
    });
    expect(screen.getByText("1–50 of 60")).toBeTruthy();
  });

  it("leaves a URL page alone when the folder changes with it (Back)", () => {
    const onPageIndexChange = vi.fn();
    const { rerender } = renderList({
      data: manyDocs(120),
      workspaceId: "ws-1",
      folderId: "f-a",
      pageIndex: 0,
      onPageIndexChange,
      onNavigateFolder: vi.fn(),
    });
    // Back from Home to `?folder=f-a&page=3`: folder and page arrive together.
    rerender(
      listTree({
        data: manyDocs(120),
        workspaceId: "ws-1",
        folderId: "f-b",
        pageIndex: 2,
        onPageIndexChange,
        onNavigateFolder: vi.fn(),
      }),
    );
    expect(onPageIndexChange).not.toHaveBeenCalled();
    expect(screen.getByText("101–120 of 120")).toBeTruthy();
  });

  it("moves focus to the row now in place when the focused row goes", () => {
    const { rerender } = renderList({
      data: [doc(1, "Budget"), doc(2, "Roadmap"), doc(3, "Plan")],
    });
    screen.getByRole("link", { name: "Roadmap" }).focus();

    rerender(listTree({ data: [doc(1, "Budget"), doc(3, "Plan")] }));
    expect(document.activeElement).toBe(
      screen.getByRole("link", { name: "Plan" }),
    );
  });

  it("names each row by a real link to the document, not a button row", () => {
    renderList({ data: [doc(1, "Q3 plan")] });
    const link = screen.getByRole("link", { name: "Q3 plan" });
    expect(link.getAttribute("href")).toBe("/d/1");
    // The row stays a row: it is not itself a button wrapping other controls.
    expect(link.closest("tr")?.getAttribute("role")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Open / })).toBeNull();
    // The row menu is named by what it acts on.
    expect(
      screen.getByRole("button", { name: "Actions for Q3 plan" }),
    ).toBeTruthy();
  });

  describe("discussion chip", () => {
    const planning = channel({ id: "c-1", name: "q4-planning" });
    const shared = (over: Partial<ChatDiscussedDocument> = {}) => ({
      documentId: "1",
      channelId: "c-1",
      sharedAt: TWO_HOURS_AGO(),
      seq: "9",
      ...over,
    });

    it("names the channel and opens the document beside it", async () => {
      renderList(
        { data: [doc(1, "Q4 plan")], workspaceId: "ws-1" },
        chatClient([planning], [shared()]),
      );
      const chip = await screen.findByRole("link", {
        name: "Shared in #q4-planning · 2h ago",
      });
      expect(chip.textContent).toBe("# q4-planning");
      expect(chip.getAttribute("href")).toBe("/d/1?chat=c-1");
      expect(chip.querySelector("[data-unread-dot]")).toBeNull();
    });

    it("leaves a right-click on the chip to the link, not the row menu", async () => {
      renderList(
        { data: [doc(1, "Q4 plan")], workspaceId: "ws-1" },
        chatClient([planning], [shared()]),
      );
      const chip = await screen.findByRole("link", {
        name: "Shared in #q4-planning · 2h ago",
      });
      // `fireEvent` returns false when a handler called preventDefault.
      expect(fireEvent.contextMenu(chip)).toBe(true);
      expect(screen.queryByRole("menu")).toBeNull();
    });

    it("shows no chip where the workspace has chat off", async () => {
      renderList(
        { data: [doc(1, "Q4 plan")], workspaceId: "ws-1" },
        chatClient([planning], [shared()], false),
      );
      await screen.findByText("Q4 plan");
      expect(
        screen.queryByRole("link", { name: /Shared in #q4-planning/ }),
      ).toBeNull();
    });

    it("carries the unread dot when the share is past the read position", async () => {
      renderList(
        { data: [doc(1, "Q4 plan")], workspaceId: "ws-1" },
        chatClient(
          [{ ...planning, lastReadSeq: 5, unreadCount: 4 }],
          [shared({ seq: "9" })],
        ),
      );
      const chip = await screen.findByRole("link", {
        name: "Shared in #q4-planning · 2h ago, new messages",
      });
      expect(chip.querySelector("[data-unread-dot]")).not.toBeNull();
      // A dot, never a number.
      expect(chip.textContent).toBe("# q4-planning");
    });

    it("names a DM by the other person", async () => {
      const dm = channel({
        id: "c-1",
        kind: "dm",
        name: null,
        members: [
          { id: 1, username: "me" },
          { id: 2, username: "alice" },
        ] as ChannelSummary["members"],
      });
      renderList(
        { data: [doc(1, "Q4 plan")], workspaceId: "ws-1" },
        chatClient([dm], [shared()]),
      );
      const chip = await screen.findByRole("link", {
        name: "Shared with alice · 2h ago",
      });
      expect(chip.textContent).toBe("alice");
    });

    it("reads the chat cache by the workspace id when the URL has its slug", async () => {
      // The route usually carries the slug, but the stream, the read
      // controls and the send invalidation all key chat by the id.
      renderList(
        { data: [doc(1, "Q4 plan")], workspaceId: "team" },
        chatClient([planning], [shared()]),
      );
      const chip = await screen.findByRole("link", {
        name: "Shared in #q4-planning · 2h ago",
      });
      expect(chip.getAttribute("href")).toBe("/d/1?chat=c-1");
    });

    it("shows nothing for a channel missing from the list", () => {
      renderList(
        { data: [doc(1, "Q4 plan")], workspaceId: "ws-1" },
        chatClient([], [shared()]),
      );
      expect(screen.queryByRole("link", { name: /^Shared / })).toBeNull();
    });

    it("shows nothing on the cross-workspace list", () => {
      renderList(
        { data: [doc(1, "Q4 plan")] },
        chatClient([planning], [shared()]),
      );
      expect(screen.queryByRole("link", { name: /^Shared / })).toBeNull();
    });
  });

  it("opens a folder from a keyboard-reachable button", () => {
    const onNavigateFolder = vi.fn();
    renderList({
      data: [],
      workspaceId: "ws-1",
      folders: [
        {
          id: "f-1",
          name: "Archive",
          parentId: null,
          authorID: null,
          createdAt: "2026-11-01T00:00:00.000Z",
        },
      ],
      onNavigateFolder,
    });
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(onNavigateFolder).toHaveBeenCalledWith("f-1");
  });

  it("sizes header and body cells alike, and drops the header when empty", () => {
    renderList({ data: [doc(1, "Budget")] });
    // The widths and breakpoints live on the header cells as well as the
    // body cells, so the two agree on every column whatever rows show.
    const sizing = (el: Element) =>
      el.className
        .split(/\s+/)
        .filter((c) => /^(?:[a-z]+:)?(?:w-|min-w-|max-w-|hidden$|table-cell$)/.test(c));
    const bodyCells = Array.from(
      screen.getByRole("link", { name: "Budget" }).closest("tr")!.children,
    );
    const bodySizing = bodyCells.map(sizing);
    expect(bodySizing.every((tokens) => tokens.length > 0)).toBe(true);
    const headerSizing = screen.getAllByRole("columnheader").map(sizing);
    expect(headerSizing).toEqual(bodySizing);

    // A filter that empties the body leaves no sort or Select all controls
    // over nothing; the empty state's one cell spans every column.
    fireEvent.change(screen.getByLabelText("Search documents by title"), {
      target: { value: "zzzz" },
    });
    expect(screen.queryByRole("link", { name: "Budget" })).toBeNull();
    expect(screen.queryAllByRole("columnheader")).toHaveLength(0);
    const emptyCell = screen
      .getByText("No documents match your filters")
      .closest("td")!;
    expect(emptyCell.colSpan).toBe(bodyCells.length);
  });

  it("hides columns by the table's width, keeping the row menu column", () => {
    renderList({ data: [doc(1, "Budget")] });
    const row = screen.getByRole("link", { name: "Budget" }).closest("tr")!;
    const classes = Array.from(row.children).map((td) => td.className);
    // Container queries, so an open sidebar on a 640–900px tablet viewport
    // drops columns the same way a phone does.
    expect(row.closest(".\\@container")).not.toBeNull();
    // select, title, owner, modified, created, actions
    expect(classes[2]).toContain("hidden");
    expect(classes[2]).toContain("@xl:table-cell");
    expect(classes[3]).toContain("@md:table-cell");
    expect(classes[4]).toContain("@3xl:table-cell");
    expect(classes[5]).not.toContain("hidden");
  });
});
