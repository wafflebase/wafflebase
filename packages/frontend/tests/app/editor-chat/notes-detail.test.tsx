import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

const doc = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("@yorkie-js/react", async () =>
  (await import("./harness")).yorkieMock(() => doc.current),
);
vi.mock("@/api/auth", async () => (await import("./harness")).authMock);
vi.mock("@/api/workspaces", async () => (await import("./harness")).workspacesMock);
vi.mock("@/api/documents", async () =>
  (await import("./harness")).documentsMock("note"),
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
vi.mock("@/components/user-presence", () => ({ UserPresence: () => null }));
vi.mock("@/app/notes/notes-view", () => ({ NotesView: () => null }));
vi.mock("@/app/notes/notes-toolbar", () => ({ NotesToolbar: () => null }));
vi.mock("@/app/notes/notes-export-button", () => ({
  NotesExportButton: () => <button>Export note</button>,
}));

import { NotesDetail } from "@/app/notes/notes-detail";
import { describeEditorChatPanel, fakeDoc, renderEditor } from "./harness";

doc.current = fakeDoc();

// Notes has no comments, so chat shares the slot with version history.
describeEditorChatPanel("notes", {
  route: "/n/:id",
  documentId: "note-1",
  element: () => <NotesDetail />,
  other: { label: "version history", testId: "history-panel" },
  preview: true,
});

it("withholds the note's Export menu while a revision preview is open", async () => {
  renderEditor({ route: "/n/:id", url: "/n/note-1", element: <NotesDetail /> });
  await screen.findByTestId("slot-export");

  await userEvent.click(
    await screen.findByRole("button", { name: "Show version history" }),
  );
  await userEvent.click(await screen.findByText("Preview revision"));
  await screen.findByTestId("revision-preview");
  expect(screen.queryByTestId("slot-export")).toBeNull();

  await userEvent.click(screen.getByText("Close preview"));
  expect(await screen.findByTestId("slot-export")).toBeInTheDocument();
});
