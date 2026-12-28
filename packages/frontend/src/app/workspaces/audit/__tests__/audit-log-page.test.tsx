import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { toast } from "sonner";

import {
  exportAuditLog,
  fetchAuditActors,
  fetchAuditLog,
  type AuditEvent,
} from "@/api/audit-log";
import { clickDownload } from "@/api/download-file";
import { HttpError } from "@/api/http-error";
import { fetchWorkspace, type WorkspaceDetail } from "@/api/workspaces";
import AuditLogPage from "../audit-log-page";
import { auditLogPath } from "../audit-paths";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn() }),
}));
vi.mock("@/api/auth", () => ({ isAuthExpiredError: () => false }));
vi.mock("@/api/workspaces", () => ({ fetchWorkspace: vi.fn() }));
vi.mock("@/api/download-file", () => ({ clickDownload: vi.fn() }));
vi.mock("@/api/audit-log", () => ({
  fetchAuditLog: vi.fn(),
  fetchAuditActors: vi.fn(),
  exportAuditLog: vi.fn(),
}));

function event(id: string, over: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id,
    createdAt: "2026-12-28T03:00:00.000Z",
    action: "document.trashed",
    actor: { id: 1, name: "ada", email: "ada@example.com" },
    via: { type: "session", name: null },
    target: { type: "document", id: "d1", name: `Doc ${id}` },
    ownerName: null,
    metadata: null,
    ...over,
  };
}

const NO_FILTER = {
  action: undefined,
  actorId: undefined,
  from: undefined,
  to: undefined,
};

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[auditLogPath("acme")]}>
        <Routes>
          <Route
            path="/w/:workspaceId/settings/audit-log"
            element={<AuditLogPage />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const rows = async () =>
  within(await screen.findByRole("list", { name: "Audit log" })).getAllByRole(
    "listitem",
  );

describe("AuditLogPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchWorkspace).mockResolvedValue({
      id: "ws-1",
      slug: "acme",
      name: "Acme",
    } as WorkspaceDetail);
    vi.mocked(fetchAuditActors).mockResolvedValue([
      { id: 1, name: "ada", email: "ada@example.com" },
      { id: 9, name: null, email: null },
    ]);
    vi.mocked(fetchAuditLog).mockResolvedValue({
      events: [event("a")],
      nextCursor: null,
    });
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    // jsdom has neither, and the Radix select calls both.
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.scrollIntoView = () => {};
  });

  it("says who did what, how, and copes with an unknown event", async () => {
    vi.mocked(fetchAuditLog).mockResolvedValue({
      events: [
        event("a", { via: { type: "api_key", name: "CI (wfb_ab…)" } }),
        event("b", { action: "vault.opened", metadata: { door: "north" } }),
        event("c", { actor: { id: 9, name: null, email: null } }),
      ],
      nextCursor: null,
    });
    renderPage();
    const [first, second, third] = await rows();
    expect(first.textContent).toContain("Document moved to trash · Doc a");
    expect(first.textContent).toContain(
      "adaada@example.comwith API key CI (wfb_ab…)",
    );
    expect(second.textContent).toContain("vault.opened");
    expect(second.textContent).toContain("door: north");
    expect(third.textContent).toContain("Deleted account");
    expect(fetchAuditLog).toHaveBeenCalledWith("ws-1", NO_FILTER, null);
  });

  it("filters by activity, person and day", async () => {
    renderPage();
    await rows();
    await userEvent.click(screen.getByRole("combobox", { name: "Activity" }));
    await userEvent.click(
      await screen.findByRole("option", { name: "All: Share links" }),
    );
    await userEvent.click(screen.getByRole("combobox", { name: "Person" }));
    await userEvent.click(
      await screen.findByRole("option", { name: "Deleted account" }),
    );
    fireEvent.change(screen.getByLabelText("To"), {
      target: { value: "2026-12-28" },
    });
    await waitFor(() =>
      expect(fetchAuditLog).toHaveBeenLastCalledWith(
        "ws-1",
        {
          action: "share_link",
          actorId: 9,
          from: undefined,
          to: new Date(2026, 11, 29).toISOString(),
        },
        null,
      ),
    );
  });

  it("loads further pages after the first", async () => {
    vi.mocked(fetchAuditLog)
      .mockResolvedValueOnce({ events: [event("a")], nextCursor: "c1" })
      .mockResolvedValueOnce({ events: [event("b")], nextCursor: null });
    renderPage();
    await userEvent.click(
      await screen.findByRole("button", { name: "Load more" }),
    );
    await waitFor(async () => expect(await rows()).toHaveLength(2));
    expect(fetchAuditLog).toHaveBeenLastCalledWith("ws-1", NO_FILTER, "c1");
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("tells an empty log from filters that match nothing", async () => {
    vi.mocked(fetchAuditLog).mockResolvedValue({
      events: [],
      nextCursor: null,
    });
    renderPage();
    expect(await screen.findByText(/Nothing recorded yet/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("From"), {
      target: { value: "2026-12-01" },
    });
    expect(
      await screen.findByText("Nothing matches these filters."),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Clear filters" }),
    );
    expect(await screen.findByText(/Nothing recorded yet/)).toBeTruthy();
  });

  it("keeps the filters and offers a retry when loading fails", async () => {
    vi.mocked(fetchAuditLog).mockRejectedValueOnce(new TypeError("offline"));
    renderPage();
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByRole("combobox", { name: "Activity" })).toBeTruthy();
    await userEvent.click(retry);
    expect(await rows()).toHaveLength(1);
  });

  it("tells a member the log is for owners", async () => {
    vi.mocked(fetchAuditLog).mockRejectedValue(new HttpError("no", 403));
    renderPage();
    expect(
      await screen.findByText(
        "Only owners of this workspace can see its audit log.",
      ),
    ).toBeTruthy();
  });

  it("downloads what the filters show, and says when it was cut short", async () => {
    vi.mocked(exportAuditLog).mockResolvedValue({
      blob: new Blob(["x"]),
      truncated: true,
    });
    renderPage();
    await rows();
    await userEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    await waitFor(() =>
      expect(clickDownload).toHaveBeenCalledWith(
        "blob:x",
        "acme-audit-log.csv",
      ),
    );
    expect(exportAuditLog).toHaveBeenCalledWith("ws-1", NO_FILTER);
    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringContaining("50,000"),
    );
  });
});
