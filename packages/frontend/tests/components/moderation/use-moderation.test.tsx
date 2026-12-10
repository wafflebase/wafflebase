import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ChatMessageDto } from "@/api/chat";
import {
  setChatAuthorBlocked,
  useReportMessage,
} from "@/components/moderation/use-moderation";

vi.mock("@/api/moderation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/moderation")>()),
  reportChatMessage: vi.fn(() => Promise.resolve({ id: "r1", status: "open" })),
}));

const root: ChatMessageDto = {
  id: "root-1",
  channelId: "c1",
  seq: 1,
  author: { id: 7, username: "mallory", photo: null },
  body: "a thread root",
  threadRootId: null,
  alsoInChannel: false,
  replyCount: 2,
  lastReplyAt: null,
  editedAt: null,
  deleted: false,
  createdAt: "2026-11-20T10:00:00.000Z",
};

describe("moderation cache patches", () => {
  it("marks a deep-linked thread root, cached on its own, as reported", async () => {
    const client = new QueryClient();
    // `thread-view.tsx` holds a root it fetched by id under this key.
    client.setQueryData(["chat", "message", "root-1"], root);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useReportMessage("w1"), { wrapper });
    await act(() => result.current(root, { reason: "spam" }));
    expect(
      client.getQueryData<ChatMessageDto>(["chat", "message", "root-1"])
        ?.reportedByMe,
    ).toBe(true);
  });

  it("flips authorBlocked on a root cached on its own", () => {
    const client = new QueryClient();
    client.setQueryData(["chat", "message", "root-1"], root);
    setChatAuthorBlocked(client, 7, true);
    expect(
      client.getQueryData<ChatMessageDto>(["chat", "message", "root-1"])
        ?.authorBlocked,
    ).toBe(true);
  });
});
