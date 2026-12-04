import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import type { ChatMessageDto } from "@/api/chat";

vi.mock("@/api/chat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/chat")>()),
  postMessage: vi.fn(),
}));

import { postMessage } from "@/api/chat";
import { chatKeys } from "../chat-cache";
import { useSendMessage } from "../use-chat";

function message(over: Partial<ChatMessageDto>): ChatMessageDto {
  return {
    id: "m-1",
    channelId: "c-1",
    seq: 5,
    body: "see /d/doc-1",
    threadRootId: null,
    alsoInChannel: false,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...over,
  } as ChatMessageDto;
}

/**
 * The documents list's chip (`chatKeys.discussed`) is a minute stale by
 * design; the reader's own document card must not wait out that minute.
 */
describe("useSendMessage and the discussed documents", () => {
  async function send(posted: ChatMessageDto) {
    vi.mocked(postMessage).mockResolvedValue(posted);
    const client = new QueryClient();
    client.setQueryData(["me"], { id: 1 });
    client.setQueryData(chatKeys.discussed("w1"), []);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useSendMessage("w1", "c-1"), { wrapper });
    await act(async () => {
      await result.current.send({ body: posted.body });
    });
    return client.getQueryState(chatKeys.discussed("w1"))?.isInvalidated;
  }

  it("refreshes after a message with a document card", async () => {
    const card = {
      documentId: "doc-1",
      type: "doc",
      title: "Plan",
      anchor: null,
    } as unknown as NonNullable<ChatMessageDto["refs"]>[number];
    expect(await send(message({ refs: [card] }))).toBe(true);
  });

  it("leaves it alone after a plain message", async () => {
    expect(await send(message({ body: "hi", refs: [] }))).toBe(false);
  });
});
