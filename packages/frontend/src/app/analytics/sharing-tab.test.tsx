import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";

import { revokeWorkspaceShareLinks } from "@/api/share-links";

import {
  getWorkspaceSharing,
  type WorkspaceSharing,
} from "@/api/workspace-insights";
import { formatExactDate } from "@/app/documents/document-list-utils";
import { SharingTab } from "./sharing-tab";

vi.mock("@/api/workspace-insights", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workspace-insights")>()),
  getWorkspaceSharing: vi.fn(),
}));
vi.mock("@/api/share-links", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/share-links")>()),
  revokeWorkspaceShareLinks: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const EXPIRES = "2030-06-15T12:00:00Z";

const SHARING: WorkspaceSharing = {
  totalLinks: 3,
  byRole: [
    { role: "viewer", count: 2 },
    { role: "editor", count: 1 },
  ],
  neverExpiring: 2,
  expiringSoon: 1,
  links: [
    {
      id: "l1",
      role: "viewer",
      createdAt: "2026-12-01T12:00:00Z",
      expiresAt: null,
      creator: "Alice",
      document: { id: "d1", type: "doc", title: "Roadmap" },
    },
    {
      id: "l2",
      role: "editor",
      createdAt: "2026-12-02T12:00:00Z",
      expiresAt: EXPIRES,
      creator: null,
      document: { id: "d2", type: "sheet", title: "Budget" },
    },
  ],
};

function renderTab(data: WorkspaceSharing = SHARING) {
  vi.mocked(getWorkspaceSharing).mockResolvedValue(data);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SharingTab workspaceId="ws-1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

/** The `<tr>` holding the given document, anchored by its title. */
function row(title: string): HTMLElement {
  const el = screen.getByText(title).closest("tr");
  if (!el) throw new Error(`No row for ${title}`);
  return el;
}

/** The row checkbox for the link to the given document. */
function pick(title: string): HTMLElement {
  return screen.getByRole("checkbox", { name: `Select the link to ${title}` });
}

function selectAll(): HTMLElement {
  return screen.getByRole("checkbox", { name: "Select all links" });
}

/** Picks every link and confirms the bulk revoke. */
async function revokeBoth() {
  fireEvent.click(pick("Roadmap"));
  fireEvent.click(pick("Budget"));
  fireEvent.click(screen.getByRole("button", { name: "Revoke links" }));
  const dialog = await screen.findByRole("alertdialog", {
    name: "Revoke 2 share links?",
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));
}

/** A stat tile's value, found by its label. */
function stat(label: string): string | null | undefined {
  return screen.getByText(label).previousSibling?.textContent;
}

describe("SharingTab", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows the totals and one tile per role", async () => {
    renderTab();
    await screen.findByText("Roadmap");

    expect(getWorkspaceSharing).toHaveBeenCalledWith("ws-1");
    expect(stat("Share links")).toBe("3");
    expect(stat("Never expiring")).toBe("2");
    expect(stat("Expire within 7 days")).toBe("1");
    expect(stat("Viewer links")).toBe("2");
    expect(stat("Editor links")).toBe("1");
  });

  it("lists each link with its document, role, creator and expiry", async () => {
    renderTab();
    await screen.findByText("Roadmap");

    const roadmap = row("Roadmap");
    expect(
      within(roadmap)
        .getByRole("link", { name: "Roadmap" })
        .getAttribute("href"),
    ).toBe("/d/d1");
    expect(within(roadmap).getByText("Viewer")).toBeTruthy();
    expect(within(roadmap).getByText("Alice")).toBeTruthy();
    expect(within(roadmap).getByText("Never")).toBeTruthy();

    const budget = row("Budget");
    expect(
      within(budget).getByRole("link", { name: "Budget" }).getAttribute("href"),
    ).toBe("/s/d2");
    expect(within(budget).getByText("Editor")).toBeTruthy();
    // A deleted creator reads as a dash.
    expect(within(budget).getByText("—")).toBeTruthy();
    expect(within(budget).queryByText("Never")).toBeNull();
    const expires = within(budget).getByText(formatExactDate(EXPIRES));
    expect(expires.textContent).toMatch(/2030/);
  });

  it("says when the list is capped below the total", async () => {
    renderTab({ ...SHARING, totalLinks: 150 });
    await screen.findByText("Roadmap");
    expect(
      screen.getByText("Showing the 2 most recent of 150 links."),
    ).toBeTruthy();
  });

  it("adds no cap note when every link is listed", async () => {
    renderTab({ ...SHARING, totalLinks: 2 });
    await screen.findByText("Roadmap");
    expect(screen.queryByText(/most recent of/)).toBeNull();
  });

  it("says when there are no links", async () => {
    renderTab({
      totalLinks: 0,
      byRole: [],
      neverExpiring: 0,
      expiringSoon: 0,
      links: [],
    });
    expect(await screen.findByText("No share links yet.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("gives each row and the header a labelled checkbox", async () => {
    renderTab();
    await screen.findByText("Roadmap");

    expect(within(row("Roadmap")).getByRole("checkbox")).toBe(pick("Roadmap"));
    expect(within(row("Budget")).getByRole("checkbox")).toBe(pick("Budget"));
    expect(selectAll().getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("button", { name: "Revoke links" })).toBeNull();
  });

  it("shows a selection bar and tracks the header state", async () => {
    renderTab();
    await screen.findByText("Roadmap");

    fireEvent.click(pick("Roadmap"));
    expect(pick("Roadmap").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("1 selected")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Revoke links" })).toBeTruthy();
    expect(selectAll().getAttribute("aria-checked")).toBe("mixed");

    fireEvent.click(pick("Budget"));
    expect(screen.getByText("2 selected")).toBeTruthy();
    expect(selectAll().getAttribute("aria-checked")).toBe("true");

    // The header toggles every link off, then on again.
    fireEvent.click(selectAll());
    expect(pick("Roadmap").getAttribute("aria-checked")).toBe("false");
    expect(pick("Budget").getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("button", { name: "Revoke links" })).toBeNull();

    fireEvent.click(selectAll());
    expect(pick("Roadmap").getAttribute("aria-checked")).toBe("true");
    expect(pick("Budget").getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(pick("Roadmap").getAttribute("aria-checked")).toBe("false");
    expect(pick("Budget").getAttribute("aria-checked")).toBe("false");
    expect(selectAll().getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("button", { name: "Revoke links" })).toBeNull();
  });

  it("revokes nothing when the confirm is cancelled", async () => {
    renderTab();
    await screen.findByText("Roadmap");

    fireEvent.click(pick("Roadmap"));
    fireEvent.click(pick("Budget"));
    fireEvent.click(screen.getByRole("button", { name: "Revoke links" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Revoke 2 share links?",
    });
    expect(
      within(dialog).getByText(
        "Anyone using these links loses access right away. This can't be undone.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(revokeWorkspaceShareLinks).not.toHaveBeenCalled();
    expect(pick("Roadmap").getAttribute("aria-checked")).toBe("true");
  });

  it("revokes every picked link in one request and refetches", async () => {
    vi.mocked(revokeWorkspaceShareLinks).mockResolvedValue({ revoked: 2 });
    renderTab();
    await screen.findByText("Roadmap");
    expect(getWorkspaceSharing).toHaveBeenCalledTimes(1);

    await revokeBoth();

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Revoked 2 share links."),
    );
    expect(revokeWorkspaceShareLinks).toHaveBeenCalledTimes(1);
    expect(revokeWorkspaceShareLinks).toHaveBeenCalledWith("ws-1", ["l1", "l2"]);
    expect(toast.error).not.toHaveBeenCalled();
    await waitFor(() => expect(getWorkspaceSharing).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(pick("Roadmap").getAttribute("aria-checked")).toBe("false");
    expect(pick("Budget").getAttribute("aria-checked")).toBe("false");
  });

  it("reports the server's count when some links were already gone", async () => {
    vi.mocked(revokeWorkspaceShareLinks).mockResolvedValue({ revoked: 1 });
    renderTab();
    await screen.findByText("Roadmap");

    await revokeBoth();

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Revoked 1 share link."),
    );
  });

  it("keeps every pick when the revoke fails", async () => {
    vi.mocked(revokeWorkspaceShareLinks).mockRejectedValue(new Error("boom"));
    renderTab();
    await screen.findByText("Roadmap");

    await revokeBoth();

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Couldn't revoke the links. Try again.",
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(getWorkspaceSharing).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(pick("Roadmap").getAttribute("aria-checked")).toBe("true");
    expect(pick("Budget").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("2 selected")).toBeTruthy();
  });

  it("drops picks for links that leave the list after a refetch", async () => {
    const client = renderTab();
    await screen.findByText("Roadmap");
    fireEvent.click(pick("Roadmap"));
    expect(screen.getByText("1 selected")).toBeTruthy();

    // Someone else revoked l1; the next fetch no longer lists it.
    vi.mocked(getWorkspaceSharing).mockResolvedValue({
      ...SHARING,
      totalLinks: 1,
      links: SHARING.links.filter((link) => link.id !== "l1"),
    });
    await client.invalidateQueries();

    await waitFor(() => expect(screen.queryByText("Roadmap")).toBeNull());
    expect(screen.queryByText(/selected$/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Revoke links" })).toBeNull();
    expect(selectAll().getAttribute("aria-checked")).toBe("false");
  });

  it("does not re-pick a link that leaves the list and comes back", async () => {
    const client = renderTab();
    await screen.findByText("Roadmap");
    fireEvent.click(pick("Roadmap"));

    // l1 drops out of the capped window...
    vi.mocked(getWorkspaceSharing).mockResolvedValue({
      ...SHARING,
      links: SHARING.links.filter((link) => link.id !== "l1"),
    });
    await client.invalidateQueries();
    await waitFor(() => expect(screen.queryByText("Roadmap")).toBeNull());

    // ...and later re-enters it: it must come back unchecked.
    vi.mocked(getWorkspaceSharing).mockResolvedValue(SHARING);
    await client.invalidateQueries();
    await screen.findByText("Roadmap");
    expect(pick("Roadmap").getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByText(/selected$/)).toBeNull();
    expect(selectAll().getAttribute("aria-checked")).toBe("false");
  });

  it("revokes a single link and forgets it once it is gone", async () => {
    vi.mocked(revokeWorkspaceShareLinks).mockResolvedValue({ revoked: 1 });
    renderTab();
    await screen.findByText("Roadmap");

    // The refetch after revoking l1 no longer lists it.
    vi.mocked(getWorkspaceSharing).mockResolvedValue({
      ...SHARING,
      totalLinks: 1,
      links: SHARING.links.filter((link) => link.id !== "l1"),
    });
    fireEvent.click(pick("Roadmap"));
    fireEvent.click(screen.getByRole("button", { name: "Revoke links" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Revoke 1 share link?",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));

    await waitFor(() => expect(screen.queryByText("Roadmap")).toBeNull());
    expect(revokeWorkspaceShareLinks).toHaveBeenCalledWith("ws-1", ["l1"]);
    expect(toast.success).toHaveBeenCalledWith("Revoked 1 share link.");
    expect(screen.queryByRole("button", { name: "Revoke links" })).toBeNull();
    expect(screen.queryByText(/selected$/)).toBeNull();
    expect(selectAll().getAttribute("aria-checked")).toBe("false");
  });

  describe("in Korean", () => {
    afterEach(() => setLocale(DEFAULT_LOCALE));

    it("labels the tiles, roles and cap note in Korean", async () => {
      setLocale("ko");
      renderTab({ ...SHARING, totalLinks: 150 });
      await screen.findByText("Roadmap");
      expect(stat("공유 링크")).toBe("150");
      expect(stat("뷰어 링크")).toBe("2");
      expect(within(row("Roadmap")).getByText("뷰어")).toBeTruthy();
      expect(within(row("Roadmap")).getByText("없음")).toBeTruthy();
      expect(
        screen.getByText("링크 150개 중 최근 2개를 표시합니다."),
      ).toBeTruthy();
    });
  });
});
