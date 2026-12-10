import { fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelSummary } from "@/api/chat";
import { MarkAllReadDialog } from "@/app/chat/mark-all-read-dialog";
import { unreadChannels } from "@/components/chat/chat-cache";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const readChannels = vi.hoisted(() =>
  vi.fn<(c: ChannelSummary[]) => Promise<void>>(),
);
vi.mock("@/components/chat/use-read-controls", () => ({
  useMarkChannelsRead: () => readChannels,
}));

const channel = (id: string, over: Partial<ChannelSummary> = {}) =>
  ({
    id,
    kind: "public",
    name: id,
    topic: null,
    archived: false,
    isDefault: false,
    isMember: true,
    canManage: false,
    members: [],
    lastSeq: 9,
    lastReadSeq: 9,
    unreadCount: 0,
    mentionCount: 0,
    lastMessageAt: null,
    ...over,
  }) satisfies ChannelSummary;

beforeEach(() => readChannels.mockReset().mockResolvedValue(undefined));

describe("unreadChannels", () => {
  it("takes what the reader is in and has not read", () => {
    const list = [
      channel("busy", { unreadCount: 2 }),
      channel("called", { mentionCount: 1 }),
      channel("quiet"),
      channel("preview", { isMember: false, unreadCount: 4 }),
    ];
    expect(unreadChannels(list).map((c) => c.id)).toEqual(["busy", "called"]);
  });
});

describe("MarkAllReadDialog", () => {
  it("asks first, then reads every channel it was given", () => {
    const onClose = vi.fn();
    const targets = [channel("a", { unreadCount: 1 }), channel("b", { unreadCount: 3 })];
    render(
      createElement(MarkAllReadDialog, {
        workspaceId: "w1",
        channels: targets,
        onClose,
      }),
    );
    expect(
      screen.getByRole("dialog", { name: "Mark everything as read?" }),
    ).toHaveTextContent("2 conversations have unread messages.");
    expect(readChannels).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Mark as read" }));
    expect(readChannels).toHaveBeenCalledWith(targets);
    expect(onClose).toHaveBeenCalled();
  });

  it("reads nothing on Cancel", () => {
    const onClose = vi.fn();
    render(
      createElement(MarkAllReadDialog, {
        workspaceId: "w1",
        channels: [channel("a", { unreadCount: 1 })],
        onClose,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
    expect(readChannels).not.toHaveBeenCalled();
  });
});
