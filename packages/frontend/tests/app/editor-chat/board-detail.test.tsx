import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const doc = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("@yorkie-js/react", async () =>
  (await import("./harness")).yorkieMock(() => doc.current),
);
vi.mock("@/api/auth", async () => (await import("./harness")).authMock);
vi.mock("@/api/workspaces", async () => (await import("./harness")).workspacesMock);
vi.mock("@/api/documents", async () =>
  (await import("./harness")).documentsMock("board"),
);
vi.mock("@/components/site-header", async () =>
  (await import("./harness")).siteHeaderMock,
);
vi.mock("@/components/chat/chat-panel-slot", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/chat/chat-panel-slot")>()),
  LazyChatPanel: (await import("./harness")).ChatPanelMarker,
}));
vi.mock("@/components/history/history-panel-lazy", async () => ({
  LazyHistoryPanel: (await import("./harness")).MockHistoryPanel,
}));
vi.mock("@/components/history/revision-preview", async () => ({
  RevisionPreviewOverlay: (await import("./harness")).MockRevisionOverlay,
}));
vi.mock("@/hooks/use-presence-updater", () => ({ usePresenceUpdater: () => undefined }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/components/app-sidebar", () => ({ AppSidebar: () => null }));
vi.mock("@/components/share-dialog", () => ({ ShareDialog: () => null }));
// The export menu records what it was handed: whether the view's store
// reached it through the header's export slot.
vi.mock("@/app/board/board-export-menu", () => ({
  BoardExportMenu: ({ store, inHeader }: { store: unknown; inHeader?: boolean }) => (
    <div data-testid="export-menu">{`${store ? "store" : "no store"} ${inHeader ? "header" : "canvas"}`}</div>
  ),
}));
vi.mock("@/components/user-presence", () => ({ UserPresence: () => null }));
// The view hands its store up once mounted, as the real one does when the
// board document loads.
vi.mock("@/app/board/board-view", async () => {
  const { useEffect } = await import("react");
  return {
    BoardView: ({
      onExportTargetChange,
    }: {
      onExportTargetChange?: (t: { store: object; editor: null } | null) => void;
    }) => {
      useEffect(() => {
        onExportTargetChange?.({ store: {}, editor: null });
        return () => onExportTargetChange?.(null);
      }, [onExportTargetChange]);
      return null;
    },
  };
});
// The board's comments are drawn by its collab provider from the
// `panel={[open, setOpen]}` pair the page hands it.
vi.mock("@/app/board/rituals/board-collab-context", async () => ({
  BoardCollabProvider: (await import("./harness")).PanelPairProvider,
}));
vi.mock("@/app/board/rituals/board-comments-panel", async () => {
  const h = await import("./harness");
  return {
    BoardCommentsToggle: h.PanelPairToggle,
    BoardCommentsPanel: h.PanelPairPanel,
  };
});

import { BoardDetail } from "@/app/board/board-detail";
import { describeEditorChatPanel, fakeDoc, renderEditor } from "./harness";

doc.current = fakeDoc();

describeEditorChatPanel("board", {
  route: "/b/:id",
  documentId: "board-1",
  element: () => <BoardDetail />,
  other: { label: "comments", testId: "comments-panel" },
  preview: true,
});

// Export sits in the header's export slot, as in Docs and Slides, so a
// phone finds it in the More menu rather than floating on the canvas.
describe("board export", () => {
  const mount = () =>
    renderEditor({ route: "/b/:id", url: "/b/board-1", element: <BoardDetail /> });

  it("puts the menu in the header's export slot with the view's store", async () => {
    mount();
    const slot = await screen.findByTestId("slot-export");
    await waitFor(() =>
      expect(within(slot).getByTestId("export-menu").textContent).toBe("store header"),
    );
  });

  // It would export the live board, not the revision on screen.
  it("withholds the menu while a revision preview is open", async () => {
    mount();
    await screen.findByTestId("slot-export");
    await userEvent.click(
      await screen.findByRole("button", { name: "Show version history" }),
    );
    await userEvent.click(await screen.findByText("Preview revision"));
    await screen.findByTestId("revision-preview");
    await waitFor(() => expect(screen.queryByTestId("export-menu")).toBeNull());
  });
});
