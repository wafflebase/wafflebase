import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

import { ChatPanelProvider } from "@/components/chat/chat-panel-provider";
import { ProfileCard } from "@/components/chat/profile-card";

/*
 * "Message" in a person's card opens the DM in the editor's chat panel. The
 * sidebar's Online list opens the card while the panel is closed, so the
 * button must open the panel, not only pick its channel.
 */

vi.mock("@/api/chat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/chat")>();
  return { ...actual, openDm: vi.fn(async () => ({ id: "dm-1" })) };
});
vi.mock("@/api/workspaces", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/workspaces")>();
  return { ...actual, fetchWorkspace: vi.fn(async () => ({ members: [] })) };
});
vi.mock("@/api/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/auth")>();
  return { ...actual, fetchMe: vi.fn(async () => ({ id: 1 })) };
});

describe("ProfileCard", () => {
  it("opens a closed editor chat panel on Message", async () => {
    const onOpenChange = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ChatPanelProvider open={false} onOpenChange={onOpenChange}>
            <ProfileCard
              workspaceId="ws1"
              user={{ id: 2, username: "Ana", photo: null }}
              me={1}
            >
              <button type="button">Ana</button>
            </ProfileCard>
          </ChatPanelProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Ana" }));
    fireEvent.click(await screen.findByRole("button", { name: "Message" }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(true));
  });
});
