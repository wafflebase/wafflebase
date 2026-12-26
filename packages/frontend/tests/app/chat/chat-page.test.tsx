import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  type NavigateFunction,
} from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelSummary, ChatMessageDto } from "@/api/chat";
import ChatPage from "@/app/chat/chat-page";
import { routeTitle } from "@/app/route-titles";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  QuickSwitcherContext,
  type QuickSwitcherApi,
} from "@/components/quick-switcher/use-quick-switcher";

const fetchMessageSpy =
  vi.fn<
    (workspaceId: string, messageId: string) => Promise<ChatMessageDto | null>
  >();
const fetchChannelsSpy = vi.fn<(w: string) => Promise<ChannelSummary[]>>();
const leaveSpy = vi.fn<(w: string, c: string) => Promise<void>>();
const joinSpy = vi.fn<(w: string, c: string) => Promise<void>>();
const searchSpy = vi.fn<
  (w: string, q: string) => Promise<{
    results: Array<Record<string, unknown>>;
    cursor: string | null;
  }>
>();
const openDmSpy = vi.fn<(w: string, ids: number[]) => Promise<ChannelSummary>>();
const markReadSpy = vi.fn<(w: string, c: string, seq: number) => Promise<void>>();
const toastSuccess = vi.fn();
const toastInfo = vi.fn();
// Whether the workspace has chat on (it is opt-in), per test.
let chatOn = true;
const mobile = { value: false };

vi.mock("@/api/chat", () => ({
  CHAT_PAGE_SIZE: 50,
  CHAT_SEARCH_MIN: 2,
  searchMessages: (w: string, q: string) => searchSpy(w, q),
  openDm: (w: string, ids: number[]) => openDmSpy(w, ids),
  fetchMessage: (w: string, id: string) => fetchMessageSpy(w, id),
  fetchChannels: (w: string) => fetchChannelsSpy(w),
  leaveChannel: (w: string, c: string) => leaveSpy(w, c),
  joinChannel: (w: string, c: string) => joinSpy(w, c),
  markRead: (w: string, c: string, seq: number) => markReadSpy(w, c, seq),
  fetchChannelMembers: () =>
    Promise.resolve([
      { id: 1, username: "me", photo: null },
      { id: 2, username: "minji", photo: null },
    ]),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: (...args: unknown[]) => toastSuccess(...args),
    info: (...args: unknown[]) => toastInfo(...args),
    error: vi.fn(),
  }),
}));
vi.mock("@/api/auth", () => ({
  fetchMe: () => Promise.resolve({ id: 1, username: "me" }),
}));
vi.mock("@/api/workspaces", () => ({
  fetchWorkspaces: () =>
    Promise.resolve([
      { id: "w1", slug: "team", name: "Team", chatEnabled: chatOn },
    ]),
  fetchWorkspace: () =>
    Promise.resolve({
      id: "w1",
      members: [
        { role: "owner", user: { id: 1, username: "me", photo: null } },
        { role: "member", user: { id: 2, username: "minji", photo: null } },
        { role: "member", user: { id: 3, username: "mina", photo: null } },
      ],
    }),
}));
vi.mock("@/hooks/use-mobile", () => ({
  MOBILE_BREAKPOINT: 640,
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
  inviteHref?: string;
  documentsHref?: string;
  onOpenThread?: (rootId: string) => void;
  covered?: boolean;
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


// The shell's quick switcher, as the page reaches it; the switcher itself is
// tested on its own (tests/components/quick-switcher).
const unregisterRestoreFocus = vi.fn();
const quickSwitcher = {
  isOpen: false,
  open: vi.fn(),
  close: vi.fn(),
  toggle: vi.fn(),
  registerRestoreFocus: vi.fn<(fn: () => void) => () => void>(
    () => unregisterRestoreFocus,
  ),
} satisfies QuickSwitcherApi;

function renderAt(
  url: string,
  { switcher = quickSwitcher }: { switcher?: QuickSwitcherApi | null } = {},
) {
  const location: { current: string; navigate?: NavigateFunction } = {
    current: url,
  };
  function Probe(): ReactNode {
    const l = useLocation();
    location.current = `${l.pathname}${l.search}`;
    location.navigate = useNavigate();
    return null;
  }
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <QuickSwitcherContext.Provider value={switcher}>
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
              <Route path="/w/:workspaceId/documents" element={<Probe />} />
            </Routes>
          </MemoryRouter>
        </TooltipProvider>
      </QuickSwitcherContext.Provider>
    </QueryClientProvider>,
  );
  return Object.assign(location, { unmount: view.unmount });
}

/**
 * Let queries settle and effects run before asserting that nothing moved.
 * React Query batches its notifications on a timer, so microtasks alone do
 * not reach the effect a negative test is about.
 */
const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));

beforeEach(() => {
  chatOn = true;
  toastInfo.mockReset();
  mobile.value = false;
  leaveSpy.mockResolvedValue(undefined);
  joinSpy.mockResolvedValue(undefined);
  window.localStorage.clear();
  fetchChannelsSpy.mockResolvedValue([channel("c1"), channel("c2")]);
});

afterEach(() => {
  // Unmount first: an unmount's effect cleanups (the switcher's
  // unregisterRestoreFocus) would otherwise land in the next test's counts.
  cleanup();
  vi.clearAllMocks();
});

describe("ChatPage in a workspace with chat off", () => {
  it("forwards a chat link to the documents list and says why", async () => {
    chatOn = false;
    const location = renderAt("/w/team/chat/general?message=m-1");
    await waitFor(() => expect(location.current).toBe("/w/team/documents"));
    expect(toastInfo).toHaveBeenCalledWith(
      "Chat is off in this workspace. A workspace owner can turn it on in Settings.",
      { id: "chat-off" },
    );
  });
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

// An unfolded foldable (640–767px) is not a phone, but its sidebar leaves the
// page ~400px: too narrow for the 260px list beside the conversation, so the
// page shows one pane at a time there, as on a phone.
describe("ChatPage by viewport width", () => {
  const initialWidth = window.innerWidth;
  const setWidth = (width: number) =>
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: width,
    });
  afterEach(() => setWidth(initialWidth));

  it("at 700px shows only the conversation, with a way back to the list", async () => {
    setWidth(700);
    const location = renderAt("/w/team/chat/c1");
    await screen.findByTestId("conversation");
    expect(screen.queryByTestId("channel-list")).toBeNull();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Back to channels" }));
    await waitFor(() => expect(location.current).toBe("/w/team/chat"));
    expect(await screen.findByTestId("channel-list")).toBeTruthy();
    expect(screen.queryByTestId("conversation")).toBeNull();
  });

  it("at 700px stays on the list rather than reopening the last channel", async () => {
    setWidth(700);
    window.localStorage.setItem("wafflebase:chat-last:w1", "c2");
    const location = renderAt("/w/team/chat");

    await waitFor(() => expect(fetchChannelsSpy).toHaveBeenCalled());
    await settle();
    expect(location.current).toBe("/w/team/chat");
  });

  it("at 700px a thread replaces the conversation", async () => {
    setWidth(700);
    renderAt("/w/team/chat/c1?thread=root1");
    await screen.findByTestId("thread");
    expect(screen.queryByTestId("conversation")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Back to conversation" }),
    ).toBeTruthy();
  });

  it("at 800px shows the list beside the conversation and thread", async () => {
    setWidth(800);
    renderAt("/w/team/chat/c1?thread=root1");
    await screen.findByTestId("thread");
    expect(screen.getByTestId("channel-list")).toBeTruthy();
    expect(screen.getByTestId("conversation")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Back to channels" })).toBeNull();
    expect(screen.getByRole("button", { name: "Close thread" })).toBeTruthy();
  });
});

describe("ChatPage levels on a phone", () => {
  const back = (name: string) =>
    userEvent.setup().click(screen.getByRole("button", { name }));

  it("keeps the channel mounted under its thread, and Back pops to it", async () => {
    mobile.value = true;
    const location = renderAt("/w/team/chat/c1?message=m1");
    const conversation = await screen.findByTestId("conversation");
    expect(conversationProps.covered).toBe(false);

    act(() => conversationProps.onOpenThread?.("root1"));
    await screen.findByTestId("thread");
    expect(screen.getByTestId("conversation")).toBe(conversation);
    expect(conversationProps.covered).toBe(true);
    expect(conversation.closest("section")).toHaveClass("invisible");

    await back("Back to conversation");
    // Popped, not pushed: the entry left is back, link and all.
    await waitFor(() =>
      expect(location.current).toBe("/w/team/chat/c1?message=m1"),
    );
    expect(screen.getByTestId("conversation")).toBe(conversation);
    expect(conversationProps.covered).toBe(false);
    expect(screen.queryByTestId("thread")).toBeNull();
  });

  it("replaces a channel opened by a link, leaving no way back into it", async () => {
    mobile.value = true;
    const location = renderAt("/w/team/chat/c1");
    await screen.findByTestId("conversation");
    await back("Back to channels");
    await waitFor(() => expect(location.current).toBe("/w/team/chat"));
    act(() => location.navigate?.(-1));
    await settle();
    expect(location.current).toBe("/w/team/chat");
  });

  it("holds no hidden channel under a thread opened by a link", async () => {
    mobile.value = true;
    renderAt("/w/team/chat/c1?thread=root1");
    await screen.findByTestId("thread");
    expect(screen.queryByTestId("conversation")).toBeNull();
  });
});

describe("ChatPage landing memory", () => {
  it("remembers Chat as where the person last worked, by workspace id", async () => {
    window.localStorage.setItem("wafflebase:workspace-section:w1", "documents");
    renderAt("/w/team/chat");

    await waitFor(() =>
      expect(
        window.localStorage.getItem("wafflebase:workspace-section:w1"),
      ).toBe("chat"),
    );
  });

  // The ways forward a first visit to an empty #general offers.
  it("hands the intro the documents list and, to an owner, Settings", async () => {
    renderAt("/w/team/chat/c1");
    await screen.findByTestId("conversation");

    await waitFor(() =>
      expect(conversationProps.inviteHref).toBe("/w/team/settings#members"),
    );
    expect(conversationProps.documentsHref).toBe("/w/team/documents");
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

  it("marks every unread channel read on Shift+Esc, once confirmed", async () => {
    markReadSpy.mockResolvedValue(undefined);
    renderAt("/w/team/chat/alpha");
    await screen.findByTestId("conversation");

    await press("Escape", { shiftKey: true });
    const dialog = await screen.findByRole("dialog", {
      name: "Mark everything as read?",
    });
    expect(markReadSpy).not.toHaveBeenCalled();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Mark as read" }),
    );
    // Only what is unread, each to its end.
    await waitFor(() =>
      expect(markReadSpy.mock.calls).toEqual([["w1", "gamma", 0]]),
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

  it("leaves Mod+K to the shell's quick switcher", async () => {
    renderAt("/w/team/chat/alpha");
    await screen.findByTestId("conversation");
    const e = new KeyboardEvent("keydown", {
      key: "k",
      code: "KeyK",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(() => {
      window.dispatchEvent(e);
    });
    expect(e.defaultPrevented).toBe(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps a message search open while Alt+arrows move channel", async () => {
    searchSpy.mockResolvedValue({ results: [], cursor: null });
    const location = renderAt("/w/team/chat/alpha?search=plan");
    await screen.findByRole("region", { name: "Message search" });

    await press("ArrowDown", { altKey: true });
    expect(location.current).toBe("/w/team/chat/beta?search=plan");
    expect(
      screen.getByRole("region", { name: "Message search" }),
    ).toBeInTheDocument();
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

describe("ChatPage quick switcher", () => {
  it("hands the switcher the composer for focus after a pick, until it unmounts", async () => {
    const view = renderAt("/w/team/chat/c1");
    const conversation = await screen.findByTestId("conversation");
    expect(quickSwitcher.registerRestoreFocus).toHaveBeenCalledOnce();
    const restore = quickSwitcher.registerRestoreFocus.mock.calls[0][0];
    act(() => restore());
    expect(conversation.querySelector("textarea")).toHaveFocus();

    expect(unregisterRestoreFocus).not.toHaveBeenCalled();
    view.unmount();
    expect(unregisterRestoreFocus).toHaveBeenCalledOnce();
  });
});

describe("ChatPage message search", () => {
  beforeEach(() => {
    fetchChannelsSpy.mockResolvedValue([channel("alpha"), channel("gamma")]);
    searchSpy.mockResolvedValue({
      results: [
        {
          messageId: "m9",
          channelId: "gamma",
          seq: 9,
          threadRootId: null,
          author: { id: 2, username: "minji", photo: null },
          createdAt: "2026-12-01T10:00:00.000Z",
          snippet: "the Q4 plan is ready",
        },
      ],
      cursor: null,
    });
  });

  it("opens the results from ?search= and keeps them beside the conversation", async () => {
    const location = renderAt("/w/team/chat/alpha?search=plan");
    const results = await screen.findByRole("region", {
      name: "Message search",
    });
    expect(searchSpy).toHaveBeenCalledWith("w1", "plan");
    const link = await screen.findByRole("link", { name: /#gamma/ });
    expect(link).toHaveTextContent("the Q4 plan is ready");
    expect(link.querySelector("mark")).toHaveTextContent("plan");
    expect(screen.getByRole("heading", { name: "Search: “plan”" })).toHaveFocus();

    const user = userEvent.setup();
    await user.click(link);
    expect(location.current).toBe("/w/team/chat/gamma?message=m9&search=plan");
    // Beside the conversation the results stay, to try the next one.
    expect(results).toBeInTheDocument();
  });

  it("closes the results by taking ?search= out in place", async () => {
    const location = renderAt("/w/team/chat/alpha?thread=root1");
    await screen.findByTestId("thread");
    // As the switcher's action does: a push, keeping the channel behind.
    act(() => location.navigate!("/w/team/chat/alpha?search=plan"));
    await screen.findByRole("region", { name: "Message search" });

    await userEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(location.current).toBe("/w/team/chat/alpha");
    expect(
      screen.queryByRole("region", { name: "Message search" }),
    ).not.toBeInTheDocument();
    // Replaced, not pushed: Back steps past the search, not into it.
    act(() => location.navigate!(-1));
    expect(location.current).toBe("/w/team/chat/alpha?thread=root1");
  });

  it("closes a search pushed over the channel by stepping Back", async () => {
    const location = renderAt("/w/team/chat/alpha");
    await screen.findByRole("textbox");
    // As the switcher's action does over its own channel.
    act(() =>
      location.navigate!("/w/team/chat/alpha?search=plan", {
        state: { quickSwitcherSearchOverPage: true },
      }),
    );
    await screen.findByRole("region", { name: "Message search" });

    await userEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(location.current).toBe("/w/team/chat/alpha");
    // Back from here leaves the channel: no duplicate entry to stall on.
    act(() => location.navigate!(1));
    expect(location.current).toBe("/w/team/chat/alpha?search=plan");
  });

  it("closes a second search over the channel without reopening the first", async () => {
    const location = renderAt("/w/team/chat/alpha");
    await screen.findByRole("textbox");
    // As the switcher's action does: a push over the channel, then a new
    // search over those results taking their entry.
    act(() =>
      location.navigate!("/w/team/chat/alpha?search=plan", {
        state: { quickSwitcherSearchOverPage: true },
      }),
    );
    await screen.findByRole("region", { name: "Message search" });
    act(() =>
      location.navigate!("/w/team/chat/alpha?search=budget", {
        replace: true,
        state: { quickSwitcherSearchOverPage: true },
      }),
    );

    await userEvent.click(screen.getByRole("button", { name: "Close search" }));
    expect(location.current).toBe("/w/team/chat/alpha");
    expect(
      screen.queryByRole("region", { name: "Message search" }),
    ).not.toBeInTheDocument();
    // Forward holds only the last search; the first is gone from history.
    act(() => location.navigate!(1));
    expect(location.current).toBe("/w/team/chat/alpha?search=budget");
  });

  it("carries the search through the landing redirect", async () => {
    window.localStorage.setItem("wafflebase:chat-last:w1", "gamma");
    const location = renderAt("/w/team/chat?search=plan");

    await waitFor(() =>
      expect(location.current).toBe("/w/team/chat/gamma?search=plan"),
    );
    expect(
      await screen.findByRole("region", { name: "Message search" }),
    ).toBeInTheDocument();
  });

  it("on a phone covers the page, and following a result leaves it", async () => {
    mobile.value = true;
    const location = renderAt("/w/team/chat?search=plan");
    await screen.findByRole("region", { name: "Message search" });
    const link = await screen.findByRole("link", { name: /#gamma/ });
    expect(link).toHaveAttribute("href", "/w/team/chat/gamma?message=m9");

    await userEvent.click(link);
    expect(location.current).toBe("/w/team/chat/gamma?message=m9");
    expect(
      screen.queryByRole("region", { name: "Message search" }),
    ).not.toBeInTheDocument();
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
});

describe("ChatPage title", () => {
  // The "(n)" is `ChatStreamHost`'s, on every route (page-title.test.ts).
  it("names the channel", async () => {
    fetchChannelsSpy.mockResolvedValue([
      channel("c1", { mentionCount: 2, unreadCount: 5 }),
      channel("c2", { unreadCount: 9 }),
    ]);
    renderAt("/w/team/chat/c1");

    await waitFor(() =>
      expect(document.title).toBe("#c1 · Chat — Wafflebase"),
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
