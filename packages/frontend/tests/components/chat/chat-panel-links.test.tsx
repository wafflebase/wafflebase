import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { ChannelSummary } from "@/api/chat";
import { ChatLinkContext } from "@/components/chat/chat-link-context";
import {
  useChatPanelState,
  type ChatPanelState,
} from "@/components/chat/chat-panel-context";
import { usePanelMessageLinks } from "@/components/chat/chat-panel-links";
import { ChatPanelProvider } from "@/components/chat/chat-panel-provider";
import { MessageBody } from "@/components/chat/message-body";
import { parseChatMessageLink } from "@/components/chat/message-links";

vi.mock("@/api/auth", () => ({ fetchMe: async () => ({ id: 1 }) }));

/**
 * Message links in the editor's chat panel
 * (docs/design/chat-message-links.md § Surfaces).
 */

describe("parseChatMessageLink", () => {
  it("reads what messageLink writes", () => {
    expect(parseChatMessageLink("/w/acme/chat/c1", "?message=m9")).toEqual({
      workspace: "acme",
      channelId: "c1",
      messageId: "m9",
    });
  });

  it("ignores a channel link without a message, and other pages", () => {
    expect(parseChatMessageLink("/w/acme/chat/c1", "")).toBeNull();
    expect(parseChatMessageLink("/w/acme/chat", "?message=m9")).toBeNull();
    expect(parseChatMessageLink("/w/acme/d/doc1", "?message=m9")).toBeNull();
  });
});

describe("an in-message chat link inside the panel", () => {
  const url = `${window.location.origin}/w/w1/chat/c2?message=m9`;
  function Where() {
    const loc = useLocation();
    return <span data-testid="where">{loc.pathname + loc.search}</span>;
  }
  function renderBody(open: (l: unknown) => boolean) {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/d/doc1"]}>
          <Routes>
            <Route
              path="*"
              element={
                <ChatLinkContext.Provider value={open}>
                  <MessageBody body={`see ${url}`} />
                  <Where />
                </ChatLinkContext.Provider>
              }
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it("opens in the panel, and the tab keeps its document", () => {
    const open = vi.fn(() => true);
    renderBody(open);
    fireEvent.click(screen.getByRole("link"));
    expect(open).toHaveBeenCalledWith({
      workspace: "w1",
      channelId: "c2",
      messageId: "m9",
    });
    expect(screen.getByTestId("where")).toHaveTextContent("/d/doc1");
  });

  it("navigates as before when the panel declines it", () => {
    renderBody(() => false);
    fireEvent.click(screen.getByRole("link"));
    expect(screen.getByTestId("where")).toHaveTextContent(
      "/w/w1/chat/c2?message=m9",
    );
  });

  it("leaves a modified click to the browser", () => {
    const open = vi.fn(() => true);
    renderBody(open);
    fireEvent.click(screen.getByRole("link"), { metaKey: true });
    expect(open).not.toHaveBeenCalled();
  });
});

describe("open({ messageId })", () => {
  it("names a landing the panel's conversation can key on", () => {
    let state: ChatPanelState | null = null;
    function Probe() {
      state = useChatPanelState();
      return null;
    }
    const client = new QueryClient();
    client.setQueryData(["workspaces"], [{ id: "w1", chatEnabled: true }]);
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ChatPanelProvider workspaceId="w1" open={false} onOpenChange={() => {}}>
            <Probe />
          </ChatPanelProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    act(() => state!.api.open({ channelId: "c2", messageId: "m9" }));
    expect(state!.channelId).toBe("c2");
    expect(state!.messageTarget).toMatchObject({
      channelId: "c2",
      messageId: "m9",
    });
    const first = state!.messageTarget!.nonce;
    // The same link again is a new landing.
    act(() => state!.api.open({ channelId: "c2", messageId: "m9" }));
    expect(state!.messageTarget!.nonce).toBeGreaterThan(first);
  });
});

describe("usePanelMessageLinks", () => {
  const channels = [{ id: "c1" }, { id: "c2" }] as ChannelSummary[];
  function harness(messageTarget: ChatPanelState["messageTarget"] = null) {
    const open = vi.fn();
    const setMessageTarget = vi.fn();
    const state = {
      api: { open, close: vi.fn(), isOpen: true },
      messageTarget,
      setMessageTarget,
    } as unknown as ChatPanelState;
    const onThread = vi.fn();
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(
        QueryClientProvider,
        { client },
        createElement(MemoryRouter, null, children),
      );
    const { result } = renderHook(
      () =>
        usePanelMessageLinks({
          workspaceId: "w1",
          slug: "acme",
          channelId: "c1",
          channels,
          state,
          panelRef: { current: null },
          onThread,
        }),
      { wrapper },
    );
    return { result, open, setMessageTarget, onThread };
  }

  it("takes links into this workspace's readable channels, by id or slug", () => {
    const { result, open } = harness();
    expect(
      result.current.openChatLink({ workspace: "acme", channelId: "c2", messageId: "m9" }),
    ).toBe(true);
    expect(open).toHaveBeenCalledWith({ channelId: "c2", messageId: "m9" });
    expect(
      result.current.openChatLink({ workspace: "w1", channelId: "c1", messageId: "m1" }),
    ).toBe(true);
  });

  it("declines another workspace or a channel the reader cannot see here", () => {
    const { result, open } = harness();
    expect(
      result.current.openChatLink({ workspace: "other", channelId: "c2", messageId: "m9" }),
    ).toBe(false);
    expect(
      result.current.openChatLink({ workspace: "w1", channelId: "c9", messageId: "m9" }),
    ).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("hands the conversation the target for this channel", () => {
    const { result } = harness({ channelId: "c1", messageId: "m5", nonce: 3 });
    expect(result.current.conversation).toMatchObject({
      highlightMessageId: "m5",
      targetKey: "3",
      focusTarget: true,
    });
  });

  it("a thread-reply link opens the thread, and Back lands on its root", () => {
    const { result, setMessageTarget, onThread } = harness();
    result.current.conversation.onOpenThreadAt("root", "r9", 120);
    expect(onThread).toHaveBeenCalledWith("root", "r9", 120);
    expect(setMessageTarget).toHaveBeenCalledWith("c1", "root");
  });
});
