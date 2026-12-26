import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { MemoryRouter } from "react-router-dom";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { ChannelSummary, ChatMessageDto } from "@/api/chat";
import { Conversation } from "@/components/chat/conversation";
import { draftStore } from "@/components/chat/draft-store";

const msg = (seq: number, authorId = 2): ChatMessageDto => ({
  id: `m${seq}`,
  channelId: "c1",
  seq,
  author: { id: authorId, username: `user${authorId}`, photo: null },
  body: `message ${seq}`,
  threadRootId: null,
  alsoInChannel: false,
  replyCount: 0,
  lastReplyAt: null,
  editedAt: null,
  deleted: false,
  createdAt: "2026-11-20T10:00:00.000Z",
});

const channel = (over: Partial<ChannelSummary> = {}): ChannelSummary => ({
  id: "c1",
  kind: "public",
  name: "general",
  topic: null,
  archived: false,
  isDefault: false,
  isMember: true,
  canManage: false,
  members: [],
  // The log below runs 1..5, all read.
  lastSeq: 5,
  lastReadSeq: 5,
  unreadCount: 0,
  mentionCount: 0,
  lastMessageAt: null,
  ...over,
});
/** A channel whose newest `n` messages were unread at open. */
const unread = (n: number) => channel({ lastReadSeq: 5 - n, unreadCount: n });

/**
 * What `useChannelMessages` returns, held in a tiny store so a test can
 * change it the way the cache would and the view re-renders on its own.
 */
interface MessagesState {
  messages: ChatMessageDto[];
  hasOlder: boolean;
  loadingOlder: boolean;
}
let state: MessagesState;
const listeners = new Set<() => void>();
function setState(patch: Partial<MessagesState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

let channels: ChannelSummary[] = [];
const loadOlder = vi.fn<() => Promise<boolean>>();
const markRead = vi.fn();
const joinMutate = vi.fn();
const send = vi.fn(() => Promise.resolve());
const retrySend = vi.fn(() => Promise.resolve());
const discardSend = vi.fn();
const retryLoad = vi.fn();
const openThread = vi.fn();
let pending: ChatMessageDto[] = [];
let loadError: Error | null = null;
const channelExhausted = vi.fn();

vi.mock("@/api/auth", () => ({ fetchMe: async () => ({ id: 1 }) }));
const fetchContext = vi.fn<(...args: unknown[]) => Promise<unknown>>();
const fetchMessages = vi.fn<(...args: unknown[]) => Promise<ChatMessageDto[]>>();
vi.mock("@/api/chat", () => ({
  CHAT_BODY_MAX: 4000,
  CHAT_PAGE_SIZE: 50,
  fetchMessage: vi.fn(),
  fetchMessages: (...args: unknown[]) => fetchMessages(...args),
  fetchContext: (...args: unknown[]) => fetchContext(...args),
}));
vi.mock("@/components/comments/use-workspace-members", () => ({
  useWorkspaceMembers: () => [],
  useWorkspaceMembersQuery: () => ({ members: [], roles: undefined }),
}));
vi.mock("@/components/chat/use-mentionable-members", () => ({
  useMentionableMembers: () => [],
}));
vi.mock("@/components/chat/use-chat-stream", () => ({
  setOpenChatChannel: vi.fn(),
}));
vi.mock("@/components/chat/use-chat", () => ({
  useChannels: () => ({ data: channels }),
  useChannelMessages: () => {
    const s = useSyncExternalStore(subscribe, () => state);
    return { ...s, isLoading: false, error: loadError, loadOlder, retry: retryLoad };
  },
  usePendingMessages: () => pending,
  useSendMessage: () => ({ send, retry: retrySend, discard: discardSend }),
  useJoinChannel: () => ({ mutate: joinMutate, isPending: false }),
  useMarkRead: () => markRead,
  setChannelExhausted: (...args: unknown[]) => channelExhausted(...args),
  useDeleteMessage: () => ({ mutate: vi.fn(), isPending: false }),
  useEditMessage: () => ({ mutate: vi.fn(), isPending: false }),
}));

const markUnread = vi.fn();
const readChannels = vi.fn(() => Promise.resolve());
// The real hook's state, without its request: held from a mark until
// released.
vi.mock("@/components/chat/use-read-controls", async () => {
  const { useState } = await import("react");
  return {
    useMarkUnread: () => {
      const [held, setHeld] = useState(false);
      return {
        held,
        markUnread: (seq: number) => {
          markUnread(seq);
          setHeld(true);
        },
        release: () => setHeld(false),
      };
    },
    useMarkChannelsRead: () => readChannels,
  };
});

// jsdom does no layout: give the scroller a content height the test controls
// and a writable scrollTop, so the view's scroll decisions are observable.
let contentHeight = 2000;
let dividerTop = 0;
/** Where day dividers' bottoms sit relative to the scroller's top. */
let dayDividerBottom = 0;
const tops = new WeakMap<Element, number>();
const intoView: string[] = [];
const saved: Record<string, PropertyDescriptor | undefined> = {};
const savedRect = Element.prototype.getBoundingClientRect;
beforeAll(() => {
  for (const k of ["scrollHeight", "clientHeight", "scrollTop"]) {
    saved[k] = Object.getOwnPropertyDescriptor(Element.prototype, k);
  }
  Object.defineProperty(Element.prototype, "scrollHeight", {
    configurable: true,
    get: () => contentHeight,
  });
  Object.defineProperty(Element.prototype, "clientHeight", {
    configurable: true,
    get: () => 500,
  });
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get(this: Element) {
      return tops.get(this) ?? 0;
    },
    set(this: Element, v: number) {
      tops.set(this, v);
    },
  });
  Element.prototype.scrollIntoView = function (this: Element) {
    intoView.push(this.id);
  };
  // The divider's place relative to the scroller's top, which the test sets.
  // jsdom puts every rect at 0, so the log itself sits at 0.
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const r = savedRect.call(this);
    if (this.hasAttribute("data-day-divider")) {
      return { ...r, bottom: dayDividerBottom } as DOMRect;
    }
    if (!this.hasAttribute("data-unread-divider")) return r;
    return { ...r, top: dividerTop } as DOMRect;
  };
});
afterAll(() => {
  Element.prototype.getBoundingClientRect = savedRect;
  for (const [k, d] of Object.entries(saved)) {
    if (d) Object.defineProperty(Element.prototype, k, d);
  }
});

const openThreadAt = vi.fn();
const leaveTarget = vi.fn();
let client: QueryClient;

function renderConversation(
  highlightMessageId?: string,
  opts: { focusTarget?: boolean; targetKey?: string; covered?: boolean } = {},
) {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const ui = (id: string | undefined, o: typeof opts) => (
    <QueryClientProvider client={client}>
      <Conversation
        workspaceId="w1"
        channelId="c1"
        onOpenThread={openThread}
        highlightMessageId={id}
        targetKey={o.targetKey}
        focusTarget={o.focusTarget}
        onOpenThreadAt={openThreadAt}
        onLeaveTarget={leaveTarget}
        covered={o.covered}
      />
    </QueryClientProvider>
  );
  const view = render(ui(highlightMessageId, opts));
  return {
    ...view,
    navigate: (id: string | undefined, o: typeof opts = {}) =>
      view.rerender(ui(id, o)),
  };
}

const log = () => screen.getByRole("region", { name: "Messages in #general" });

/** Put the reader at `top` and let the view see the scroll. */
function scrollTo(top: number) {
  log().scrollTop = top;
  fireEvent.scroll(log());
}

describe("Conversation", () => {
  beforeEach(() => {
    contentHeight = 2000;
    dividerTop = 0;
    dayDividerBottom = 0;
    state = {
      messages: [1, 2, 3, 4, 5].map((s) => msg(s)),
      hasOlder: true,
      loadingOlder: false,
    };
    channels = [channel()];
    intoView.length = 0;
    loadOlder.mockReset();
    markRead.mockReset();
    markUnread.mockReset();
    readChannels.mockClear();
    joinMutate.mockReset();
    send.mockClear();
    retryLoad.mockReset();
    retrySend.mockClear();
    discardSend.mockClear();
    pending = [];
    loadError = null;
    openThread.mockReset();
    openThreadAt.mockReset();
    leaveTarget.mockReset();
    fetchContext.mockReset();
    fetchMessages.mockReset();
    channelExhausted.mockReset();
  });

  it("opens at the newest message", () => {
    renderConversation();
    expect(log().scrollTop).toBe(2000);
  });

  it("follows a new message only while the reader is at the bottom", () => {
    renderConversation();

    contentHeight = 2100;
    act(() => setState({ messages: [...state.messages, msg(6)] }));
    expect(log().scrollTop).toBe(2100);

    scrollTo(300);
    contentHeight = 2200;
    act(() => setState({ messages: [...state.messages, msg(7)] }));
    // Reading history: not yanked to the end.
    expect(log().scrollTop).toBe(300);
  });

  it("stays pinned when rows grow after layout, only while at the bottom", () => {
    // jsdom has no ResizeObserver: capture the log's, and fire it by hand
    // as a decoded picture or link preview would.
    const observers: (() => void)[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          observers.push(cb);
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      renderConversation();
      const grow = (height: number) => {
        contentHeight = height;
        act(() => observers.forEach((cb) => cb()));
      };

      grow(2300);
      expect(log().scrollTop).toBe(2300);

      scrollTo(300);
      grow(2600);
      // Reading history: a picture loading below does not yank the view.
      expect(log().scrollTop).toBe(300);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the reader's place when older messages are prepended", async () => {
    let resolve: (v: boolean) => void = () => {};
    loadOlder.mockImplementation(
      () => new Promise<boolean>((r) => (resolve = r)),
    );
    renderConversation();
    scrollTo(0);

    fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));
    contentHeight = 2600;
    await act(async () => {
      setState({ messages: [msg(-1), msg(0), ...state.messages] });
      resolve(true);
    });

    // The 600px that appeared above shift the view by exactly that much.
    expect(log().scrollTop).toBe(600);
  });

  it("an empty older page does not hold the next message off the bottom", async () => {
    loadOlder.mockResolvedValue(false);
    renderConversation();
    // At the bottom, as a real scroller clamps it: height minus viewport.
    scrollTo(1500);

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Load older messages" }),
      );
    });
    expect(log().scrollTop).toBe(1500);

    contentHeight = 2100;
    act(() => setState({ messages: [...state.messages, msg(6)] }));
    expect(log().scrollTop).toBe(2100);
  });

  it("scrolls a deep-linked message into view and highlights it", () => {
    renderConversation("m3");

    expect(intoView).toContain("chat-message-m3");
    expect(document.getElementById("chat-message-m3")?.className).toMatch(
      /bg-selected/,
    );
    expect(document.getElementById("chat-message-m4")?.className).not.toMatch(
      /bg-selected/,
    );
    expect(loadOlder).not.toHaveBeenCalled();
  });

  it("lands a deep link already in the tail with no request", () => {
    renderConversation("m3");
    expect(fetchContext).not.toHaveBeenCalled();
    expect(
      document.getElementById("chat-message-m3")?.getAttribute("aria-current"),
    ).toBe("location");
  });

  it("marks the newest message read while at the bottom", () => {
    renderConversation();
    expect(markRead).toHaveBeenCalledWith(5);
  });

  it("reads nothing while a thread covers it, and catches up after", () => {
    const { navigate } = renderConversation(undefined, { covered: true });
    expect(markRead).not.toHaveBeenCalled();
    navigate(undefined);
    expect(markRead).toHaveBeenCalledWith(5);
  });

  it("offers Join instead of the composer to a public non-member", () => {
    channels = [channel({ isMember: false })];
    renderConversation();

    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Join channel" }));
    expect(joinMutate).toHaveBeenCalledWith("c1", expect.anything());
    // Previewing is reading, not joining: no read position to move.
    expect(markRead).not.toHaveBeenCalled();
  });

  it("says an archived channel is read-only", () => {
    channels = [channel({ archived: true })];
    renderConversation();
    expect(screen.getByRole("status")).toHaveTextContent(
      "This channel is archived",
    );
    expect(screen.getByRole("textbox")).toBeDisabled();
  });

  it("offers no Join on an archived public channel the reader is not in", () => {
    // The server refuses to join an archived channel, so the page must not
    // offer it: the reader gets the archived read-only state instead.
    channels = [channel({ isMember: false, archived: true })];
    renderConversation();
    expect(screen.queryByRole("button", { name: "Join channel" })).toBeNull();
    expect(screen.getByRole("textbox")).toBeDisabled();
  });

  it("shows no archive banner on a live channel", () => {
    renderConversation();
    expect(screen.queryByText(/This channel is archived\. Its history/)).toBeNull();
  });

  it("holds the composer inert, labelled only Message, until the channel is known", () => {
    channels = [];
    const view = renderConversation();
    const box = screen.getByRole("textbox", { name: "Message" });
    expect(box).toBeDisabled();
    expect(box).not.toHaveFocus();
    // No reason line: nothing is wrong, the channel is only loading.
    expect(screen.queryByText(/archived/)).toBeNull();

    channels = [channel()];
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <Conversation
          workspaceId="w1"
          channelId="c1"
          onOpenThread={openThread}
          placeholder="Message #general"
        />
      </QueryClientProvider>,
    );
    const ready = screen.getByRole("textbox", { name: "Message #general" });
    expect(ready).toBeEnabled();
    expect(ready).toHaveFocus();
  });

  it("shows the composer to a member", () => {
    renderConversation();
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Join channel" })).toBeNull();
  });
  describe("unread orientation", () => {
    const divider = () =>
      document.querySelector<HTMLLIElement>("[data-unread-divider]");
    const findDivider = async () => {
      await waitFor(() => expect(divider()).not.toBeNull());
      return divider()!;
    };

    it("draws no divider when nothing was unread", async () => {
      renderConversation();
      await act(async () => {});
      expect(divider()).toBeNull();
    });

    it("draws the divider above the first unread message", async () => {
      channels = [unread(2)];
      renderConversation();
      const sep = await findDivider();
      // Directly before m4, the first line of its group.
      expect(sep.nextElementSibling?.id).toBe("chat-message-m4");
    });

    it("opens at the divider when it is out of view, without reading", async () => {
      channels = [unread(3)];
      dividerTop = -700;
      renderConversation();
      await findDivider();
      // From the bottom (2000), up by the 700 above the viewport, plus margin.
      expect(log().scrollTop).toBe(2000 - 700 - 8);
      expect(markRead).not.toHaveBeenCalled();
      // Everything below the divider is new.
      expect(
        screen.getByRole("button", { name: /3 new messages/ }),
      ).toBeInTheDocument();
    });

    it("stays at the bottom and reads when the divider is in view", async () => {
      channels = [unread(1)];
      renderConversation();
      await findDivider();
      expect(log().scrollTop).toBe(2000);
      expect(markRead).toHaveBeenCalledWith(5);
    });

    it("keeps the divider in place as the read position advances", async () => {
      channels = [unread(2)];
      renderConversation();
      await findDivider();
      // Reading moves the cached read position; new messages arrive.
      channels = [channel({ lastSeq: 7, lastReadSeq: 7 })];
      act(() => setState({ messages: [...state.messages, msg(6), msg(7)] }));
      const sep = divider();
      expect(sep?.nextElementSibling?.id).toBe("chat-message-m4");
    });

    it("draws no divider for a message that arrives while reading", async () => {
      renderConversation();
      act(() => setState({ messages: [...state.messages, msg(6)] }));
      await act(async () => {});
      expect(divider()).toBeNull();
    });

    it("places the divider once a stale cache catches up", async () => {
      channels = [unread(2)];
      setState({ messages: [1, 2, 3].map((s) => msg(s)) });
      renderConversation();
      await act(async () => {});
      expect(divider()).toBeNull();

      // The catch-up brings in the two unread messages.
      act(() => setState({ messages: [1, 2, 3, 4, 5].map((s) => msg(s)) }));
      const sep = await findDivider();
      expect(sep.nextElementSibling?.id).toBe("chat-message-m4");
    });
  });

  describe("jump to latest", () => {
    it("is hidden at the bottom", () => {
      renderConversation();
      expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
    });

    it("appears when scrolled away and counts what arrives", async () => {
      renderConversation();
      await act(async () => {});
      scrollTo(300);
      expect(
        screen.getByRole("button", { name: "Jump to latest" }),
      ).toBeInTheDocument();

      act(() =>
        setState({
          messages: [...state.messages, msg(6), msg(7, 1), msg(8)],
        }),
      );
      // m7 is mine: not counted.
      expect(
        screen.getByRole("button", { name: "2 new messages" }),
      ).toBeInTheDocument();
      const regions = document.querySelectorAll("[aria-live=polite]");
      // Arrivals and the waiting count are separate regions, so a change in
      // the count does not re-read the last arrival.
      expect(regions[1]).toHaveTextContent("2 new messages below.");
      expect(regions[0]).not.toHaveTextContent("new messages below");
    });

    it("scrolls to the bottom when clicked, smoothly unless motion is reduced", async () => {
      const scrollToSpy = vi.fn();
      Element.prototype.scrollTo = scrollToSpy as unknown as Element["scrollTo"];
      const reduce = vi.fn(() => ({ matches: true }) as MediaQueryList);
      vi.stubGlobal("matchMedia", reduce);
      try {
        renderConversation();
        scrollTo(300);
        fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));
        expect(scrollToSpy).toHaveBeenCalledWith({ top: 2000, behavior: "auto" });

        reduce.mockReturnValue({ matches: false } as MediaQueryList);
        fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));
        expect(scrollToSpy).toHaveBeenLastCalledWith({
          top: 2000,
          behavior: "smooth",
        });
      } finally {
        vi.unstubAllGlobals();
        // @ts-expect-error -- jsdom has no Element.scrollTo of its own.
        delete Element.prototype.scrollTo;
      }
    });

    it("moves focus to the composer only for a keyboard activation", () => {
      renderConversation();
      scrollTo(300);
      const pill = screen.getByRole("button", { name: "Jump to latest" });
      // Chrome focuses a button on mousedown, so focus alone cannot tell a
      // tap from Enter; a pointer click carries detail >= 1.
      pill.focus();
      fireEvent.click(pill, { detail: 1 });
      expect(screen.getByRole("textbox")).not.toHaveFocus();

      scrollTo(300);
      const again = screen.getByRole("button", { name: "Jump to latest" });
      again.focus();
      fireEvent.click(again, { detail: 0 });
      expect(screen.getByRole("textbox")).toHaveFocus();
    });

    it("hides again once the reader is back at the bottom", () => {
      renderConversation();
      scrollTo(300);
      scrollTo(1500);
      expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
    });
  });

  describe("screen reader", () => {
    const live = () => document.querySelector("[aria-live=polite]");

    it("is a labelled region, not a live log", () => {
      renderConversation();
      expect(screen.queryByRole("log")).toBeNull();
      expect(log()).toBeInTheDocument();
    });

    it("announces only others' messages arriving at the end", async () => {
      renderConversation();
      await act(async () => {});
      expect(live()).toHaveTextContent("");

      act(() => setState({ messages: [...state.messages, msg(6, 1)] }));
      // Mine: nothing to announce.
      expect(live()?.textContent).toBe("");

      act(() => setState({ messages: [...state.messages, msg(7, 3)] }));
      expect(live()).toHaveTextContent("user3: message 7");
    });

    it("re-announces the same words arriving twice", async () => {
      renderConversation();
      await act(async () => {});
      const same = { body: "ok" };
      act(() =>
        setState({ messages: [...state.messages, { ...msg(6, 3), ...same }] }),
      );
      const first = live()?.textContent;
      act(() =>
        setState({ messages: [...state.messages, { ...msg(7, 3), ...same }] }),
      );
      expect(live()).toHaveTextContent("user3: ok");
      expect(live()?.textContent).not.toBe(first);
    });

    it("says nothing when older messages are prepended", async () => {
      renderConversation();
      await act(async () => {});
      act(() => setState({ messages: [msg(-1), msg(0), ...state.messages] }));
      expect(live()?.textContent).toBe("");
    });

    it("reads a continuation line's author and time", () => {
      renderConversation();
      const line = document.getElementById("chat-message-m2")!;
      expect(line.querySelector(".sr-only")).toHaveTextContent(/^user2, .+:/);
    });

    it("marks days with plain labels, not headings", () => {
      renderConversation();
      expect(document.querySelector("[data-day-divider]")).not.toBeNull();
      expect(screen.queryAllByRole("heading")).toHaveLength(0);
    });
  });

  describe("keyboard", () => {
    const row = (id: string) => document.getElementById(`chat-message-${id}`)!;

    it("is one tab stop, resting on the newest message", () => {
      renderConversation();
      expect(row("m5")).toHaveAttribute("tabindex", "0");
      expect(row("m4")).toHaveAttribute("tabindex", "-1");
      // The hidden toolbars of other messages are out of the tab order.
      const replies = screen.getAllByRole("button", { name: "Reply in thread" });
      const tabbable = replies.filter((b) => b.tabIndex >= 0);
      expect(tabbable).toHaveLength(1);
      expect(row("m5")).toContainElement(tabbable[0]);
    });

    it("moves with the arrows and Home/End, and Enter opens the thread", () => {
      renderConversation();
      row("m5").focus();
      fireEvent.keyDown(row("m5"), { key: "ArrowUp" });
      expect(row("m4")).toHaveFocus();
      expect(row("m4")).toHaveAttribute("tabindex", "0");
      expect(row("m5")).toHaveAttribute("tabindex", "-1");

      fireEvent.keyDown(row("m4"), { key: "Home" });
      expect(row("m1")).toHaveFocus();
      fireEvent.keyDown(row("m1"), { key: "End" });
      expect(row("m5")).toHaveFocus();

      fireEvent.keyDown(row("m5"), { key: "Enter" });
      expect(openThread).toHaveBeenCalledWith("m5");
    });

    it("U marks unread from the message, and the log stops reading", async () => {
      renderConversation();
      expect(markRead).toHaveBeenLastCalledWith(5);
      row("m3").focus();
      fireEvent.keyDown(row("m3"), { key: "u" });
      expect(markUnread).toHaveBeenCalledWith(3);
      // The divider moves to where the reader asked to come back to (once
      // who the reader is has loaded, as at open).
      await waitFor(() =>
        expect(
          document.querySelector("[data-unread-divider]")?.nextElementSibling,
        ).toContainElement(row("m3")),
      );

      // Still at the bottom as a message arrives: held, not read.
      markRead.mockClear();
      act(() => setState({ messages: [...state.messages, msg(6)] }));
      expect(markRead).not.toHaveBeenCalled();
    });

    it("Alt+click marks unread too", () => {
      renderConversation();
      fireEvent.click(row("m2"), { altKey: true });
      expect(markUnread).toHaveBeenCalledWith(2);
    });

    it("Esc in the composer reads the channel to its end again", async () => {
      renderConversation();
      row("m3").focus();
      fireEvent.keyDown(row("m3"), { key: "u" });
      await waitFor(() =>
        expect(document.querySelector("[data-unread-divider]")).not.toBeNull(),
      );
      fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
      expect(readChannels).toHaveBeenCalledWith([channels[0]]);
      // Let go: the log reads as it goes again.
      scrollTo(1500);
      act(() => setState({ messages: [...state.messages, msg(6)] }));
      expect(markRead).toHaveBeenLastCalledWith(6);
    });

    it("Esc in the composer leaves a channel with nothing unread alone", () => {
      renderConversation();
      fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
      expect(readChannels).not.toHaveBeenCalled();
    });

    it("Escape on a message returns to the composer", () => {
      renderConversation();
      row("m5").focus();
      fireEvent.keyDown(row("m5"), { key: "Escape" });
      expect(screen.getByRole("textbox")).toHaveFocus();
    });

    it("↑ in the empty composer edits my last message, and Esc comes back", async () => {
      state = { ...state, messages: [msg(1), msg(2, 1), msg(3)] };
      renderConversation();
      const composer = screen.getByRole("textbox");
      // Who "me" is arrives with the auth query, and ↑ means nothing until
      // it has: press it until the edit box opens rather than sleeping one
      // tick, which a loaded machine does not always resolve the query in.
      await waitFor(() => {
        composer.focus();
        fireEvent.keyDown(composer, { key: "ArrowUp" });
        expect(
          screen.getByRole("textbox", { name: "Edit message" }),
        ).toBeInTheDocument();
      });
      const edit = screen.getByRole("textbox", { name: "Edit message" });
      expect(row("m2")).toContainElement(edit);
      expect(edit).toHaveFocus();

      fireEvent.keyDown(edit, { key: "Escape" });
      expect(screen.queryByRole("textbox", { name: "Edit message" })).toBeNull();
      expect(screen.getByRole("textbox")).toHaveFocus();
    });
  });

  describe("sending", () => {
    it("clears the box at once and sends optimistically", () => {
      renderConversation();
      const box = screen.getByRole("textbox");
      fireEvent.change(box, { target: { value: "hello" } });
      fireEvent.keyDown(box, { key: "Enter" });
      expect(send).toHaveBeenCalledWith({ body: "hello" });
      expect(box).toHaveValue("");
    });

    it("draws a first send in an empty channel, not the empty state", () => {
      state = { ...state, messages: [] };
      pending = [
        {
          ...msg(0, 1),
          id: "local-a",
          body: "first!",
          localState: "failed",
          clientId: "a",
        } as ChatMessageDto,
      ];
      renderConversation();
      expect(screen.queryByText("No messages yet")).toBeNull();
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });

    it("draws a pending send dimmed and a failed one with Retry", () => {
      pending = [
        {
          ...msg(5, 1),
          id: "local-a",
          body: "on its way",
          localState: "pending",
          clientId: "a",
        } as ChatMessageDto,
        {
          ...msg(5, 1),
          id: "local-b",
          body: "lost",
          localState: "failed",
          clientId: "b",
        } as ChatMessageDto,
      ];
      renderConversation();
      expect(document.getElementById("chat-message-local-a")).toHaveTextContent(
        "Sending…",
      );
      const failed = screen.getByRole("group", { name: "Message not sent" });
      expect(failed).toHaveTextContent("Not sent");
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(retrySend).toHaveBeenCalledWith("b");
      fireEvent.click(screen.getByRole("button", { name: "Discard" }));
      expect(discardSend).toHaveBeenCalledWith("b");
    });
  });

  it("reloads only the composer when a new draft is seeded", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const view = (draftSeed: number) => (
      <QueryClientProvider client={client}>
        <Conversation
          workspaceId="w1"
          channelId="c1"
          onOpenThread={openThread}
          draftSeed={draftSeed}
        />
      </QueryClientProvider>
    );
    const { rerender } = render(view(0));
    await waitFor(() =>
      expect(screen.getByRole("textbox")).not.toBeDisabled(),
    );
    const before = log();
    scrollTo(700);
    draftStore.set(1, "c1", "See /s/doc-1");
    rerender(view(1));
    expect(screen.getByRole("textbox")).toHaveValue("See /s/doc-1");
    // The log is the same node, where the reader left it.
    expect(log()).toBe(before);
    expect(log().scrollTop).toBe(700);
    draftStore.set(1, "c1", "");
  });

  it("offers Retry when the messages fail to load", () => {
    loadError = new Error("offline");
    renderConversation();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retryLoad).toHaveBeenCalled();
  });

  // docs/design/chat-message-links.md: a link anywhere in history lands in
  // one read, as a detached window when it does not reach the tail.
  describe("message links and the detached window", () => {
    /** The tail is 2001..2005; the window around m102 is 100..104. */
    const windowCtx = (over: Record<string, unknown> = {}) => ({
      messages: [100, 101, 102, 103, 104].map((s) => msg(s)),
      anchor: { messageId: "m102", threadRootId: null, targetSeq: 102 },
      hasOlder: true,
      hasNewer: true,
      ...over,
    });
    const row = (id: string) => document.getElementById(`chat-message-${id}`);

    beforeEach(() => {
      state = {
        messages: [2001, 2002, 2003, 2004, 2005].map((s) => msg(s)),
        hasOlder: true,
        loadingOlder: false,
      };
      channels = [channel({ lastSeq: 2005, lastReadSeq: 2005 })];
    });

    async function landInWindow(
      opts: { focusTarget?: boolean; targetKey?: string } = {},
    ) {
      fetchContext.mockResolvedValue(windowCtx());
      const view = renderConversation("m102", opts);
      await screen.findByRole("button", { name: "Load newer messages" });
      return view;
    }

    it("lands 2,000 rows back with one context read, no paging", async () => {
      await landInWindow();
      expect(fetchContext).toHaveBeenCalledTimes(1);
      expect(fetchContext).toHaveBeenCalledWith("w1", "c1", { message: "m102" });
      expect(loadOlder).not.toHaveBeenCalled();
      expect(intoView).toContain("chat-message-m102");
      expect(row("m102")?.className).toMatch(/bg-selected/);
      expect(row("m102")).toHaveAttribute("aria-current", "location");
      // The tail is not drawn; the window is, with both ways out.
      expect(row("m2005")).toBeNull();
      expect(
        screen.getByRole("button", { name: "Load older messages" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Jump to latest" }),
      ).toBeInTheDocument();
    });

    it("shows Loading, not the tail, while the read is out", () => {
      fetchContext.mockReturnValue(new Promise(() => {}));
      renderConversation("m102");
      expect(screen.getByText("Loading messages…")).toBeInTheDocument();
      expect(row("m2005")).toBeNull();
      expect(markRead).not.toHaveBeenCalled();
    });

    it("focuses the target after an in-app activation, not on a cold load", async () => {
      await landInWindow({ focusTarget: false });
      expect(row("m102")).not.toHaveFocus();
    });

    it("focuses the target when the link was followed in the app", async () => {
      await landInWindow({ focusTarget: true });
      await waitFor(() => expect(row("m102")).toHaveFocus());
    });

    it("never marks read while detached, even at the window's bottom", async () => {
      await landInWindow();
      scrollTo(1500);
      document.dispatchEvent(new Event("visibilitychange"));
      expect(markRead).not.toHaveBeenCalled();
    });

    it("Load newer that reaches the end joins the tail, and only then reads", async () => {
      await landInWindow();
      scrollTo(1500);
      fetchMessages.mockResolvedValue([105, 106].map((s) => msg(s)));
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Load newer messages" }),
        );
      });
      expect(fetchMessages).toHaveBeenCalledWith("w1", "c1", { after: 104 });
      // A short page reached the end: the window folded into the tail.
      expect(
        client.getQueryData<ChatMessageDto[]>(["chat", "window", "c1"]),
      ).toBeUndefined();
      expect(
        client
          .getQueryData<ChatMessageDto[]>(["chat", "messages", "c1"])
          ?.map((m) => m.seq),
      ).toEqual([100, 101, 102, 103, 104, 105, 106]);
      expect(row("m2005")).toBeInTheDocument();
      await waitFor(() => expect(markRead).toHaveBeenCalledWith(2005));
    });

    it("a new message grows the tail and the pill, not the window", async () => {
      await landInWindow();
      act(() =>
        setState({ messages: [...state.messages, msg(2006), msg(2007, 1)] }),
      );
      // m2007 is mine: not counted.
      expect(
        screen.getByRole("button", { name: "1 new message" }),
      ).toBeInTheDocument();
      expect(row("m2006")).toBeNull();
      expect(markRead).not.toHaveBeenCalled();
    });

    it("Jump to latest drops the window and the link", async () => {
      await landInWindow();
      fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));
      expect(leaveTarget).toHaveBeenCalled();
      expect(row("m102")).toBeNull();
      expect(row("m2005")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Load newer messages" }),
      ).toBeNull();
    });

    it("a send while detached returns to the tail first", async () => {
      await landInWindow();
      const box = screen.getByRole("textbox");
      fireEvent.change(box, { target: { value: "hi" } });
      fireEvent.keyDown(box, { key: "Enter" });
      expect(send).toHaveBeenCalledWith({ body: "hi" });
      expect(row("m102")).toBeNull();
      expect(row("m2005")).toBeInTheDocument();
      expect(leaveTarget).toHaveBeenCalled();
    });

    it("a window that meets the tail is folded in, not kept", async () => {
      fetchContext.mockResolvedValue(
        windowCtx({
          messages: [1999, 2000, 2001, 2002].map((s) => msg(s)),
          anchor: { messageId: "m2000", threadRootId: null, targetSeq: 2000 },
        }),
      );
      renderConversation("m2000");
      await waitFor(() =>
        expect(
          client
            .getQueryData<ChatMessageDto[]>(["chat", "messages", "c1"])
            ?.map((m) => m.seq),
        ).toEqual([1999, 2000, 2001, 2002]),
      );
      expect(
        client.getQueryData(["chat", "window", "c1"]),
      ).toBeUndefined();
      // The tail now starts at 1999, and there is more before it: Load older
      // must stay.
      expect(channelExhausted).toHaveBeenCalledWith("c1", false);
    });

    it("a folded window that reaches the first message ends Load older", async () => {
      fetchContext.mockResolvedValue(
        windowCtx({
          messages: [1, 2, 2001, 2002].map((s) => msg(s)),
          anchor: { messageId: "m2", threadRootId: null, targetSeq: 2 },
          hasOlder: false,
        }),
      );
      renderConversation("m2");
      await waitFor(() =>
        expect(channelExhausted).toHaveBeenCalledWith("c1", true),
      );
      expect(channelExhausted).not.toHaveBeenCalledWith("c1", false);
    });

    it("a window folded in by Load newer keeps Load older", async () => {
      await landInWindow();
      fetchMessages.mockResolvedValue([105, 106].map((s) => msg(s)));
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Load newer messages" }),
        );
      });
      expect(channelExhausted).toHaveBeenCalledWith("c1", false);
    });

    it("lands in a window even when the tail failed to load", async () => {
      loadError = new Error("offline");
      state = { ...state, messages: [] };
      await landInWindow();
      expect(row("m102")).toHaveAttribute("aria-current", "location");
      expect(screen.queryByRole("alert")).toBeNull();
      // The way back to the tail, where its error and Retry wait.
      expect(
        screen.getByRole("button", { name: "Jump to latest" }),
      ).toBeInTheDocument();
    });

    it("a link to a thread-only reply opens its thread at that reply", async () => {
      fetchContext.mockResolvedValue(
        windowCtx({
          anchor: { messageId: "m102", threadRootId: "m102", targetSeq: 150 },
        }),
      );
      renderConversation("r150");
      await waitFor(() =>
        expect(openThreadAt).toHaveBeenCalledWith("m102", "r150", 150),
      );
    });

    it("an unknown message lands on the tail", async () => {
      fetchContext.mockResolvedValue(null);
      renderConversation("gone");
      await waitFor(() => expect(row("m2005")).toBeInTheDocument());
      expect(screen.queryByText("Loading messages…")).toBeNull();
    });

    it("following the same link again lands again", async () => {
      const view = await landInWindow({ targetKey: "a" });
      expect(fetchContext).toHaveBeenCalledTimes(1);
      view.navigate("m102", { targetKey: "b" });
      // Already in the window: no second read, but a fresh landing.
      await waitFor(() =>
        expect(row("m102")).toHaveAttribute("aria-current", "location"),
      );
      expect(fetchContext).toHaveBeenCalledTimes(1);
    });
  });

  describe("jump to date", () => {
    const openDayMenu = () => {
      const trigger = screen.getAllByRole("button", {
        name: /^Jump to date, from /,
      })[0];
      for (const type of ["pointerdown", "pointerup", "click"]) {
        fireEvent(
          trigger,
          new PointerEvent(type, { bubbles: true, cancelable: true, button: 0 }),
        );
      }
    };

    it("each day divider is a menu button", () => {
      renderConversation();
      const trigger = screen.getAllByRole("button", {
        name: /^Jump to date, from /,
      })[0];
      expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    });

    it("a preset asks for local midnight and lands without a flash", async () => {
      // A tail far past the day asked for, so the day opens detached.
      state = { ...state, messages: [2001, 2002].map((s) => msg(s)) };
      fetchContext.mockResolvedValue({
        messages: [100, 101, 102].map((s) => msg(s)),
        anchor: { messageId: "m100", threadRootId: null, targetSeq: null },
        hasOlder: true,
        hasNewer: true,
      });
      renderConversation();
      openDayMenu();
      fireEvent.click(await screen.findByRole("menuitem", { name: "Yesterday" }));
      await screen.findByRole("button", { name: "Load newer messages" });
      const [, , opts] = fetchContext.mock.calls[0] as [
        string,
        string,
        { at: Date },
      ];
      const midnight = new Date();
      midnight.setDate(midnight.getDate() - 1);
      midnight.setHours(0, 0, 0, 0);
      expect(opts.at.getTime()).toBe(midnight.getTime());
      expect(
        document.getElementById("chat-message-m100")?.className,
      ).not.toMatch(/bg-selected/);
      await waitFor(() =>
        expect(document.getElementById("chat-message-m100")).toHaveFocus(),
      );
    });

    it("lands on the day even if the tail fails while the read is out", async () => {
      state = { ...state, messages: [2001, 2002].map((s) => msg(s)) };
      let answer: (v: unknown) => void = () => {};
      fetchContext.mockReturnValue(new Promise((r) => (answer = r)));
      renderConversation();
      openDayMenu();
      fireEvent.click(await screen.findByRole("menuitem", { name: "Yesterday" }));
      act(() => {
        loadError = new Error("offline");
        setState({ messages: [] });
      });
      await act(async () =>
        answer({
          messages: [100, 101, 102].map((s) => msg(s)),
          anchor: { messageId: "m100", threadRootId: null, targetSeq: null },
          hasOlder: true,
          hasNewer: true,
        }),
      );
      await waitFor(() =>
        expect(document.getElementById("chat-message-m100")).toHaveFocus(),
      );
    });

    it("past the last message it returns to the tail and says so", async () => {
      fetchContext.mockResolvedValue({
        messages: [1, 2, 3, 4, 5].map((s) => msg(s)),
        anchor: null,
        hasOlder: false,
        hasNewer: false,
      });
      renderConversation();
      openDayMenu();
      fireEvent.click(await screen.findByRole("menuitem", { name: "Today" }));
      await waitFor(() =>
        expect(
          Array.from(document.querySelectorAll("[aria-live=polite]")).some(
            (r) => /No messages since .*Showing the latest\./.test(r.textContent ?? ""),
          ),
        ).toBe(true),
      );
      expect(screen.queryByRole("button", { name: "Load newer messages" })).toBeNull();
    });
  });

  describe("the start of history", () => {
    it("introduces an empty channel and offers the host's actions", async () => {
      state = { messages: [], hasOlder: false, loadingOlder: false };
      channels = [channel({ topic: "Planning for Q4" })];
      const onAddPeople = vi.fn();
      const onEditTopic = vi.fn();
      render(
        <QueryClientProvider client={new QueryClient()}>
          <Conversation
            workspaceId="w1"
            channelId="c1"
            onOpenThread={openThread}
            onAddPeople={onAddPeople}
            onEditTopic={onEditTopic}
          />
        </QueryClientProvider>,
      );
      expect(
        screen.getByText("This is the very beginning of the #general channel."),
      ).toBeInTheDocument();
      expect(screen.getByText("Planning for Q4")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Add people" }));
      fireEvent.click(screen.getByRole("button", { name: "Edit topic" }));
      expect(onAddPeople).toHaveBeenCalled();
      expect(onEditTopic).toHaveBeenCalled();
    });

    // A first visit to a new workspace's #general: the ways forward, until
    // someone says something.
    it("offers the ways forward in an empty default channel only", () => {
      const ui = (
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter>
            <Conversation
              workspaceId="w1"
              channelId="c1"
              onOpenThread={openThread}
              inviteHref="/w/team/settings#members"
              documentsHref="/w/team/documents"
            />
          </MemoryRouter>
        </QueryClientProvider>
      );
      state = { messages: [], hasOlder: false, loadingOlder: false };
      channels = [channel({ isDefault: true })];
      const view = render(ui);
      expect(
        screen.getByRole("link", { name: "Go to Documents" }),
      ).toHaveAttribute("href", "/w/team/documents");
      expect(
        screen.getByRole("link", { name: "Invite people" }),
      ).toHaveAttribute("href", "/w/team/settings#members");
      view.unmount();

      // The intro still heads a short log, in its ordinary form.
      state = { messages: [msg(1)], hasOlder: false, loadingOlder: false };
      render(ui);
      expect(document.querySelector("[data-channel-intro]")).not.toBeNull();
      expect(screen.queryByRole("link", { name: "Go to Documents" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Invite people" })).toBeNull();
    });

    it("sits above the oldest message once nothing older is left", () => {
      state = { ...state, hasOlder: false };
      renderConversation();
      const intro = document.querySelector("[data-channel-intro]");
      expect(intro).not.toBeNull();
      // Text only without the host's actions (the editor panel).
      expect(screen.queryByRole("button", { name: "Add people" })).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Load older messages" }),
      ).toBeNull();
    });

    it("is not drawn while older history is still to load", () => {
      renderConversation();
      expect(document.querySelector("[data-channel-intro]")).toBeNull();
    });

    it("greets a DM by the other person", async () => {
      state = { messages: [], hasOlder: false, loadingOlder: false };
      channels = [
        channel({
          kind: "dm",
          name: null,
          members: [
            { id: 1, username: "me", photo: null },
            { id: 2, username: "minji", photo: null },
          ],
        }),
      ];
      renderConversation();
      expect(
        await screen.findByText(/very beginning of your conversation with minji\./),
      ).toBeInTheDocument();
    });
  });

  describe("the day in view", () => {
    const chip = () =>
      document.querySelector('[aria-hidden="true"] [aria-label^="Jump to date"]');

    it("keeps the day over the log once its divider scrolls away", () => {
      renderConversation();
      scrollTo(300);
      expect(chip()).toBeNull();

      dayDividerBottom = -20;
      scrollTo(400);
      expect(chip()).not.toBeNull();
      // Out of the tab order: the log's own divider is the keyboard's.
      expect(chip()).toHaveAttribute("tabindex", "-1");

      dayDividerBottom = 40;
      scrollTo(0);
      expect(chip()).toBeNull();
    });
  });

  describe("reading in older history", () => {
    interface FakeObserver {
      cb: IntersectionObserverCallback;
      el?: Element;
    }
    let observers: FakeObserver[] = [];
    const saved = globalThis.IntersectionObserver;
    beforeEach(() => {
      observers = [];
      globalThis.IntersectionObserver = class {
        el?: Element;
        constructor(public cb: IntersectionObserverCallback) {
          observers.push(this);
        }
        observe(el: Element) {
          this.el = el;
        }
        disconnect() {}
        unobserve() {}
        takeRecords() {
          return [];
        }
      } as unknown as typeof IntersectionObserver;
    });
    afterAll(() => {
      globalThis.IntersectionObserver = saved;
    });
    const nearTop = async () => {
      const io = observers.at(-1)!;
      await act(async () => {
        io.cb(
          [{ isIntersecting: true, target: io.el } as IntersectionObserverEntry],
          io as unknown as IntersectionObserver,
        );
      });
    };

    it("reads the page before once the top comes near", async () => {
      loadOlder.mockResolvedValue(true);
      renderConversation();
      await act(async () => {});
      expect(observers.length).toBeGreaterThan(0);
      expect(observers.at(-1)?.el).toBe(
        screen.getByRole("button", { name: "Load older messages" })
          .parentElement,
      );
      await nearTop();
      expect(loadOlder).toHaveBeenCalledTimes(1);
    });

    it("stops after a failure until Load older is used", async () => {
      loadOlder.mockRejectedValueOnce(new Error("offline"));
      renderConversation();
      await act(async () => {});
      await nearTop();
      const before = observers.length;
      await act(async () => {});
      // No new observer, so no new automatic read.
      expect(observers.length).toBe(before);

      loadOlder.mockResolvedValue(true);
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Load older messages" }),
        );
      });
      expect(observers.length).toBeGreaterThan(before);
    });

    it("↑ on the oldest loaded message reads the page before", async () => {
      loadOlder.mockResolvedValue(true);
      renderConversation();
      const first = document.querySelector<HTMLElement>('[data-message-row="m1"]')!;
      first.focus();
      fireEvent.keyDown(first, { key: "ArrowUp" });
      expect(loadOlder).toHaveBeenCalledTimes(1);
      await act(async () => {});
    });

    it("↑ elsewhere only moves", () => {
      renderConversation();
      const row = document.querySelector<HTMLElement>('[data-message-row="m3"]')!;
      row.focus();
      fireEvent.keyDown(row, { key: "ArrowUp" });
      expect(loadOlder).not.toHaveBeenCalled();
    });
  });

  // docs/design/chat-message-links.md, Rollout step 4.
  describe("opening at the first unread", () => {
    beforeEach(() => {
      state = {
        messages: [2001, 2002, 2003, 2004, 2005].map((s) => msg(s)),
        hasOlder: true,
        loadingOlder: false,
      };
    });

    it("reads around the first unread when more is unread than a page", async () => {
      channels = [channel({ lastSeq: 2005, lastReadSeq: 1000 })];
      fetchContext.mockResolvedValue({
        messages: [999, 1000, 1001, 1002].map((s) => msg(s)),
        anchor: { messageId: "m1001", threadRootId: null, targetSeq: null },
        hasOlder: true,
        hasNewer: true,
      });
      renderConversation();
      expect(screen.getByText("Loading messages…")).toBeInTheDocument();
      expect(fetchContext).toHaveBeenCalledWith("w1", "c1", { around: 1001 });

      // A window: the divider above the first unread, the tail out of view,
      // nothing marked read, and the way back to the present.
      await screen.findByRole("button", { name: "Load newer messages" });
      const sep = await waitFor(() => {
        const el = document.querySelector("[data-unread-divider]");
        expect(el).not.toBeNull();
        return el!;
      });
      expect(sep.nextElementSibling?.id).toBe("chat-message-m1001");
      expect(document.getElementById("chat-message-m2005")).toBeNull();
      expect(markRead).not.toHaveBeenCalled();
      expect(
        screen.getByRole("button", { name: "Jump to latest" }),
      ).toBeInTheDocument();
      // An open, not an activation: the composer keeps focus.
      expect(document.getElementById("chat-message-m1001")).not.toHaveFocus();
    });

    it("a read that meets the tail folds in and opens at the divider", async () => {
      // 60 seqs unread, mostly thread replies: the channel flow fits.
      channels = [channel({ lastSeq: 2005, lastReadSeq: 1945 })];
      fetchContext.mockResolvedValue({
        messages: [1999, 2000, 2001, 2002].map((s) => msg(s)),
        anchor: { messageId: "m1999", threadRootId: null, targetSeq: null },
        hasOlder: true,
        hasNewer: false,
      });
      dividerTop = -700;
      renderConversation();
      await waitFor(() =>
        expect(document.querySelector("[data-unread-divider]")).not.toBeNull(),
      );
      expect(
        screen.queryByRole("button", { name: "Load newer messages" }),
      ).toBeNull();
      expect(document.getElementById("chat-message-m2005")).not.toBeNull();
      await waitFor(() => expect(log().scrollTop).toBe(2000 - 700 - 8));
      expect(markRead).not.toHaveBeenCalled();
      // Everything below the divider is new. (The stand-in tail ignores the
      // splice, so the divider sits on its first row, m2001.)
      expect(
        await screen.findByRole("button", { name: /5 new messages/ }),
      ).toBeInTheDocument();
    });

    it("opens on the tail as before when the unread fits a page", async () => {
      channels = [channel({ lastSeq: 2005, lastReadSeq: 2003 })];
      renderConversation();
      await act(async () => {});
      expect(fetchContext).not.toHaveBeenCalled();
    });

    it("opens on the tail when the loaded tail already reaches it", async () => {
      channels = [channel({ lastSeq: 2005, lastReadSeq: 1000 })];
      state = { ...state, hasOlder: false };
      renderConversation();
      await act(async () => {});
      expect(fetchContext).not.toHaveBeenCalled();
    });

    it("a link wins over the unread", () => {
      channels = [channel({ lastSeq: 2005, lastReadSeq: 1000 })];
      fetchContext.mockReturnValue(new Promise(() => {}));
      renderConversation("m102");
      expect(fetchContext).toHaveBeenCalledTimes(1);
      expect(fetchContext).toHaveBeenCalledWith("w1", "c1", { message: "m102" });
    });
  });
});
