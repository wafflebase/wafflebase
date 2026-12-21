import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import type { ChannelSummary } from "@/api/chat";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("@/api/auth", () => ({ fetchMe: vi.fn(async () => ({ id: 1 })) }));
vi.mock("@/api/chat", () => ({
  fetchChannels: vi.fn(async () => []),
  fetchDocumentSharedIn: vi.fn(async () => []),
}));

import { chatKeys } from "../chat-cache";
import { ChatPanelProvider } from "../chat-panel-provider";
import { ChatPanelToggle } from "../chat-panel-slot";

function channel(over: Partial<ChannelSummary> & { id: string }): ChannelSummary {
  return {
    kind: "public",
    name: over.id,
    topic: null,
    archived: false,
    isDefault: false,
    isMember: true,
    canManage: false,
    members: [],
    lastSeq: 10,
    lastReadSeq: 8,
    unreadCount: 0,
    mentionCount: 0,
    lastMessageAt: null,
    ...over,
  } as ChannelSummary;
}

/**
 * An editor's header with the caches an editor visit already holds: the
 * channel list and where this document was shared.
 */
function renderToggle({
  channels,
  sharedIn = "planning",
  open = false,
  chatEnabled = true,
}: {
  channels: ChannelSummary[];
  sharedIn?: string | null;
  open?: boolean;
  chatEnabled?: boolean;
}) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  });
  client.setQueryData(["me"], { id: 1 });
  client.setQueryData(["workspaces"], [{ id: "w1", slug: "acme", chatEnabled }]);
  client.setQueryData(chatKeys.channels("w1"), channels);
  client.setQueryData(
    [...chatKeys.all, "shared-in", "w1", "doc-1"],
    sharedIn ? [{ channelId: sharedIn, sharedAt: "2026-12-01T00:00:00Z" }] : [],
  );
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <ChatPanelProvider workspaceId="w1" open={open} onOpenChange={() => {}}>
            <ChatPanelToggle workspaceId="w1" documentId="doc-1" />
          </ChatPanelProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("ChatPanelToggle", () => {
  const planning = channel({ id: "planning", name: "q4-planning", unreadCount: 2 });

  it("dots the toggle when the document's channel has unread messages", () => {
    const { container } = renderToggle({ channels: [planning] });
    expect(
      screen.getByRole("button", {
        name: "Show chat (New messages in #q4-planning)",
      }),
    ).toBeTruthy();
    expect(container.querySelector("[data-unread-dot]")).not.toBeNull();
  });

  it("shows no dot once the channel is read, or while the panel is open", () => {
    const read = renderToggle({ channels: [{ ...planning, unreadCount: 0 }] });
    expect(read.container.querySelector("[data-unread-dot]")).toBeNull();
    read.unmount();

    const open = renderToggle({ channels: [planning], open: true });
    expect(open.container.querySelector("[data-unread-dot]")).toBeNull();
    expect(screen.getByRole("button", { name: "Hide chat" })).toBeTruthy();
  });

  it("renders nothing where the workspace has chat off", () => {
    renderToggle({ channels: [planning], chatEnabled: false });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows no dot for a document not shared anywhere", () => {
    const { container } = renderToggle({ channels: [planning], sharedIn: null });
    expect(container.querySelector("[data-unread-dot]")).toBeNull();
  });

  // A mention elsewhere is the badge's; the badge is the one mark shown.
  it("lets the badge win over the dot", () => {
    const { container } = renderToggle({
      channels: [planning, channel({ id: "other", mentionCount: 1, unreadCount: 1 })],
    });
    expect(screen.getByRole("button", { name: "Show chat (1 unread)" })).toBeTruthy();
    expect(container.querySelector("[data-unread-dot]")).toBeNull();
  });
});
