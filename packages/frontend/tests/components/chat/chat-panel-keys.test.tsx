import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import {
  ChatPanelContext,
  type ChatPanelState,
} from "@/components/chat/chat-panel-context";
import { ChatPanel } from "@/components/chat/chat-panel";

vi.mock("@/api/auth", () => ({ fetchMe: async () => ({ id: 1 }) }));
vi.mock("@/api/workspaces", () => ({ fetchWorkspaces: async () => [] }));
// The channel list is still loading: the panel's chrome renders, nothing else.
vi.mock("@/components/chat/use-chat", () => ({
  useChannels: () => ({ data: undefined, isError: false }),
}));
vi.mock("@/components/chat/chat-panel-channel", () => ({
  panelChannels: () => [],
  pickPanelChannel: () => null,
  useDocumentSharedChannelId: () => undefined,
}));

/** Esc and Mod+/ from inside the editor's chat panel. */
function renderPanel() {
  const close = vi.fn();
  const state = {
    api: { open: vi.fn(), close, isOpen: true },
    available: true,
    channelId: null,
    selectChannel: vi.fn(),
    pendingDraft: null,
    takePendingDraft: vi.fn(),
    draftSeed: 0,
  } as ChatPanelState;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ChatPanelContext.Provider value={state}>
          <ChatPanel workspaceId="w1" documentId="d1" />
        </ChatPanelContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { close, closeButton: screen.getByRole("button", { name: /close/i }) };
}

describe("ChatPanel keys", () => {
  it("closes on Escape from inside the panel", () => {
    const { close, closeButton } = renderPanel();
    fireEvent.keyDown(closeButton, { key: "Escape" });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("leaves an Escape something inside already handled", () => {
    const { close, closeButton } = renderPanel();
    closeButton.addEventListener("keydown", (e) => e.preventDefault());
    fireEvent.keyDown(closeButton, { key: "Escape" });
    expect(close).not.toHaveBeenCalled();
  });

  it("ignores an Escape that ends an IME composition", () => {
    const { close, closeButton } = renderPanel();
    fireEvent.keyDown(closeButton, { key: "Escape", isComposing: true });
    expect(close).not.toHaveBeenCalled();
  });

  it("opens the chat shortcut sheet on Mod+/", () => {
    const { closeButton } = renderPanel();
    fireEvent.keyDown(closeButton, { key: "/", code: "Slash", ctrlKey: true });
    expect(
      screen.getByRole("dialog", { name: /chat keyboard shortcuts/i }),
    ).toBeInTheDocument();
  });
});
