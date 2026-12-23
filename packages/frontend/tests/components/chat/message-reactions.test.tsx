import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessageDto, ChatReactionDto } from "@/api/chat";
import { chatKeys } from "@/components/chat/chat-cache";
import { MessageGroupView } from "@/components/chat/message-item";
import { resetReactionRefresh } from "@/components/chat/reaction-refresh";

vi.mock("@/components/chat/use-chat", () => ({
  useDeleteMessage: () => ({ mutate: vi.fn(), isPending: false }),
  useEditMessage: () => ({ mutate: vi.fn(), isPending: false }),
}));

type Write = (w: string, m: string, e: string) => Promise<ChatReactionDto[]>;
const addReaction = vi.fn<Write>();
const removeReaction = vi.fn<Write>();
vi.mock("@/api/chat-reactions", () => ({
  addReaction: (w: string, m: string, e: string) => addReaction(w, m, e),
  removeReaction: (w: string, m: string, e: string) => removeReaction(w, m, e),
  fetchReactions: () => Promise.resolve([]),
  fetchReactors: () => Promise.resolve([]),
  fetchEmojiRecents: () => Promise.resolve([]),
}));

// The real picker is `frimousse` over a fetched dataset; the line only
// needs to know it opened and what it picks.
vi.mock("@/components/chat/emoji-picker", () => ({
  default: ({
    onPick,
    onAddEmoji,
  }: {
    onPick: (e: string, keep: boolean) => void;
    onAddEmoji?: () => void;
  }) => (
    <div>
      <input aria-label="Search emoji" autoFocus />
      <button type="button" onClick={() => onPick("🎉", false)}>
        party popper
      </button>
      {onAddEmoji && (
        <button type="button" onClick={onAddEmoji}>
          Add emoji
        </button>
      )}
    </div>
  ),
}));

const ME = 1;
const SHIPIT = "11111111-1111-4111-8111-111111111111";
const GONE = "44444444-4444-4444-8444-444444444444";
const SHIPIT_EMOJI = {
  id: SHIPIT,
  name: "shipit",
  url: `/api/v1/workspaces/w1/images/${SHIPIT}.png`,
  createdBy: null,
  createdAt: "2026-12-01T00:00:00.000Z",
};
const thumbs = (over: Partial<ChatReactionDto> = {}): ChatReactionDto => ({
  emoji: "👍",
  count: 3,
  me: true,
  users: [
    { id: ME, username: "me", photo: null },
    { id: 2, username: "Minji", photo: null },
    { id: 3, username: "Joe", photo: null },
  ],
  ...over,
});
const msg = (over: Partial<ChatMessageDto> = {}): ChatMessageDto => ({
  id: "m1",
  channelId: "c1",
  seq: 1,
  author: { id: 2, username: "Minji", photo: null },
  body: "Can you check these numbers?",
  threadRootId: null,
  alsoInChannel: false,
  replyCount: 0,
  lastReplyAt: null,
  editedAt: null,
  deleted: false,
  createdAt: "2026-12-01T10:00:00.000Z",
  reactions: [thumbs()],
  ...over,
});

function setPointer(coarse: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: coarse && query.includes("pointer: coarse"),
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

function renderLine(
  message: ChatMessageDto & { localState?: "pending" | "failed" },
  opts: { readOnly?: boolean; recents?: string[] } = {},
) {
  const qc = new QueryClient();
  qc.setQueryData(["me"], { id: ME, username: "me", photo: "" });
  qc.setQueryData(chatKeys.emojiRecent, opts.recents ?? []);
  qc.setQueryData(chatKeys.customEmoji("w1"), [SHIPIT_EMOJI]);
  qc.setQueryData(chatKeys.messages("c1"), [message]);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  render(
    <ol>
      <MessageGroupView
        group={{ author: message.author, first: message, rest: [] }}
        workspaceId="w1"
        me={ME}
        readOnly={opts.readOnly}
        // The roving tab stop: the row itself is focusable.
        activeId={message.id}
        onOpenThread={vi.fn()}
      />
    </ol>,
    { wrapper },
  );
  return {
    qc,
    line: document.getElementById(`chat-message-${message.id}`)!,
  };
}

const originalMatchMedia = window.matchMedia;
beforeEach(() => {
  addReaction.mockReset().mockResolvedValue([]);
  removeReaction.mockReset().mockResolvedValue([]);
});
afterEach(() => {
  window.matchMedia = originalMatchMedia;
  resetReactionRefresh();
});

describe("reaction chips", () => {
  beforeEach(() => setPointer(false));

  it("draws a toggle per emoji, named with its count and my state", () => {
    renderLine(msg());
    const group = screen.getByRole("group", { name: "Reactions" });
    const chip = screen.getByRole("button", {
      name: "👍, 3 reactions, including you",
    });
    expect(group).toContainElement(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(chip).toHaveAccessibleDescription("You, Minji and Joe reacted with 👍");
  });

  it("toggles mine off by DELETE, someone else's on by PUT", async () => {
    renderLine(
      msg({ reactions: [thumbs(), thumbs({ emoji: "🎉", count: 1, me: false })] }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^👍/ }));
    fireEvent.click(screen.getByRole("button", { name: /^🎉/ }));
    await waitFor(() => {
      expect(removeReaction).toHaveBeenCalledWith("w1", "m1", "👍");
      expect(addReaction).toHaveBeenCalledWith("w1", "m1", "🎉");
    });
  });

  it("keeps chips on an archived channel, read-only, with no way to add", () => {
    renderLine(msg(), { readOnly: true });
    const chip = screen.getByRole("button", { name: /^👍/ });
    expect(chip).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(chip);
    expect(removeReaction).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Add reaction" })).toBeNull();
    expect(screen.queryByRole("button", { name: /React with/ })).toBeNull();
  });

  it.each([
    ["an old backend (no reactions field)", { reactions: undefined }],
    ["a deleted message", { deleted: true, body: "" }],
    ["a pending send", { localState: "pending" as const }],
    ["a failed send", { localState: "failed" as const, clientId: "x" }],
  ])("offers nothing reaction-related on %s", (_label, over) => {
    renderLine(msg(over));
    expect(screen.queryByRole("group", { name: "Reactions" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add reaction" })).toBeNull();
    expect(screen.queryByRole("button", { name: /React with/ })).toBeNull();
  });
});

describe("custom emoji chips", () => {
  beforeEach(() => setPointer(false));

  it("draws a custom emoji's image, named :name:", () => {
    renderLine(
      msg({ reactions: [thumbs({ emoji: `custom:${SHIPIT}`, count: 1, me: false, users: [{ id: 2, username: "Minji", photo: null }] })] }),
    );
    const chip = screen.getByRole("button", { name: ":shipit:, 1 reaction" });
    expect(chip.querySelector("img")).toHaveAttribute("alt", ":shipit:");
    expect(chip).toHaveAccessibleDescription("Minji reacted with :shipit:");
  });

  it("hides a chip whose custom emoji the workspace no longer has", () => {
    renderLine(
      msg({ reactions: [thumbs(), thumbs({ emoji: `custom:${GONE}`, me: false })] }),
    );
    const group = screen.getByRole("group", { name: "Reactions" });
    expect(group.querySelectorAll("[data-reaction]")).toHaveLength(1);
    expect(group.querySelector(`[data-reaction="custom:${GONE}"]`)).toBeNull();
  });

  it("offers a custom recent as a quick reaction, skipping a foreign one", async () => {
    renderLine(msg({ reactions: [] }), {
      recents: [`custom:${GONE}`, `custom:${SHIPIT}`],
    });
    const quick = screen.getAllByRole("button", {
      name: /^React with|^Remove .* reaction$/,
    });
    expect(quick.map((b) => b.getAttribute("aria-label"))).toEqual([
      "React with :shipit:",
      "React with 👍",
      "React with ❤️",
    ]);
    fireEvent.click(quick[0]);
    await waitFor(() =>
      expect(addReaction).toHaveBeenCalledWith("w1", "m1", `custom:${SHIPIT}`),
    );
  });
});

describe("hover bar quick reactions", () => {
  beforeEach(() => setPointer(false));

  it("falls back to the board's first three", () => {
    renderLine(msg({ reactions: [] }));
    expect(
      screen.getAllByRole("button", { name: /^React with|^Remove .* reaction$/ })
        .map((b) => b.textContent),
    ).toEqual(["👍", "❤️", "😂"]);
  });

  it("uses my recents first, pressed when already mine", () => {
    renderLine(msg(), { recents: ["✅", "👍"] });
    const quick = screen.getAllByRole("button", {
      name: /^React with|^Remove .* reaction$/,
    });
    expect(quick.map((b) => b.textContent)).toEqual(["✅", "👍", "❤️"]);
    expect(quick[1]).toHaveAttribute("aria-pressed", "true");
  });
});

describe("the picker", () => {
  beforeEach(() => setPointer(false));

  it("opens on R from the focused row and returns focus there on Esc", async () => {
    const { line } = renderLine(msg({ reactions: [] }));
    line.focus();
    fireEvent.keyDown(line, { key: "r" });
    const search = await screen.findByRole("textbox", { name: "Search emoji" });
    await waitFor(() => expect(search).toHaveFocus());

    fireEvent.keyDown(search, { key: "Escape" });

    await waitFor(() => expect(line).toHaveFocus());
  });

  it("adds what is picked and closes", async () => {
    const { line } = renderLine(msg({ reactions: [] }));
    line.focus();
    fireEvent.keyDown(line, { key: "r" });
    fireEvent.click(await screen.findByRole("button", { name: "party popper" }));
    await waitFor(() =>
      expect(addReaction).toHaveBeenCalledWith("w1", "m1", "🎉"),
    );
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "Search emoji" })).toBeNull(),
    );
  });

  it("swaps itself for the Add emoji dialog", async () => {
    const { line } = renderLine(msg({ reactions: [] }));
    line.focus();
    fireEvent.keyDown(line, { key: "r" });
    fireEvent.click(await screen.findByRole("button", { name: "Add emoji" }));

    // The dialog is lazy: it arrives on first open, and the picker is gone.
    expect(
      await screen.findByRole("heading", { name: "Add emoji" }),
    ).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Search emoji" })).toBeNull();
  });

  it("ignores R with a modifier and on an archived channel", () => {
    const { line } = renderLine(msg(), { readOnly: true });
    fireEvent.keyDown(line, { key: "r" });
    fireEvent.keyDown(line, { key: "r", metaKey: true });
    expect(screen.queryByRole("textbox", { name: "Search emoji" })).toBeNull();
  });
});

describe("the touch action sheet", () => {
  beforeEach(() => setPointer(true));

  it("leads with six quick reactions and Add reaction", async () => {
    renderLine(msg({ reactions: [] }));
    fireEvent.click(screen.getByRole("button", { name: "Message actions" }));
    const row = await screen.findByRole("group", { name: "React" });
    const buttons = row.querySelectorAll("button");
    expect([...buttons].map((b) => b.getAttribute("aria-label"))).toEqual([
      "React with 👍",
      "React with ❤️",
      "React with 😂",
      "React with 🎉",
      "React with 🤔",
      "React with 👀",
      "Add reaction",
    ]);
    fireEvent.click(buttons[3]);
    await waitFor(() =>
      expect(addReaction).toHaveBeenCalledWith("w1", "m1", "🎉"),
    );
  });
});

describe("holding a reaction chip on a touch screen", () => {
  beforeEach(() => setPointer(true));
  afterEach(() => vi.useRealTimers());

  const chipOf = () =>
    screen.getByRole("button", { name: "👍, 3 reactions, including you" });
  const touch = { clientX: 10, clientY: 10 };

  it("opens only the reactors list when Android's contextmenu arrives", () => {
    renderLine(msg());
    const chip = chipOf();
    fireEvent.touchStart(chip, { touches: [touch], changedTouches: [touch] });
    // Android fires its own long-press as a contextmenu, which bubbles to
    // the row whose hold opens the message actions.
    fireEvent.contextMenu(chip, touch);
    fireEvent.touchEnd(chip, { changedTouches: [touch] });
    expect(
      screen.getByRole("dialog", { name: "Reactions" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Message actions" })).toBeNull();
  });

  it("opens only the reactors list when the hold is timed (iOS)", async () => {
    vi.useFakeTimers();
    renderLine(msg());
    const chip = chipOf();
    fireEvent.touchStart(chip, { touches: [touch], changedTouches: [touch] });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    fireEvent.touchEnd(chip, { changedTouches: [touch] });
    // The lifted finger's click, right after the lift, is swallowed: it
    // does not also toggle my reaction off.
    expect(fireEvent.click(chip)).toBe(false);
    vi.useRealTimers();
    expect(
      screen.getByRole("dialog", { name: "Reactions" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Message actions" })).toBeNull();
    // Reaction writes are queued (`queue.tail.then(send)`): drain them
    // before asserting none was sent.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(removeReaction).not.toHaveBeenCalled();
  });
});

describe("reaction chips on a mouse", () => {
  beforeEach(() => setPointer(false));

  it("names who reacted on a right-click", () => {
    renderLine(msg());
    fireEvent.contextMenu(
      screen.getByRole("button", { name: "👍, 3 reactions, including you" }),
    );
    expect(screen.getByRole("dialog", { name: "Reactions" })).toBeInTheDocument();
  });
});

describe("the picker stays out of eager code", () => {
  const dir = path.resolve(__dirname, "../../../src/components/chat");
  const sources = readdirSync(dir)
    .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test."))
    .map((f) => ({ f, text: readFileSync(path.join(dir, f), "utf8") }));

  it("imports frimousse only from the picker module", () => {
    const importers = sources
      .filter(({ text }) => /^import (?!type )[^;]*from ['"]frimousse['"]/m.test(text))
      .map(({ f }) => f);
    expect(importers).toEqual(["emoji-picker.tsx"]);
  });

  it("reaches the picker module only through a dynamic import", () => {
    const statics = sources
      .filter(({ text }) => /from ['"]\.\/emoji-picker['"]/.test(text))
      .map(({ f }) => f);
    expect(statics).toEqual([]);
    const lazy = sources.filter(({ text }) =>
      /import\(['"]\.\/emoji-picker['"]\)/.test(text),
    );
    expect(lazy.map(({ f }) => f)).toEqual(["emoji-picker-loader.ts"]);
  });
});
