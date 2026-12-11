/**
 * The file viewer's download feedback, end to end: `/f/:id` sits outside
 * `Layout`, so `FileDetail` mounts its own `UploadPanel`. These tests run the
 * real download queue and the real panel, so a viewer download that queues
 * but shows nothing (panel unmounted, wrong queue) fails here.
 * `file-detail.test.tsx` mocks both away to test navigation.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";

// jsdom ships no matchMedia; `SidebarProvider` reads it via `useIsMobile()`.
if (typeof window.matchMedia !== "function") {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

vi.mock("@/api/auth", () => ({
  fetchMe: vi.fn(async () => ({
    id: 1,
    username: "u",
    email: "u@e.com",
    photo: null,
  })),
  isAuthExpiredError: () => false,
  fetchWithAuth: vi.fn(),
}));
vi.mock("@/api/documents", () => ({
  fetchDocument: vi.fn(),
  renameDocument: vi.fn(async () => {}),
  // Imported by the upload queue the real panel subscribes to.
  createDocument: vi.fn(),
  discardDocument: vi.fn(),
}));
vi.mock("@/api/workspaces", () => ({
  fetchWorkspaces: vi.fn(),
  createWorkspaceDocument: vi.fn(),
}));

// Chrome the layout mounts but this test is not about: the sidebar, the
// notification bell (SSE), the share dialog, the chat panel, and the PDF
// collab stack (only imported, never rendered for an image).
vi.mock("@/components/app-sidebar", () => ({ AppSidebar: () => null }));
vi.mock("@/components/notifications/notification-bell", () => ({
  NotificationBell: () => null,
}));
vi.mock("@/components/share-dialog", () => ({ ShareDialog: () => null }));
vi.mock("@/components/chat/chat-panel-slot", () => ({
  ChatPanelToggle: () => null,
  LazyChatPanel: () => null,
}));
vi.mock("@/app/files/pdf-collab", () => ({
  PdfCollabProvider: ({ children }: { children: React.ReactNode }) => children,
  PdfHeaderActions: () => null,
  PdfCollabBody: () => null,
}));

// The viewer itself is exercised in image-viewer.test.tsx; here it is a
// stand-in whose only job is to expose the `onClose` it was handed, which is
// what the Esc key calls.
vi.mock("@/app/files/image-viewer", () => ({
  ImageViewer: ({ onClose }: { onClose?: () => void }) => (
    <button onClick={() => onClose?.()}>viewer-esc</button>
  ),
}));

import { fetchDocument } from "@/api/documents";
import { fetchWorkspaces } from "@/api/workspaces";
import { fetchWithAuth } from "@/api/auth";
import { __resetForTest } from "@/app/documents/download-queue";
import type { Document } from "@/types/documents";
import { FileDetail } from "@/app/files/file-detail";
import { TooltipProvider } from "@/components/ui/tooltip";

const workspaces = [
  { id: "w1", name: "First", slug: "first", createdAt: "" },
  { id: "w2", name: "Second", slug: "second", createdAt: "" },
];

/** The document the route resolves, with only the read fields spelled out. */
function imageDoc(folderId: string | null = null): Document {
  return {
    id: "d1",
    title: "cat.png",
    type: "image",
    fileId: "abc.png",
    workspaceId: "w2",
    folderId,
  } as Document;
}

// The folder rides in the query string, so the probe has to show it — a
// pathname-only probe reads the same whether the folder survived or not.
function LocationProbe() {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{pathname + search}</div>;
}

function renderDetail() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      {/* The phone header's More menu wears a tooltip, as the app shell
          provides. */}
      <TooltipProvider>
        <MemoryRouter initialEntries={["/f/d1"]}>
          <Routes>
            <Route path="/f/:id" element={<FileDetail />} />
            <Route path="*" element={<LocationProbe />} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("FileDetail download feedback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetForTest();
    vi.mocked(fetchDocument).mockResolvedValue(imageDoc());
    vi.mocked(fetchWorkspaces).mockResolvedValue(workspaces);
    URL.createObjectURL = vi.fn(() => "blob:test/1") as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    return () => click.mockRestore();
  });

  it("shows the viewer's download in the panel until it is saved", async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      new Response(new Uint8Array(4), {
        headers: { "Content-Type": "image/png", "Content-Length": "4" },
      }),
    );
    renderDetail();
    await userEvent.click(
      await screen.findByRole("button", { name: "Download image" }),
    );

    expect(await screen.findByText("Saved")).toBeTruthy();
  });

  it("keeps a failed viewer download in the panel with Retry", async () => {
    vi.mocked(fetchWithAuth).mockResolvedValue(
      new Response("", { status: 404 }),
    );
    renderDetail();
    await userEvent.click(
      await screen.findByRole("button", { name: "Download image" }),
    );

    expect(await screen.findByText("This file no longer exists.")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Retry downloading cat.png" }),
    ).toBeTruthy();
  });
});
