import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelSummary, ChatMessageDto } from "@/api/chat";
import ChatPage from "@/app/chat/chat-page";
import { routeTitle } from "@/app/route-titles";
import { TooltipProvider } from "@/components/ui/tooltip";

const fetchMessageSpy =
  vi.fn<
    (workspaceId: string, messageId: string) => Promise<ChatMessageDto | null>
  >();
const fetchChannelsSpy = vi.fn<(w: string) => Promise<ChannelSummary[]>>();
const leaveSpy = vi.fn<(w: string, c: string) => Promise<void>>();
const joinSpy = vi.fn<(w: string, c: string) => Promise<void>>();
const toastSuccess = vi.fn();
const mobile = { value: false };

vi.mock("@/api/chat", () => ({
  CHAT_PAGE_SIZE: 50,
  fetchMessage: (w: string, id: string) => fetchMessageSpy(w, id),
  fetchChannels: (w: string) => fetchChannelsSpy(w),
  leaveChannel: (w: string, c: string) => leaveSpy(w, c),
  joinChannel: (w: string, c: string) => joinSpy(w, c),
  fetchChannelMembers: () =>
    Promise.resolve([
      { id: 1, username: "me", photo: null },
      { id: 2, username: "minji", photo: null },
    ]),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: vi.fn(),
  }),
}));
vi.mock("@/api/auth", () => ({
  fetchMe: () => Promise.resolve({ id: 1, username: "me" }),
}));
vi.mock("@/api/workspaces", () => ({
  fetchWorkspaces: () =>
    Promise.resolve([{ id: "w1", slug: "team", name: "Team" }]),
}));
vi.mock("@/hooks/use-mobile", () => ({
  MOBILE_BREAKPOINT: 768,
  useIsMobile: () => mobile.value,
}));
// The page's own logic is the subject; its columns are stand-ins.
interface ConversationStandInProps {
  placeholder?: string;
  highlightMessageId?: string | null;
  focusTarget?: boolean;
  onOpenThreadAt?: (rootId: string, replyId: string, seq: number | null) => void;
  onLeaveTarget?: () => void;
  datePickerSignal?: number;
  onAddPeople?: () => void;
  onEditTopic?: () => void;
}
const conversationProps: ConversationStandInProps = {};
const threadProps: { targetSeq?: number | null } = {};
vi.mock("@/components/chat/conversation", () => ({
  Conversation: (props: ConversationStandInProps) => (
    Object.assign(conversationProps, props),
    <div data-testid="conversation">
      <div data-message-id="root1">
        <button type="button" data-thread-link>2 replies</button>
      </div>
      <textarea aria-label="Message" />
    </div>
  ),
}));
vi.mock("@/components/chat/thread-view", () => ({
  ThreadView: (props: { targetSeq?: number | null }) => (
    Object.assign(threadProps, { targetSeq: props.targetSeq }),
    <div data-testid="thread">
      <textarea aria-label="Reply" />
    </div>
  ),
}));
vi.mock("@/app/chat/channel-list", () => ({
  ChannelList: () => <div data-testid="channel-list" />,
}));
vi.mock("@/app/chat/new-channel-dialog", () => ({
  NewChannelDialog: () => null,
}));
vi.mock("@/app/chat/new-dm-dialog", () => ({
  NewDmDialog: () => null,
  AddPeopleDialog: () => null,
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
    lastSeq: 0,
    lastReadSeq: 0,
    unreadCount: 0,
    mentionCount: 0,
    lastMessageAt: null,
    ...over,
  }) satisfies ChannelSummary;


function renderAt(url: string) {
  const location: { current: string } = { current: url };
  function Probe(): ReactNode {
    const l = useLocation();
    location.current = `${l.pathname}${l.search}`;
    return null;
  }
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route
              path="/w/:workspaceId/chat/:channelId?"
              element={
                <>
                  <ChatPage />
                  <Probe />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return location;
}

/**
 * Let queries settle and effects run before asserting that nothing moved.
 * React Query batches its notifications on a timer, so microtasks alone do
 * not reach the effect a negative test is about.
 */
const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));

beforeEach(() => {
  mobile.value = false;
  leaveSpy.mockResolvedValue(undefined);
  joinSpy.mockResolvedValue(undefined);
  window.localStorage.clear();
  fetchChannelsSpy.mockResolvedValue([channel("c1"), channel("c2")]);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("ChatPage deep links", () => {
  // The conversation's context read says whether a link is a thread reply;
  // the page no longer looks the message up itself.
  it("opens the thread the conversation's landing names", async () => {
    const location = renderAt("/w/team/chat/c1?message=r1");
    await screen.findByTestId("conversation");
    expect(conversationProps.highlightMessageId).toBe("r1");

    act(() => conversationProps.onOpenThreadAt?.("root1", "r1", 120));
    await waitFor(() =>
      expect(location.current).toBe("/w/team/chat/c1?message=r1&thread=root1"),
    );
    // The channel lands on the root; the thread reads back to the reply.
    expect(conversationProps.highlightMessageId).toBe("root1");
    expect(threadProps.targetSeq).toBe(120);
    expect(fetchMessageSpy).not.toHaveBeenCalled();
  });

  it("a cold load takes no focus from the composer; a followed link does", async () => {
    renderAt("/w/team/chat/c1?message=m1");
    await screen.findByTestId("conversation");
    expect(conversationProps.focusTarget).toBe(false);
  });

  it("with a thread already open, anchors the channel on its root", async () => {
    const location = renderAt("/w/team/chat/c1?thread=root1&message=r1");
    await screen.findByTestId("thread");
    await settle();
    expect(fetchMessageSpy).not.toHaveBeenCalled();
    expect(conversationProps.highlightMessageId).toBe("root1");
    expect(location.current).toBe("/w/team/chat/c1?thread=root1&message=r1");
  });

  it("on a phone, Back from a linked reply's thread lands on its root", async () => {
    mobile.value = true;
    const location = renderAt("/w/team/chat/c1?thread=root1&message=r1");
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Back to conversation" }),
    );
    await waitFor(() =>
      expect(location.current).toBe("/w/team/chat/c1?message=root1"),
    );
  });

  it("Jump to latest takes the link out of the URL", async () => {
    const location = renderAt("/w/team/chat/c1?message=m1");
    await screen.findByTestId("conversation");
    act(() => conversationProps.onLeaveTarget?.());
    await waitFor(() => expect(location.current).toBe("/w/team/chat/c1"));
  });

  it("the channel menu's Jump to date… opens the conversation's picker", async () => {
    renderAt("/w/team/chat/c1");
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Channel actions" }),
    );
    const before = conversationProps.datePickerSignal ?? 0;
    await user.click(await screen.findByRole("menuitem", { name: "Jump to date…" }));
    expect(conversationProps.datePickerSignal).toBe(before + 1);
  });
});

describe("ChatPage last channel", () => {
  it("returns to the last channel on desktop", async () => {
    window.localStorage.setItem("wafflebase:chat-last:w1", "c2");
    const location = renderAt("/w/team/chat");

    await waitFor(() => expect(location.current).toBe("/w/team/chat/c2"));
  });

  it("does not return to a channel the caller has left", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("general", { isDefault: true }),
      // Left: a public channel stays in the list after you leave it.
      channel("c2", { isMember: false }),
    ]);
    window.localStorage.setItem("wafflebase:chat-last:w1", "c2");
    const location = renderAt("/w/team/chat");

    await waitFor(() => expect(location.current).toBe("/w/team/chat/general"));
  });

  it("opens the default channel when there is no last channel", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("c2"),
      channel("general", { isDefault: true }),
    ]);
    const location = renderAt("/w/team/chat");

    await waitFor(() => expect(location.current).toBe("/w/team/chat/general"));
  });

  it("stays on the list on a phone", async () => {
    mobile.value = true;
    window.localStorage.setItem("wafflebase:chat-last:w1", "c2");
    const location = renderAt("/w/team/chat");

    await waitFor(() => expect(fetchChannelsSpy).toHaveBeenCalled());
    await settle();
    expect(location.current).toBe("/w/team/chat");
  });
});

describe("ChatPage channel actions", () => {
  const openMenu = async () => {
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Channel actions" }),
    );
    return screen.findByRole("menu");
  };

  it("offers rename, topic and archive to somebody who may manage it", async () => {
    fetchChannelsSpy.mockResolvedValue([channel("c1", { canManage: true })]);
    renderAt("/w/team/chat/c1");

    const menu = await openMenu();
    expect(menu).toHaveTextContent("Rename channel…");
    expect(menu).toHaveTextContent("Edit topic…");
    expect(menu).toHaveTextContent("Archive channel…");
    expect(menu).toHaveTextContent("Leave channel");
  });

  it("offers only membership actions to somebody who may not", async () => {
    fetchChannelsSpy.mockResolvedValue([channel("c1", { canManage: false })]);
    renderAt("/w/team/chat/c1");

    const menu = await openMenu();
    expect(menu).toHaveTextContent("Add people");
    expect(menu).toHaveTextContent("Leave channel");
    expect(menu).not.toHaveTextContent("Rename");
    expect(menu).not.toHaveTextContent("topic");
    expect(menu).not.toHaveTextContent("Archive");
  });

  it("offers only rename and topic on the default channel", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("c1", { canManage: true, isDefault: true }),
    ]);
    renderAt("/w/team/chat/c1");

    const menu = await openMenu();
    expect(menu).toHaveTextContent("Rename channel…");
    expect(menu).toHaveTextContent("Edit topic…");
    expect(menu).not.toHaveTextContent("Add people");
    expect(menu).not.toHaveTextContent("Archive");
    expect(menu).not.toHaveTextContent("Leave");
  });

  it("offers only Jump to date on the default channel to somebody who may not manage it", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("c1", { canManage: false, isDefault: true }),
    ]);
    renderAt("/w/team/chat/c1");

    const menu = await openMenu();
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Jump to date…",
    ]);
    expect(menu).not.toHaveTextContent("Leave");
  });

  it("offers unarchiving, not posting-time actions, on an archived channel", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("c1", { canManage: true, archived: true }),
    ]);
    renderAt("/w/team/chat/c1");

    const menu = await openMenu();
    expect(menu).toHaveTextContent("Unarchive channel");
    expect(menu).not.toHaveTextContent("Rename");
    expect(menu).not.toHaveTextContent("Add people");
  });
});

describe("ChatPage members", () => {
  it("shows the member count on a channel and opens the list", async () => {
    const user = userEvent.setup();
    renderAt("/w/team/chat/c1");

    await user.click(await screen.findByRole("button", { name: "2 members" }));
    expect(
      await screen.findByRole("dialog", { name: "Members of #c1" }),
    ).toBeInTheDocument();
  });

  it("shows no member control on a DM", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("d1", {
        kind: "dm",
        name: null,
        members: [
          { id: 1, username: "me", photo: null },
          { id: 2, username: "minji", photo: null },
        ],
      }),
    ]);
    renderAt("/w/team/chat/d1");

    await screen.findByTestId("conversation");
    expect(
      screen.queryByRole("button", { name: /^Members/ }),
    ).not.toBeInTheDocument();
  });
});

describe("ChatPage leaving", () => {
  const leaveFromMenu = async (name: string | RegExp) => {
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Channel actions" }),
    );
    await user.click(await screen.findByRole("menuitem", { name }));
    return user;
  };

  it("leaves a public channel at once and offers Undo, which rejoins", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("general", { isDefault: true }),
      channel("c1"),
    ]);
    const location = renderAt("/w/team/chat/c1");

    await leaveFromMenu("Leave channel");
    await waitFor(() => expect(leaveSpy).toHaveBeenCalledWith("w1", "c1"));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const [message, options] = toastSuccess.mock.calls[0] as [
      string,
      { action: { label: string; onClick: () => void } },
    ];
    expect(message).toBe("Left #c1");
    expect(options.action.label).toBe("Undo");

    await act(async () => options.action.onClick());
    await waitFor(() => expect(joinSpy).toHaveBeenCalledWith("w1", "c1"));
    await waitFor(() => expect(location.current).toBe("/w/team/chat/c1"));
  });

  it("asks before leaving a private channel, naming how to get back", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("c1", { kind: "private", canManage: true }),
    ]);
    renderAt("/w/team/chat/c1");

    const user = await leaveFromMenu("Leave channel…");
    const dialog = await screen.findByRole("dialog", { name: "Leave #c1?" });
    expect(dialog).toHaveTextContent(
      "You'll need an invite from a member to rejoin #c1.",
    );
    expect(leaveSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Leave channel" }));
    await waitFor(() => expect(leaveSpy).toHaveBeenCalledWith("w1", "c1"));
    const [, options] = (toastSuccess.mock.calls[0] ?? []) as [
      string,
      { action?: unknown }?,
    ];
    expect(options?.action).toBeUndefined();
  });

  it("does not leave a private channel when the question is cancelled", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("c1", { kind: "private", canManage: true }),
    ]);
    renderAt("/w/team/chat/c1");

    const user = await leaveFromMenu("Leave channel…");
    await screen.findByRole("dialog", { name: "Leave #c1?" });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await settle();
    expect(leaveSpy).not.toHaveBeenCalled();
  });
});

describe("ChatPage keyboard", () => {
  beforeEach(() => {
    fetchChannelsSpy.mockResolvedValue([
      channel("alpha"),
      channel("beta", { unreadCount: 0 }),
      channel("gamma", { unreadCount: 3 }),
      channel("old", { archived: true }),
      channel("d1", {
        kind: "dm",
        name: null,
        members: [
          { id: 1, username: "me", photo: null },
          { id: 2, username: "minji", photo: null },
        ],
      }),
    ]);
  });

  const press = (key: string, init: KeyboardEventInit = {}) =>
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
          ...init,
        }),
      );
    });

  it("walks the channels with Alt+arrows, wrapping past DMs", async () => {
    const location = renderAt("/w/team/chat/alpha");
    await screen.findByTestId("conversation");

    await press("ArrowDown", { altKey: true });
    expect(location.current).toBe("/w/team/chat/beta");
    await press("ArrowUp", { altKey: true });
    await press("ArrowUp", { altKey: true });
    expect(location.current).toBe("/w/team/chat/d1");
  });

  it("stays put while a message edit is open, so the edit is not lost", async () => {
    const location = renderAt("/w/team/chat/alpha");
    await screen.findByTestId("conversation");
    const edit = document.createElement("textarea");
    edit.setAttribute("data-chat-edit", "");
    document.body.append(edit);
    try {
      await press("ArrowDown", { altKey: true });
      expect(location.current).toBe("/w/team/chat/alpha");
    } finally {
      edit.remove();
    }
  });

  it("jumps to the next unread channel with Alt+Shift+arrows", async () => {
    const location = renderAt("/w/team/chat/alpha");
    await screen.findByTestId("conversation");

    await press("ArrowDown", { altKey: true, shiftKey: true });
    expect(location.current).toBe("/w/team/chat/gamma");
  });

  it("opens the switcher with Mod+K and goes where it is told", async () => {
    const location = renderAt("/w/team/chat/alpha");
    await screen.findByTestId("conversation");

    await press("k", { ctrlKey: true, code: "KeyK" } as KeyboardEventInit);
    const input = await screen.findByRole("combobox", {
      name: "Jump to a channel or person",
    });
    const user = userEvent.setup();
    await user.type(input, "min");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "minji",
    ]);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(location.current).toBe("/w/team/chat/d1"));
  });

  it("closes the thread on Esc and hands focus back to its replies link", async () => {
    const location = renderAt("/w/team/chat/alpha?thread=root1");
    const thread = await screen.findByTestId("thread");
    const user = userEvent.setup();
    await user.click(thread.querySelector("textarea")!);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(location.current).toBe("/w/team/chat/alpha"));
    expect(screen.getByRole("button", { name: "2 replies" })).toHaveFocus();
  });

  it("leaves the thread open when something inside took the Esc", async () => {
    const location = renderAt("/w/team/chat/alpha?thread=root1");
    const thread = await screen.findByTestId("thread");
    const box = thread.querySelector("textarea")!;
    box.addEventListener("keydown", (e) => e.preventDefault());
    const user = userEvent.setup();
    await user.click(box);
    await user.keyboard("{Escape}");
    await settle();
    expect(location.current).toBe("/w/team/chat/alpha?thread=root1");
  });
});

describe("ChatPage cold load", () => {
  it("holds the header and the composer's name until the channel is known", async () => {
    let resolve: (c: ChannelSummary[]) => void = () => {};
    fetchChannelsSpy.mockReturnValue(
      new Promise<ChannelSummary[]>((r) => (resolve = r)),
    );
    renderAt("/w/team/chat/c1");

    await screen.findByTestId("conversation");
    expect(screen.getByText("Loading channel…")).toBeInTheDocument();
    expect(screen.queryByRole("heading")).toBeNull();
    expect(conversationProps.placeholder).toBeUndefined();
    expect(screen.queryByRole("button", { name: /member/ })).toBeNull();

    await act(async () => resolve([channel("c1")]));
    // The channel's name is an h2: the site header's "Chat" is the page's h1.
    expect(
      await screen.findByRole("heading", { level: 2, name: "c1" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(conversationProps.placeholder).toBe("Message #c1");
    expect(
      await screen.findByRole("button", { name: "2 members" }),
    ).toBeInTheDocument();
  });
});

describe("ChatPage missing channel", () => {
  it("says a channel absent from the loaded list is gone, with a way back", async () => {
    renderAt("/w/team/chat/gone");

    expect(
      await screen.findByText(/doesn't exist, or you don't have access to it/),
    ).toBeInTheDocument();
    expect(screen.queryByText("Loading channel…")).toBeNull();
    expect(screen.queryByTestId("conversation")).toBeNull();
    expect(
      screen.getByRole("link", { name: "Back to chat" }).getAttribute("href"),
    ).toBe("/w/team/chat");
  });

  it("opens an unjoined public channel from the list as a preview", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("c1"),
      channel("lobby", { isMember: false }),
    ]);
    renderAt("/w/team/chat/lobby");

    expect(
      await screen.findByRole("heading", { level: 2, name: "lobby" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("conversation")).toBeInTheDocument();
  });

  it("offers a retry, not an endless skeleton, when the list fails", async () => {
    // A phone shows the conversation alone, so the list's own error is not
    // on screen to explain anything.
    mobile.value = true;
    fetchChannelsSpy.mockRejectedValueOnce(new Error("down"));
    renderAt("/w/team/chat/c1");

    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(screen.getByText("Couldn't load this channel.")).toBeInTheDocument();
    expect(screen.queryByText("Loading channel…")).toBeNull();

    await userEvent.click(retry);
    // On a phone the channel header stands in for the site header's h1.
    expect(
      await screen.findByRole("heading", { level: 1, name: "c1" }),
    ).toBeInTheDocument();
  });
});

describe("ChatPage thread column", () => {
  it("is one Thread landmark that does not repeat the channel beside it", async () => {
    renderAt("/w/team/chat/c1?thread=root1");
    await screen.findByTestId("thread");
    expect(screen.getAllByRole("region", { name: "Thread" })).toHaveLength(1);
    expect(screen.queryByText("#c1")).toBeNull();
  });

  it("names the channel on a phone, where the thread stands alone", async () => {
    mobile.value = true;
    renderAt("/w/team/chat/c1?thread=root1");
    await screen.findByTestId("thread");
    expect(await screen.findByText("#c1")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Thread" }),
    ).toBeInTheDocument();
  });

  it("lets the channel list yield to it on a narrow page", async () => {
    renderAt("/w/team/chat/c1?thread=root1");
    await screen.findByTestId("thread");
    const list = screen.getByTestId("channel-list").parentElement!;
    expect(list.className).toContain("@max-[1100px]/chat:hidden");
    expect(screen.getByRole("region", { name: "Thread" }).className).toContain(
      "max-w-[45%]",
    );
  });

  it("keeps the channel list at any width with no thread open", async () => {
    renderAt("/w/team/chat/c1");
    await screen.findByTestId("conversation");
    const list = screen.getByTestId("channel-list").parentElement!;
    expect(list.className).not.toContain("hidden");
  });
});

describe("ChatPage channel header", () => {
  it("names the channel in full on hover", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("c1", { name: "a-very-long-channel-name-for-planning" }),
    ]);
    renderAt("/w/team/chat/c1");
    const title = await screen.findByRole("heading", {
      level: 2,
      name: "a-very-long-channel-name-for-planning",
    });
    expect(title).toHaveAttribute(
      "title",
      "a-very-long-channel-name-for-planning",
    );
  });

  it("hands the intro only the actions the channel menu offers", async () => {
    fetchChannelsSpy.mockResolvedValue([channel("c1", { canManage: true })]);
    renderAt("/w/team/chat/c1");
    await screen.findByRole("heading", { level: 2, name: "c1" });
    expect(conversationProps.onAddPeople).toBeTypeOf("function");
    expect(conversationProps.onEditTopic).toBeTypeOf("function");
  });

  it("hands the intro nothing on the default channel for a non-manager", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("c1", { canManage: false, isDefault: true }),
    ]);
    renderAt("/w/team/chat/c1");
    await screen.findByRole("heading", { level: 2, name: "c1" });
    expect(conversationProps.onAddPeople).toBeUndefined();
    expect(conversationProps.onEditTopic).toBeUndefined();
  });

  it("lets the phone's channel list shrink below a long name", async () => {
    mobile.value = true;
    renderAt("/w/team/chat");
    const list = (await screen.findByTestId("channel-list")).parentElement!;
    expect(list.className).toContain("min-w-0");
  });
});

describe("ChatPage shortcut sheet", () => {
  it("opens on Mod+/ and lists the chat keys", async () => {
    renderAt("/w/team/chat/c1");
    await screen.findByTestId("conversation");
    await act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "/",
          code: "Slash",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    const sheet = await screen.findByRole("dialog", {
      name: "Chat keyboard shortcuts",
    });
    expect(sheet).toHaveTextContent("Previous / next unread channel");
    expect(sheet).toHaveTextContent("Edit your last message");
  });

  it("points the switcher's input at no list when nothing matches", async () => {
    renderAt("/w/team/chat/c1");
    await screen.findByTestId("conversation");
    await act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "k",
          code: "KeyK",
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    const input = await screen.findByRole("combobox");
    expect(input).toHaveAttribute("aria-controls", "chat-switcher-list");
    await userEvent.setup().type(input, "zzz");
    expect(input).not.toHaveAttribute("aria-controls");
    expect(input).toHaveAttribute("aria-expanded", "false");
  });
});

describe("ChatPage title", () => {
  it("names the channel and counts what needs you", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("c1", { mentionCount: 2, unreadCount: 5 }),
      channel("c2", { unreadCount: 9 }),
    ]);
    renderAt("/w/team/chat/c1");

    await waitFor(() =>
      expect(document.title).toBe("(2) #c1 · Chat — Wafflebase"),
    );
  });

  it("is the only tab writer; Layout keeps only the header title", () => {
    expect(routeTitle("/w/team/chat")).toEqual({
      title: "Chat",
      pageOwnsTab: true,
      mobileOwnsHeader: false,
    });
    expect(routeTitle("/w/team/chat/c1").pageOwnsTab).toBe(true);
    expect(routeTitle("/w/team/trash")).toEqual({
      title: "Trash",
      pageOwnsTab: false,
      mobileOwnsHeader: false,
    });
    expect(routeTitle("/nowhere/at/all")).toEqual({
      title: "",
      pageOwnsTab: false,
      mobileOwnsHeader: false,
    });
  });

  it("gives a phone one header in an open channel, the channel's own", () => {
    // The list keeps the site header (menu, bell); a channel's header has
    // Back, so the two would only stack.
    expect(routeTitle("/w/team/chat").mobileOwnsHeader).toBe(false);
    expect(routeTitle("/w/team/chat/c1").mobileOwnsHeader).toBe(true);
  });
});
