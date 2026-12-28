import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import {
  exportServerAuditLog,
  fetchAdminAccounts,
  setAccountSuspended,
} from "@/api/admin";
import { clickDownload } from "@/api/download-file";
import { HttpError } from "@/api/http-error";
import AccountsPage from "./accounts-page";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/api/download-file", () => ({ clickDownload: vi.fn() }));
vi.mock("@/api/admin", () => ({
  exportServerAuditLog: vi.fn(),
  fetchAdminAccounts: vi.fn(),
  setAccountSuspended: vi.fn(),
}));
vi.mock("@/api/auth", () => ({
  fetchMe: () => Promise.resolve({ id: 1 }),
  isAuthExpiredError: () => false,
}));

const account = (id: number, username: string, disabledAt: string | null) => ({
  id,
  username,
  email: `${username}@example.com`,
  authProvider: "oidc",
  disabledAt,
});

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AccountsPage />
    </QueryClientProvider>,
  );
}

describe("AccountsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchAdminAccounts).mockResolvedValue([]);
  });

  it("starts with the suspended accounts and restores one", async () => {
    const ada = account(2, "ada", "2026-12-01T00:00:00Z");
    vi.mocked(fetchAdminAccounts).mockResolvedValue([ada]);
    vi.mocked(setAccountSuspended).mockResolvedValue({
      ...ada,
      disabledAt: null,
    });
    renderPage();
    await userEvent.click(
      await screen.findByRole("button", { name: "Restore" }),
    );
    expect(fetchAdminAccounts).toHaveBeenCalledWith("");
    expect(setAccountSuspended).toHaveBeenCalledWith(2, false);
  });

  it("downloads the server log", async () => {
    vi.mocked(exportServerAuditLog).mockResolvedValue({
      blob: new Blob(["x"]),
      truncated: true,
    });
    URL.createObjectURL = vi.fn(() => "blob:log");
    renderPage();
    await userEvent.click(
      screen.getByRole("button", { name: "Download server log" }),
    );
    await waitFor(() =>
      expect(clickDownload).toHaveBeenCalledWith(
        "blob:log",
        "server-audit-log.csv",
      ),
    );
    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringContaining("50,000"),
    );
  });

  it("suspends only after a confirmation, and never the admin's own account", async () => {
    renderPage();
    await screen.findByText(/No account is suspended/);
    vi.mocked(fetchAdminAccounts).mockResolvedValue([
      account(1, "me", null),
      account(2, "ada", null),
    ]);
    await userEvent.type(screen.getByRole("searchbox"), "example{Enter}");

    const suspend = await screen.findAllByRole("button", { name: "Suspend" });
    expect(suspend).toHaveLength(1);
    await userEvent.click(suspend[0]);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(suspend[0]));
    await userEvent.click(suspend[0]);
    expect(setAccountSuspended).not.toHaveBeenCalled();

    vi.mocked(setAccountSuspended).mockResolvedValue(
      account(2, "ada", "2026-12-01T00:00:00Z"),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("ada@example.com");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Suspend" }),
    );
    await waitFor(() =>
      expect(setAccountSuspended).toHaveBeenCalledWith(2, true),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(document.activeElement).not.toBe(document.body);
  });

  it("tells anybody else they are not an admin", async () => {
    vi.mocked(fetchAdminAccounts).mockRejectedValue(
      new HttpError("Forbidden", 403),
    );
    renderPage();
    expect(await screen.findByText("Not an admin")).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });
});
