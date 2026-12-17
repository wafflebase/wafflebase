import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import {
  deleteCustomEmoji,
  fetchCustomEmoji,
  type CustomEmojiDto,
} from "@/api/chat-emoji";
import { chatKeys } from "@/components/chat/chat-cache";
import { EmojiSection } from "../emoji-section";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

vi.mock("@/api/chat-emoji", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/chat-emoji")>()),
  fetchCustomEmoji: vi.fn(),
  deleteCustomEmoji: vi.fn(),
}));

const ME = 1;
const emoji = (
  id: string,
  name: string,
  by: { id: number; username: string } | null,
): CustomEmojiDto => ({
  id,
  name,
  url: `/api/v1/workspaces/w1/images/${id}.png`,
  createdBy: by,
  createdAt: "2026-12-01T00:00:00.000Z",
});
const MINE = emoji("11111111-1111-4111-8111-111111111111", "shipit", {
  id: ME,
  username: "me",
});
const THEIRS = emoji("22222222-2222-4222-8222-222222222222", "parrot", {
  id: 2,
  username: "minji",
});

function renderSection(isOwner: boolean) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <EmojiSection workspaceId="w1" meId={ME} isOwner={isOwner} />
    </QueryClientProvider>,
  );
  return client;
}

const row = (name: string) =>
  screen.getByRole("img", { name: `:${name}:` }).closest("tr") as HTMLElement;

beforeEach(() => {
  vi.mocked(fetchCustomEmoji).mockReset().mockResolvedValue([THEIRS, MINE]);
  vi.mocked(deleteCustomEmoji).mockReset().mockResolvedValue(undefined);
});

describe("EmojiSection", () => {
  it("lists each emoji with its image, name and who added it", async () => {
    renderSection(false);
    await screen.findByRole("img", { name: ":shipit:" });
    expect(within(row("shipit")).getByText("You")).toBeTruthy();
    expect(within(row("parrot")).getByText("minji")).toBeTruthy();
    expect(vi.mocked(fetchCustomEmoji)).toHaveBeenCalledWith("w1");
  });

  it("lets a member delete only what they added", async () => {
    renderSection(false);
    await screen.findByRole("img", { name: ":shipit:" });
    expect(
      within(row("shipit")).getByRole("button", { name: "Delete :shipit:" }),
    ).toBeTruthy();
    expect(within(row("parrot")).queryByRole("button")).toBeNull();
  });

  it("lets an owner delete anyone's", async () => {
    renderSection(true);
    await screen.findByRole("img", { name: ":parrot:" });
    expect(
      within(row("parrot")).getByRole("button", { name: "Delete :parrot:" }),
    ).toBeTruthy();
  });

  it("deletes after confirming, and drops it from the list", async () => {
    const client = renderSection(true);
    await screen.findByRole("img", { name: ":parrot:" });
    await userEvent.click(
      within(row("parrot")).getByRole("button", { name: "Delete :parrot:" }),
    );
    // The trash can only opens the confirmation.
    expect(vi.mocked(deleteCustomEmoji)).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog", { name: "Delete :parrot:" });
    vi.mocked(fetchCustomEmoji).mockResolvedValue([MINE]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(vi.mocked(deleteCustomEmoji)).toHaveBeenCalledWith("w1", THEIRS.id),
    );
    await waitFor(() =>
      expect(
        client
          .getQueryData<CustomEmojiDto[]>(chatKeys.customEmoji("w1"))
          ?.map((e) => e.name),
      ).toEqual(["shipit"]),
    );
  });

  it("opens the Add emoji dialog", async () => {
    vi.mocked(fetchCustomEmoji).mockResolvedValue([]);
    renderSection(false);
    await userEvent.click(
      await screen.findByRole("button", { name: "Add emoji" }),
    );
    // The dialog is a lazy chunk; its first import can outlast the default
    // 1 s wait on a loaded machine.
    expect(
      await screen.findByRole(
        "heading",
        { name: "Add emoji" },
        { timeout: 5000 },
      ),
    ).toBeTruthy();
  });

  it("shows an empty state before the workspace has any", async () => {
    vi.mocked(fetchCustomEmoji).mockResolvedValue([]);
    renderSection(false);
    expect(await screen.findByText(/No custom emoji yet/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add emoji" })).toBeTruthy();
  });
});
