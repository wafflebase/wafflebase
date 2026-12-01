import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";

import { DeleteAccountSection } from "@/app/settings/delete-account-section";
import { fetchMe } from "@/api/auth";
import { HttpError } from "@/api/http-error";
import {
  deleteAccount,
  fetchAccountDeletionPreview,
  type AccountDeletionPreview,
} from "@/api/account";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

vi.mock("@/api/auth", () => ({
  fetchMe: vi.fn(),
}));

vi.mock("@/api/account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/account")>()),
  fetchAccountDeletionPreview: vi.fn(),
  deleteAccount: vi.fn(),
}));

const ME = {
  id: 1,
  authProvider: "github",
  username: "ada",
  email: "ada@example.com",
  photo: "",
};

const PLAN: AccountDeletionPreview = {
  deleteWorkspaces: [{ id: "ws-solo", name: "Ada's Workspace", slug: "ada" }],
  leaveWorkspaces: [{ id: "ws-team", name: "Team", slug: "team" }],
  blockingWorkspaces: [],
};

function renderSection() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <DeleteAccountSection />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openDialog() {
  renderSection();
  await userEvent.click(screen.getByRole("button", { name: "Delete account" }));
  return screen.findByRole("dialog");
}

describe("DeleteAccountSection", () => {
  const replace = vi.fn();
  const originalLocation = window.location;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchMe).mockResolvedValue(ME);
    vi.mocked(fetchAccountDeletionPreview).mockResolvedValue(PLAN);
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, replace },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("says what goes with the account before asking to confirm", async () => {
    const dialog = await openDialog();
    expect(await within(dialog).findByText("Ada's Workspace")).toBeTruthy();
    expect(within(dialog).getByText("Team")).toBeTruthy();
    expect(within(dialog).getByText(/only you are in/)).toBeTruthy();
  });

  it("enables Delete only once the email is typed, then signs out to login", async () => {
    vi.mocked(deleteAccount).mockResolvedValue();
    const dialog = await openDialog();
    const input = await within(dialog).findByLabelText(/to confirm/);
    const submit = within(dialog).getByRole("button", {
      name: "Delete account",
    });

    await userEvent.type(input, "ada@");
    expect((submit as HTMLButtonElement).disabled).toBe(true);

    await userEvent.clear(input);
    await userEvent.type(input, "ADA@example.com");
    expect((submit as HTMLButtonElement).disabled).toBe(false);

    await userEvent.click(submit);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
    expect(deleteAccount).toHaveBeenCalledWith("ADA@example.com");
  });

  it("blocks with the workspaces to hand over and offers no delete", async () => {
    vi.mocked(fetchAccountDeletionPreview).mockResolvedValue({
      deleteWorkspaces: [],
      leaveWorkspaces: [],
      blockingWorkspaces: [{ id: "ws-team", name: "Team", slug: "team" }],
    });
    const dialog = await openDialog();

    const link = await within(dialog).findByRole("link", { name: "Team" });
    expect(link.getAttribute("href")).toBe("/w/team/settings#members");
    expect(within(dialog).queryByLabelText(/to confirm/)).toBeNull();
    expect(
      within(dialog).queryByRole("button", { name: "Delete account" }),
    ).toBeNull();
  });

  it("shows the server's refusal and stays signed in", async () => {
    vi.mocked(deleteAccount).mockRejectedValue(
      new HttpError("You are the only owner of Team.", 409),
    );
    const dialog = await openDialog();
    await userEvent.type(
      await within(dialog).findByLabelText(/to confirm/),
      ME.email,
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Delete account" }),
    );

    await waitFor(() =>
      expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
        "You are the only owner of Team.",
      ),
    );
    expect(replace).not.toHaveBeenCalled();
  });
});
