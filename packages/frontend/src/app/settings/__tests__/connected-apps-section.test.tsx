import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ConnectedAppsSection } from "@/app/settings/connected-apps-section";
import {
  fetchOAuthGrants,
  revokeOAuthGrant,
  type OAuthGrant,
} from "@/api/oauth";
import { HttpError } from "@/api/http-error";
import { toast } from "sonner";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

vi.mock("@/api/oauth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/oauth")>()),
  fetchOAuthGrants: vi.fn(),
  revokeOAuthGrant: vi.fn(),
}));

const GRANT: OAuthGrant = {
  id: "grant-1",
  clientId: "client-1",
  clientName: "Muse",
  clientUri: "https://muse.example/about",
  workspaceId: "ws-1",
  workspaceName: "Acme",
  scopes: ["read", "write"],
  createdAt: "2026-12-01T00:00:00.000Z",
  lastUsedAt: null,
};

function renderSection() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ConnectedAppsSection />
    </QueryClientProvider>,
  );
}

describe("ConnectedAppsSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("explains where apps come from when none are connected", async () => {
    vi.mocked(fetchOAuthGrants).mockResolvedValue([]);
    renderSection();
    expect(await screen.findByText(/No apps connected yet/)).toBeTruthy();
    expect(screen.getByText(/Muse, Claude or ChatGPT/)).toBeTruthy();
  });

  it("lists each grant with its workspace, access and dates", async () => {
    vi.mocked(fetchOAuthGrants).mockResolvedValue([
      GRANT,
      {
        ...GRANT,
        id: "grant-2",
        clientName: "Claude",
        clientUri: null,
        workspaceName: "Side project",
        scopes: ["read"],
        lastUsedAt: "2026-12-10T00:00:00.000Z",
      },
    ]);
    renderSection();
    const list = await screen.findByRole("list", { name: "Connected apps" });
    const [muse, claude] = within(list).getAllByRole("listitem");
    expect(muse.textContent).toContain("muse.example");
    expect(muse.textContent).toContain("Acme · Read & write");
    expect(muse.textContent).toContain("Never used");
    expect(claude.textContent).toContain("Side project · Read only");
    expect(claude.textContent).toContain("Last used");
  });

  it("disconnects only after confirming in the dialog", async () => {
    vi.mocked(fetchOAuthGrants)
      .mockResolvedValueOnce([GRANT])
      .mockResolvedValue([]);
    vi.mocked(revokeOAuthGrant).mockResolvedValue();
    renderSection();

    await userEvent.click(
      await screen.findByRole("button", { name: "Disconnect Muse from Acme" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(revokeOAuthGrant).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/loses access to Acme/)).toBeTruthy();

    await userEvent.click(
      within(dialog).getByRole("button", { name: "Disconnect" }),
    );
    await waitFor(() => expect(revokeOAuthGrant).toHaveBeenCalledWith("grant-1"));
    expect(await screen.findByText(/No apps connected yet/)).toBeTruthy();
  });

  it("keeps the grant when the dialog is cancelled", async () => {
    vi.mocked(fetchOAuthGrants).mockResolvedValue([GRANT]);
    renderSection();
    await userEvent.click(
      await screen.findByRole("button", { name: "Disconnect Muse from Acme" }),
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(revokeOAuthGrant).not.toHaveBeenCalled();
  });

  it("treats an already-revoked grant (404) as disconnected", async () => {
    vi.mocked(fetchOAuthGrants)
      .mockResolvedValueOnce([GRANT])
      .mockResolvedValue([]);
    vi.mocked(revokeOAuthGrant).mockRejectedValue(new HttpError("gone", 404));
    renderSection();
    await userEvent.click(
      await screen.findByRole("button", { name: "Disconnect Muse from Acme" }),
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Disconnect" }),
    );
    expect(await screen.findByText(/No apps connected yet/)).toBeTruthy();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("Disconnected Muse");
  });
});
