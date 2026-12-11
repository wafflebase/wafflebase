import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import type { ChannelSummary } from "@/api/chat";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  broadcastConfirmCopy,
  broadcastOptions,
  broadcastsInBody,
  matchesBroadcast,
  tokenizeBroadcasts,
} from "@/components/chat/broadcast";
import { chatKeys } from "@/components/chat/chat-cache";
import { readyConnectionId } from "@/components/chat/chat-live-stream";
import { Composer } from "@/components/chat/composer";
import { mapOutsideCode } from "@/components/chat/markdown-keys";
import { MentionListbox } from "@/components/chat/mention-listbox";
import { PresenceMark, PresenceText } from "@/components/chat/presence-mark";
import {
  useComposerBroadcast,
  type ComposerBroadcast,
} from "@/components/chat/use-broadcast";
import {
  HEARTBEAT_MS,
  HIDDEN_GRACE_MS,
  IDLE_MS,
  PresenceReporter,
  documentIdOfPath,
  setPresenceConnection,
  usePresenceReporter,
  type ReporterEnv,
} from "@/components/chat/use-presence-reporter";
import {
  __resetPresenceStore,
  applyPresenceEvent,
  parseStreamPresence,
  resetPresence,
} from "@/components/chat/use-presence";
import {
  TYPING_EXPIRY_MS,
  __resetTypingStore,
  applyTypingEvent,
  clearTypist,
  parseStreamTyping,
  typingCopy,
  useTypers,
} from "@/components/chat/use-typing";
import { throwIfBroadcastLimited } from "@/api/chat-live";

const fetchPresenceSpy = vi.fn();
const putPresenceSpy = vi.fn();
vi.mock("@/api/chat-live", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/chat-live")>();
  return {
    ...actual,
    fetchPresence: (w: string) => fetchPresenceSpy(w),
    putPresence: (...args: unknown[]) => putPresenceSpy(...args),
    postTyping: vi.fn().mockResolvedValue(true),
  };
});

/*
 * docs/design/chat-presence.md § Testing, frontend: the reporter's state
 * machine, typing expiry and copy, broadcast tokenization and confirmation,
 * and the presence mark's words.
 */

describe("broadcast tokens", () => {
  it("tokenizes a typed @channel / @here, word-bounded, only where allowed", () => {
    expect(tokenizeBroadcasts("@channel ship it", ["channel", "here"])).toBe(
      "@[channel](!channel) ship it",
    );
    expect(tokenizeBroadcasts("hey @here!", ["channel", "here"])).toBe(
      "hey @[here](!here)!",
    );
    expect(
      tokenizeBroadcasts("me@here.com @channels @here-ish", ["channel", "here"]),
    ).toBe("me@here.com @channels @here-ish");
    expect(tokenizeBroadcasts("@channel", [])).toBe("@channel");
    expect(tokenizeBroadcasts("@[channel](!channel)", ["channel"])).toBe(
      "@[channel](!channel)",
    );
  });

  it("leaves a typed @channel inside code as text", () => {
    const tokenize = (text: string) =>
      mapOutsideCode(text, (segment) =>
        tokenizeBroadcasts(segment, ["channel", "here"]),
      );
    expect(tokenize("`@channel` vs @here")).toBe(
      "`@channel` vs @[here](!here)",
    );
    expect(tokenize("```\n@channel\n```")).toBe("```\n@channel\n```");
  });

  it("finds the broadcasts in a body", () => {
    expect([...broadcastsInBody("@[here](!here) @[kim](7)")]).toEqual(["here"]);
  });

  it("matches @channel by its aliases and says #general reaches everyone", () => {
    const [channel, here] = broadcastOptions(true);
    expect(matchesBroadcast(channel, "every")).toBe(true);
    expect(matchesBroadcast(channel, "al")).toBe(true);
    expect(matchesBroadcast(here, "every")).toBe(false);
    expect(channel.description).toBe("Notify everyone in the workspace");
    expect(broadcastOptions(false)[0].description).toBe(
      "Notify everyone in this channel",
    );
  });

  it("puts the count in the confirmation's title", () => {
    expect(broadcastConfirmCopy("channel", 42, "q4-planning")).toEqual({
      title: "Notify 42 people in #q4-planning?",
      description:
        "@channel notifies everyone in this channel, including people who are away.",
      action: "Notify 42 people",
    });
    expect(broadcastConfirmCopy("here", 5, "x").description).toBe(
      "@here notifies the 5 people active now.",
    );
  });

  it("reads the server's sentence for a broadcast over the rate", async () => {
    const res = new Response(
      JSON.stringify({
        statusCode: 429,
        code: "broadcast_rate_limited",
        message: "You've notified #x twice in 10 minutes.",
      }),
      { status: 429 },
    );
    await expect(throwIfBroadcastLimited(res)).rejects.toMatchObject({
      status: 429,
      message: "You've notified #x twice in 10 minutes.",
    });
    await expect(
      throwIfBroadcastLimited(new Response("{}", { status: 429 })),
    ).resolves.toBeUndefined();
  });
});

describe("Composer broadcasts", () => {
  const members = [{ userId: "2", username: "minji" }];
  const box = () => screen.getByRole("combobox", { name: /message/i });
  const broadcast = (count: number): ComposerBroadcast => ({
    options: broadcastOptions(false),
    channelName: "q4-planning",
    audience: vi.fn().mockResolvedValue(count),
  });

  afterEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it("tokenizes a typed @channel and sends below six people without asking", async () => {
    const onSend = vi.fn();
    render(
      <Composer
        channelId="c1"
        onSend={onSend}
        members={members}
        broadcast={broadcast(5)}
      />,
    );
    fireEvent.change(box(), { target: { value: "@channel standup" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith("@[channel](!channel) standup"),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("leaves @channel as text where broadcasts are not allowed", () => {
    const onSend = vi.fn();
    render(<Composer channelId="c1" onSend={onSend} members={members} />);
    fireEvent.change(box(), { target: { value: "@channel standup" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("@channel standup");
  });

  it("asks before notifying six or more, and Cancel keeps the draft", async () => {
    const onSend = vi.fn();
    render(
      <Composer
        channelId="c1"
        onSend={onSend}
        members={members}
        broadcast={broadcast(6)}
      />,
    );
    fireEvent.change(box(), { target: { value: "@channel ship" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Notify 6 people in #q4-planning?");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onSend).not.toHaveBeenCalled();
    expect(box()).toHaveValue("@channel ship");

    fireEvent.keyDown(box(), { key: "Enter" });
    fireEvent.click(
      await screen.findByRole("button", { name: "Notify 6 people" }),
    );
    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith("@[channel](!channel) ship"),
    );
  });

  it("offers broadcast rows first, named with their description", () => {
    render(
      <MentionListbox
        id="m"
        optionId={(i) => `m-${i}`}
        open
        activeIndex={0}
        onPick={vi.fn()}
        broadcasts={broadcastOptions(false)}
        members={[{ userId: "2", username: "minji" }]}
      />,
    );
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("channel, Notify everyone in this channel");
    expect(options[1]).toHaveTextContent("here, Notify active members");
    expect(options[2]).toHaveTextContent("minji");
  });

  it("signals typing on the person's edits, IME included, never for a draft", () => {
    window.sessionStorage.clear();
    const onType = vi.fn();
    render(
      <Composer
        channelId="c1"
        onSend={vi.fn()}
        members={members}
        onType={onType}
      />,
    );
    expect(onType).not.toHaveBeenCalled();
    fireEvent.compositionStart(box());
    fireEvent.change(box(), { target: { value: "안" } });
    expect(onType).toHaveBeenLastCalledWith("안");
  });
});

describe("PresenceReporter", () => {
  /** Let an in-flight report settle: reports go one at a time. */
  async function settle() {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  }

  function env(start = 0) {
    let now = start;
    let visible = true;
    const timers: { at: number; fn: () => void; id: number }[] = [];
    let nextId = 1;
    const send = vi.fn<ReporterEnv["send"]>().mockResolvedValue(true);
    const e: ReporterEnv = {
      now: () => now,
      visible: () => visible,
      setTimeout: (fn, ms) => {
        const id = nextId++;
        timers.push({ at: now + ms, fn, id });
        return id;
      },
      clearTimeout: (h) => {
        const i = timers.findIndex((t) => t.id === h);
        if (i >= 0) timers.splice(i, 1);
      },
      send,
    };
    const advance = (ms: number) => {
      const until = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > until) break;
        timers.shift();
        now = next.at;
        next.fn();
      }
      now = until;
    };
    return {
      env: e,
      send,
      advance,
      hide: () => (visible = false),
      show: () => (visible = true),
    };
  }

  it("goes away only after the hidden grace, and back at once", async () => {
    const t = env();
    const r = new PresenceReporter(t.env);
    r.setConnection("conn");
    await settle();
    expect(t.send).toHaveBeenLastCalledWith("conn", "active", null);
    t.hide();
    r.visibilityChanged();
    t.advance(HIDDEN_GRACE_MS - 1);
    expect(r.current()).toBe("active");
    t.advance(1);
    expect(r.current()).toBe("away");
    await settle();
    expect(t.send).toHaveBeenLastCalledWith("conn", "away", null);
    t.show();
    r.visibilityChanged();
    expect(r.current()).toBe("active");
    await settle();
    expect(t.send).toHaveBeenLastCalledWith("conn", "active", null);
  });

  it("goes away after ten idle minutes while visible; input returns it", () => {
    const t = env();
    const r = new PresenceReporter(t.env);
    t.advance(IDLE_MS);
    expect(r.current()).toBe("away");
    r.input();
    expect(r.current()).toBe("active");
  });

  it("heartbeats every 45 s and stops for a connection the server lost", async () => {
    const t = env();
    const r = new PresenceReporter(t.env);
    r.setConnection("conn");
    await settle();
    expect(t.send).toHaveBeenCalledTimes(1);
    t.advance(HEARTBEAT_MS);
    await settle();
    expect(t.send).toHaveBeenCalledTimes(2);
    t.send.mockResolvedValueOnce(false);
    t.advance(HEARTBEAT_MS);
    await Promise.resolve();
    await Promise.resolve();
    t.advance(HEARTBEAT_MS * 3);
    await settle();
    expect(t.send).toHaveBeenCalledTimes(3);
  });

  it("carries the document, reporting a move at once and on each heartbeat", async () => {
    const t = env();
    const r = new PresenceReporter(t.env);
    r.setDocument("doc-1");
    await settle();
    expect(t.send).not.toHaveBeenCalled();
    r.setConnection("conn");
    await settle();
    expect(t.send).toHaveBeenLastCalledWith("conn", "active", "doc-1");
    t.advance(HEARTBEAT_MS / 2);
    r.setDocument("doc-2");
    await settle();
    expect(t.send).toHaveBeenCalledTimes(2);
    await settle();
    expect(t.send).toHaveBeenLastCalledWith("conn", "active", "doc-2");
    r.setDocument("doc-2");
    await settle();
    expect(t.send).toHaveBeenCalledTimes(2);
    // The move restarted the heartbeat.
    t.advance(HEARTBEAT_MS - 1);
    await settle();
    expect(t.send).toHaveBeenCalledTimes(2);
    t.advance(1);
    await settle();
    expect(t.send).toHaveBeenLastCalledWith("conn", "active", "doc-2");
    r.setDocument(null);
    await settle();
    expect(t.send).toHaveBeenLastCalledWith("conn", "active", null);
  });

  it("sends one report at a time, then the latest", async () => {
    const t = env();
    let release: (known: boolean) => void = () => {};
    t.send.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (release = resolve)),
    );
    const r = new PresenceReporter(t.env);
    r.setConnection("conn");
    r.setDocument("doc-1");
    r.setDocument("doc-2");
    await settle();
    // The first is still in flight: the two moves wait behind it as one.
    expect(t.send).toHaveBeenCalledTimes(1);
    release(true);
    await settle();
    expect(t.send).toHaveBeenCalledTimes(2);
    expect(t.send).toHaveBeenLastCalledWith("conn", "active", "doc-2");
  });

  it("reads the document from every editor and viewer route", () => {
    const id = "0B6C1F7E-1111-4222-8333-944445555666";
    for (const letter of ["s", "d", "p", "n", "b", "f"]) {
      expect(documentIdOfPath(`/${letter}/${id}`)).toBe(id.toLowerCase());
    }
    expect(documentIdOfPath("/w/ws1/documents")).toBeNull();
    expect(documentIdOfPath("/w/ws1/chat/c1")).toBeNull();
    expect(documentIdOfPath(`/shared/${id}`)).toBeNull();
  });

  it("reports the route's document when the route changes", async () => {
    const doc = "0b6c1f7e-1111-4222-8333-944445555666";
    putPresenceSpy.mockResolvedValue(true);
    let go: (to: string) => void = () => {};
    function Host() {
      usePresenceReporter(true);
      go = useNavigate();
      return null;
    }
    const view = render(
      <MemoryRouter initialEntries={["/w/ws1/documents"]}>
        <Host />
      </MemoryRouter>,
    );
    try {
      act(() => setPresenceConnection("conn"));
      await settle();
      expect(putPresenceSpy).toHaveBeenLastCalledWith("conn", "active", null);
      act(() => go(`/d/${doc}`));
      await settle();
      expect(putPresenceSpy).toHaveBeenLastCalledWith("conn", "active", doc);
      act(() => go("/w/ws1/chat"));
      await settle();
      expect(putPresenceSpy).toHaveBeenLastCalledWith("conn", "active", null);
    } finally {
      view.unmount();
    }
  });

  it("reports the document of a tab that opens on one", () => {
    const doc = "0b6c1f7e-1111-4222-8333-944445555666";
    putPresenceSpy.mockClear();
    putPresenceSpy.mockResolvedValue(true);
    function Host() {
      usePresenceReporter(true);
      return null;
    }
    const view = render(
      <MemoryRouter initialEntries={[`/s/${doc}`]}>
        <Host />
      </MemoryRouter>,
    );
    try {
      // The route is known before the stream names the connection: the
      // first report already carries the document.
      expect(putPresenceSpy).not.toHaveBeenCalled();
      act(() => setPresenceConnection("conn"));
      expect(putPresenceSpy).toHaveBeenCalledTimes(1);
      expect(putPresenceSpy).toHaveBeenLastCalledWith("conn", "active", doc);
    } finally {
      view.unmount();
    }
  });

  it("sends nothing without a connection (an older backend's ready {})", () => {
    const t = env();
    const r = new PresenceReporter(t.env);
    r.setConnection(null);
    t.advance(HEARTBEAT_MS * 2);
    expect(t.send).not.toHaveBeenCalled();
    expect(readyConnectionId("{}")).toBeNull();
    expect(readyConnectionId('{"connectionId":"abc"}')).toBe("abc");
  });
});

describe("typing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetTypingStore();
  });
  afterEach(() => vi.useRealTimers());

  function Typers({ thread }: { thread: string | null }) {
    const ids = useTypers("c1", thread);
    return <span data-testid="typers">{ids.join(",")}</span>;
  }

  it("expires a typist after six seconds and clears on their message", () => {
    render(
      <>
        <Typers thread={null} />
      </>,
    );
    act(() =>
      applyTypingEvent({
        workspaceId: "w",
        channelId: "c1",
        threadRootId: null,
        userId: 4,
      }),
    );
    expect(screen.getByTestId("typers")).toHaveTextContent("4");
    act(() => vi.advanceTimersByTime(TYPING_EXPIRY_MS));
    expect(screen.getByTestId("typers")).toHaveTextContent("");

    act(() =>
      applyTypingEvent({
        workspaceId: "w",
        channelId: "c1",
        threadRootId: null,
        userId: 5,
      }),
    );
    act(() => clearTypist("c1", null, 5));
    expect(screen.getByTestId("typers")).toHaveTextContent("");
  });

  it("keeps a thread's typist out of the channel's line", () => {
    render(<Typers thread={null} />);
    act(() =>
      applyTypingEvent({
        workspaceId: "w",
        channelId: "c1",
        threadRootId: "root",
        userId: 4,
      }),
    );
    expect(screen.getByTestId("typers")).toHaveTextContent("");
  });

  it("words one, two and several typists", () => {
    expect(typingCopy([])).toBeNull();
    expect(typingCopy(["Minji"])).toBe("Minji is typing…");
    expect(typingCopy(["Minji", "Joon"])).toBe("Minji and Joon are typing…");
    expect(typingCopy(["a", "b", "c"])).toBe("Several people are typing…");
  });

  it("parses typing and presence frames and rejects malformed ones", () => {
    expect(
      parseStreamTyping(
        JSON.stringify({
          workspaceId: "w",
          channelId: "c",
          threadRootId: null,
          userId: 1,
        }),
      ),
    ).toEqual({ workspaceId: "w", channelId: "c", threadRootId: null, userId: 1 });
    expect(parseStreamTyping('{"channelId":"c"}')).toBeNull();
    expect(parseStreamPresence('{"userId":1,"state":"away"}')).toEqual({
      userId: 1,
      state: "away",
    });
    expect(parseStreamPresence('{"userId":1,"state":"busy"}')).toBeNull();
  });
});

describe("PresenceMark", () => {
  beforeEach(() => {
    __resetPresenceStore();
    fetchPresenceSpy.mockReset();
  });

  it("shows nothing while the snapshot loads, then a shape per state", async () => {
    let resolve: (v: unknown) => void = () => {};
    fetchPresenceSpy.mockReturnValue(new Promise((r) => (resolve = r)));
    const { container } = render(
      <span>
        minji
        <PresenceMark workspaceId="w" userId={2} />
        <PresenceText workspaceId="w" userId={2} />
      </span>,
    );
    expect(container.querySelector("[data-presence]")).toBeNull();
    await act(async () => resolve([{ userId: 2, state: "active" }]));
    const mark = container.querySelector("[data-presence]")!;
    expect(mark).toHaveAttribute("data-presence", "active");
    expect(mark).toHaveAttribute("aria-hidden");
    expect(container).toHaveTextContent("minji, active");

    act(() => applyPresenceEvent({ userId: 2, state: "away" }));
    expect(container.querySelector("[data-presence]")).toHaveAttribute(
      "data-presence",
      "away",
    );
    expect(container).toHaveTextContent("minji, away");

    act(() => applyPresenceEvent({ userId: 2, state: "offline" }));
    expect(container.querySelector("[data-presence]")).toBeNull();
    expect(container).toHaveTextContent(/^minji$/);
  });

  it("never marks a bot, and forgets everything on a reconnect", async () => {
    fetchPresenceSpy.mockResolvedValue([{ userId: 9, state: "active" }]);
    const { container } = render(
      <>
        <PresenceMark workspaceId="w" userId={9} kind="bot" />
        <PresenceMark workspaceId="w" userId={2} />
      </>,
    );
    await waitFor(() => expect(fetchPresenceSpy).toHaveBeenCalled());
    act(() => applyPresenceEvent({ userId: 2, state: "active" }));
    expect(container.querySelectorAll("[data-presence]")).toHaveLength(1);
    fetchPresenceSpy.mockReturnValue(new Promise(() => {}));
    act(() => resetPresence());
    expect(container.querySelectorAll("[data-presence]")).toHaveLength(0);
  });
});

describe("useComposerBroadcast", () => {
  const channel = (over: Partial<ChannelSummary> = {}) =>
    ({
      id: "c1",
      kind: "public",
      name: "q4",
      archived: false,
      isDefault: false,
      ...over,
    }) as ChannelSummary;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
  );
  const allowed = (
    c: ChannelSummary,
    opts?: { thread?: boolean; alsoInChannel?: boolean },
  ) =>
    renderHook(() => useComposerBroadcast("w", c, 1, opts), { wrapper }).result
      .current !== undefined;

  it("offers broadcasts in channels, never in a DM or an archived channel", () => {
    expect(allowed(channel())).toBe(true);
    expect(allowed(channel({ kind: "private" }))).toBe(true);
    expect(allowed(channel({ kind: "dm" }))).toBe(false);
    expect(allowed(channel({ archived: true }))).toBe(false);
  });

  it("offers them in a thread only while Also send to channel is on", () => {
    expect(allowed(channel(), { thread: true, alsoInChannel: false })).toBe(false);
    expect(allowed(channel(), { thread: true, alsoInChannel: true })).toBe(true);
  });

  describe("audience", () => {
    beforeEach(() => {
      __resetPresenceStore();
      fetchPresenceSpy.mockReset();
    });

    // Eight people besides the reader (id 1), plus a bot that never counts.
    const members = [
      { id: 1, kind: "user" },
      ...Array.from({ length: 8 }, (_, i) => ({ id: 10 + i, kind: "user" })),
      { id: 99, kind: "bot" },
    ];
    const audienceOf = (kind: "channel" | "here") => {
      // Members are cached and fresh, so only presence is fetched.
      const client = new QueryClient({
        defaultOptions: { queries: { staleTime: Infinity } },
      });
      client.setQueryData(chatKeys.members("c1"), members);
      const own = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
      const { result } = renderHook(
        () => useComposerBroadcast("w", channel(), 1),
        { wrapper: own },
      );
      return result.current!.audience(kind);
    };

    it("loads the workspace's presence when nothing on screen has", async () => {
      // No presence mark is mounted, so the store has no snapshot for "w".
      fetchPresenceSpy.mockResolvedValue([
        ...Array.from({ length: 7 }, (_, i) => ({ userId: 10 + i, state: "active" })),
        { userId: 17, state: "away" },
      ]);
      await expect(audienceOf("here")).resolves.toBe(7);
      expect(fetchPresenceSpy).toHaveBeenCalledWith("w");
      await expect(audienceOf("channel")).resolves.toBe(8);
    });

    it("cannot tell @here's audience on a backend without presence", async () => {
      fetchPresenceSpy.mockResolvedValue(null);
      await expect(audienceOf("here")).resolves.toBeNull();
    });

    it("cannot tell @here's audience when the snapshot fails", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      fetchPresenceSpy.mockRejectedValue(new Error("down"));
      await expect(audienceOf("here")).resolves.toBeNull();
    });
  });
});
