import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BlockedUsersSection } from "@/app/settings/blocked-users-section";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const { fetchBlocks, unblockUser } = vi.hoisted(() => ({
  fetchBlocks: vi.fn(),
  unblockUser: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/api/moderation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/moderation")>()),
  fetchBlocks,
  unblockUser,
}));

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <BlockedUsersSection />
    </QueryClientProvider>,
  );
}

describe("BlockedUsersSection", () => {
  beforeEach(() => {
    fetchBlocks.mockReset();
    unblockUser.mockClear();
  });

  it("says nobody is blocked when nobody is", async () => {
    fetchBlocks.mockResolvedValue([]);
    renderSection();
    expect(await screen.findByText("You haven't blocked anyone.")).toBeInTheDocument();
  });

  it("lists blocked people and unblocks one", async () => {
    fetchBlocks
      .mockResolvedValueOnce([
        {
          user: { id: 7, username: "mallory", photo: null },
          createdAt: "2026-12-01T00:00:00.000Z",
        },
      ])
      .mockResolvedValue([]);
    renderSection();
    expect(await screen.findByText("mallory")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Unblock" }));
    await waitFor(() => expect(unblockUser).toHaveBeenCalledWith(7));
    // The list is read again, and mallory is gone.
    expect(await screen.findByText("You haven't blocked anyone.")).toBeInTheDocument();
  });
});
