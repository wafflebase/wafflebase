/**
 * Back-button wiring for the image viewer — issue #840.
 *
 * `image-viewer.test.tsx` covers the Esc key against an injected callback.
 * These tests cover the other half: that the real `/f/:id` image layout
 * renders the header back button through `FileShell`'s `headerLeading` slot
 * and `SiteHeader`'s `leading` slot, and that both it and the viewer's Esc
 * callback land on the document's own workspace list. Without them the
 * feature could be silently unwired (slot dropped, `onClose` not passed,
 * wrong path) with a green suite.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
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
}));
vi.mock("@/api/documents", () => ({
  fetchDocument: vi.fn(),
  renameDocument: vi.fn(async () => {}),
}));
vi.mock("@/api/workspaces", () => ({
  fetchWorkspaces: vi.fn(),
}));
vi.mock("@/app/documents/download-queue", () => ({
  downloadDocuments: vi.fn(async () => {}),
}));
vi.mock("@/app/documents/upload-panel", () => ({ UploadPanel: () => null }));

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
import { downloadDocuments } from "@/app/documents/download-queue";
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

describe("FileDetail image layout back navigation", () => {
  // Defaults live here, not in the `vi.mock` factory: a test below replaces
  // `fetchWorkspaces` with a promise that never settles, and `clearAllMocks`
  // would not put a factory implementation back.
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchDocument).mockResolvedValue(imageDoc());
    vi.mocked(fetchWorkspaces).mockResolvedValue(workspaces);
  });

  it("renders the header back button and returns to the workspace list", async () => {
    renderDetail();
    const back = await screen.findByRole("button", {
      name: "Back to documents",
    });
    // Rendered through the header's leading slot, left of the title.
    expect(back.closest("header")).toBeTruthy();
    expect(
      back.compareDocumentPosition(screen.getByText("cat.png")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await userEvent.click(back);
    // w2 is the document's own workspace, not merely the first one.
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe("/w/second/documents"),
    );
  });

  it("hands the viewer the same destination for Esc", async () => {
    renderDetail();
    await userEvent.click(await screen.findByText("viewer-esc"));
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe("/w/second/documents"),
    );
  });

  // A file opened from a folder used to come back to the workspace root,
  // because the folder never left `fetchDocument`'s response.
  it("returns to the folder the image lives in", async () => {
    vi.mocked(fetchDocument).mockResolvedValue(imageDoc("f1"));

    renderDetail();
    await userEvent.click(
      await screen.findByRole("button", { name: "Back to documents" }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe(
        "/w/second/documents?folder=f1",
      ),
    );
  });

  // Opening `/f/:id` directly and hitting Back immediately: the destination
  // is not known yet, and guessing it means landing on the cross-workspace
  // list with the folder lost — the very outcome this feature fixes.
  it("stays put while the workspace list is still loading", async () => {
    vi.mocked(fetchWorkspaces).mockReturnValue(new Promise(() => {}));
    vi.mocked(fetchDocument).mockResolvedValue(imageDoc("f1"));

    renderDetail();
    const back = await screen.findByRole("button", {
      name: "Back to documents",
    });
    expect(back).toBeDisabled();

    // Esc shares the same callback, and it cannot be disabled — assert it is
    // inert rather than trusting the button's disabled state to cover both.
    await userEvent.click(await screen.findByText("viewer-esc"));
    expect(screen.queryByTestId("location")).toBeNull();
  });

  it("hands the viewer that same folder for Esc", async () => {
    vi.mocked(fetchDocument).mockResolvedValue(imageDoc("f1"));

    renderDetail();
    await userEvent.click(await screen.findByText("viewer-esc"));
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe(
        "/w/second/documents?folder=f1",
      ),
    );
  });
});

describe("FileDetail download", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchDocument).mockResolvedValue(imageDoc());
    vi.mocked(fetchWorkspaces).mockResolvedValue(workspaces);
  });

  // The header button hands off to the download queue, whose rows in the
  // transfers panel report progress and failure (no toast here any more).
  it("queues the document through the download queue", async () => {
    renderDetail();
    await userEvent.click(
      await screen.findByRole("button", { name: "Download image" }),
    );
    expect(downloadDocuments).toHaveBeenCalledWith([
      { id: "d1", title: "cat.png", fileId: "abc.png" },
    ]);
  });
});

// On a phone the header itself leads with Back (`SiteHeader` `backTo`, wired
// through `FileShell`), so the image layout drops its own arrow rather than
// showing two side by side.
describe("FileDetail image layout on a phone", () => {
  const wideWidth = window.innerWidth;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchDocument).mockResolvedValue(imageDoc("f1"));
    vi.mocked(fetchWorkspaces).mockResolvedValue(workspaces);
    window.innerWidth = 393;
    return () => {
      window.innerWidth = wideWidth;
      window.history.replaceState(null, "");
    };
  });

  it("shows one Back in place of the sidebar trigger, up to the folder", async () => {
    renderDetail();
    const back = await screen.findByRole("button", { name: "Back" });

    expect(screen.queryByRole("button", { name: "Back to documents" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Toggle Sidebar" })).toBeNull();

    // `/f/d1` is the first entry: a deep link, so Back goes up, not back.
    await waitFor(() => expect(back).toBeEnabled());
    await userEvent.click(back);
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe(
        "/w/second/documents?folder=f1",
      ),
    );
  });

  // Prev and next push an entry per image, so retracing history would step
  // back through every image seen. Back closes the viewer instead, as Esc
  // and the wide header's "Back to documents" do.
  it("closes the viewer even with images behind it in history", async () => {
    window.history.replaceState({ idx: 4 }, "");
    renderDetail();
    const back = await screen.findByRole("button", { name: "Back" });

    await waitFor(() => expect(back).toBeEnabled());
    await userEvent.click(back);
    await waitFor(() =>
      expect(screen.getByTestId("location").textContent).toBe(
        "/w/second/documents?folder=f1",
      ),
    );
  });
});
