import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelSummary } from "@/api/chat";
import { ChannelList } from "@/app/chat/channel-list";
import { draftStore } from "@/components/chat/draft-store";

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

/** Where the router is, so a test can tell whether a tap navigated. */
function LocationProbe() {
  return <span data-testid="location">{useLocation().pathname}</span>;
}

function renderList(
  channels: ChannelSummary[],
  {
    workspaceId = "w1",
    activeChannelId = null,
    onBrowse = () => {},
    onMarkRead,
    onLeave,
  }: {
    workspaceId?: string;
    activeChannelId?: string | null;
    onBrowse?: () => void;
    onMarkRead?: (c: ChannelSummary) => void;
    onLeave?: (c: ChannelSummary) => void;
  } = {},
) {
  return render(
    <MemoryRouter>
      <LocationProbe />
      <ChannelList
        workspaceId={workspaceId}
        channels={channels}
        isLoading={false}
        activeChannelId={activeChannelId}
        me={1}
        hrefFor={(id) => `/w/${workspaceId}/chat/${id}`}
        onNewChannel={() => {}}
        onBrowse={onBrowse}
        onNewMessage={() => {}}
        onMarkRead={onMarkRead}
        onLeave={onLeave}
      />
    </MemoryRouter>,
  );
}

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("ChannelList archived section", () => {
  it("is not rendered when there is nothing archived", () => {
    renderList([channel("general")]);
    expect(
      screen.queryByRole("button", { name: /archived/i }),
    ).not.toBeInTheDocument();
  });

  it("starts collapsed and expands to links to the archived channels", async () => {
    renderList([channel("general"), channel("old", { archived: true })]);
    const toggle = screen.getByRole("button", { name: /archived/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: /old/ })).not.toBeInTheDocument();

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: /old/ })).toHaveAttribute(
      "href",
      "/w/w1/chat/old",
    );
  });

  it("leaves archived channels out of Channels", () => {
    renderList([channel("general"), channel("old", { archived: true })]);
    const rooms = screen.getByRole("region", { name: "Channels" });
    expect(rooms).not.toHaveTextContent("old");
  });

  it("remembers the expanded state per workspace", async () => {
    const archived = [channel("old", { archived: true })];
    const { unmount } = renderList(archived);
    await userEvent.click(screen.getByRole("button", { name: /archived/i }));
    unmount();

    const again = renderList(archived);
    expect(screen.getByRole("button", { name: /archived/i })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    again.unmount();

    renderList(archived, { workspaceId: "w2" });
    expect(screen.getByRole("button", { name: /archived/i })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("still works when storage throws", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    renderList([channel("old", { archived: true })]);
    const toggle = screen.getByRole("button", { name: /archived/i });
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it("shows the open archived channel even when collapsed", () => {
    renderList([channel("old", { archived: true })], {
      activeChannelId: "old",
    });
    expect(screen.getByRole("link", { name: /old/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("draws no unread count on an archived channel", async () => {
    renderList([
      channel("old", { archived: true, unreadCount: 3, mentionCount: 2 }),
    ]);
    await userEvent.click(screen.getByRole("button", { name: /archived/i }));
    const link = screen.getByRole("link", { name: /old/ });
    expect(link).not.toHaveTextContent("2");
    expect(link).not.toHaveTextContent(/unread/);
  });
});

describe("ChannelList section actions", () => {
  it("name their action and grow to a 44px target on a coarse pointer", () => {
    renderList([]);
    for (const name of ["New channel", "New message"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveAttribute("aria-label", name);
      expect(button.className).toContain("size-7");
      expect(button.className).toContain("pointer-coarse:size-11");
    }
  });
});

describe("ChannelList empty Direct messages", () => {
  // It read as dead grey placeholder text; it is a row like Browse channels.
  it("offers Message someone as an actionable row", () => {
    renderList([channel("general")]);
    const dms = screen.getByRole("region", { name: "Direct messages" });
    const row = within(dms).getByRole("button", { name: "Message someone" });
    expect(row.querySelector("svg")).not.toBeNull();
    expect(row.className).toContain("hover:bg-muted");
    expect(row.className).toContain("pointer-coarse:min-h-11");
  });
});

describe("ChannelList browse row", () => {
  it("counts the public channels not joined and opens Browse", async () => {
    const onBrowse = vi.fn();
    renderList(
      [
        channel("general"),
        channel("design", { isMember: false }),
        channel("ops", { isMember: false }),
        // Neither archived nor private channels are browsable.
        channel("old", { isMember: false, archived: true }),
        channel("secret", { kind: "private", isMember: false }),
      ],
      { onBrowse },
    );
    const rooms = screen.getByRole("region", { name: "Channels" });
    const row = within(rooms).getByRole("button", {
      name: "Browse channels, 2 not joined",
    });
    await userEvent.click(row);
    expect(onBrowse).toHaveBeenCalledOnce();
  });

  it("is not shown when every public channel is joined", () => {
    renderList([channel("general"), channel("old", { isMember: false, archived: true })]);
    expect(
      screen.queryByRole("button", { name: /browse channels/i }),
    ).not.toBeInTheDocument();
  });
});

describe("ChannelList preview row", () => {
  it("shows the open, unjoined channel in Channels while it is open", () => {
    renderList([channel("general"), channel("design", { isMember: false })], {
      activeChannelId: "design",
    });
    const rooms = screen.getByRole("region", { name: "Channels" });
    const link = within(rooms).getByRole("link", { name: /design/ });
    expect(link).toHaveAttribute("aria-current", "page");
    expect(link).toHaveTextContent("not joined");
    expect(within(link).getByText("design")).toHaveClass("italic");
  });

  it("drops it again once another channel is open", () => {
    renderList([channel("general"), channel("design", { isMember: false })], {
      activeChannelId: "general",
    });
    expect(
      screen.queryByRole("link", { name: /design/ }),
    ).not.toBeInTheDocument();
  });
});

describe("ChannelList group DMs", () => {
  const user = (id: number, username: string) => ({ id, username, photo: null });

  it("stacks two avatars for a group DM and one for a 1:1", () => {
    renderList([
      channel("pair", {
        kind: "dm",
        name: null,
        members: [user(1, "me"), user(2, "minji")],
      }),
      channel("group", {
        kind: "dm",
        name: null,
        members: [user(1, "me"), user(2, "minji"), user(3, "jun"), user(4, "ara")],
      }),
    ]);
    const pair = screen.getByRole("link", { name: /^minji$/ });
    const group = screen.getByRole("link", { name: /minji, jun, ara/ });
    const avatars = (el: HTMLElement) =>
      el.querySelectorAll('[data-slot="avatar"]').length;
    expect(avatars(pair)).toBe(1);
    expect(avatars(group)).toBe(2);
  });
});

describe("ChannelList shortcuts row", () => {
  it("opens the shortcut sheet, with its key beside it, and leaves the switcher to the sidebar", async () => {
    const onShowShortcuts = vi.fn();
    render(
      <MemoryRouter>
        <ChannelList
          workspaceId="w1"
          channels={[channel("general")]}
          isLoading={false}
          activeChannelId={null}
          me={1}
          hrefFor={(id) => `/w/w1/chat/${id}`}
          onNewChannel={() => {}}
          onBrowse={() => {}}
          onNewMessage={() => {}}
          onShowShortcuts={onShowShortcuts}
        />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("button", { name: /Jump to/ })).toBeNull();
    const row = screen.getByRole("button", { name: "Keyboard shortcuts" });
    expect(row).toHaveAttribute("aria-keyshortcuts");
    await userEvent.setup().click(row);
    expect(onShowShortcuts).toHaveBeenCalledTimes(1);
  });
});

describe("ChannelList landmarks and counts", () => {
  it("labels the Archived section like the others", () => {
    renderList([channel("old", { archived: true })]);
    expect(screen.getByRole("region", { name: "Archived" })).toBeInTheDocument();
  });

  it("names mentions by their own count", () => {
    renderList([
      channel("one", { mentionCount: 1, unreadCount: 7 }),
      channel("two", { mentionCount: 2, unreadCount: 2 }),
      channel("quiet", { unreadCount: 4 }),
      channel("dm", {
        kind: "dm",
        name: null,
        unreadCount: 1,
        members: [
          { id: 1, username: "me", photo: null },
          { id: 2, username: "minji", photo: null },
        ],
      }),
    ]);
    expect(screen.getByRole("link", { name: "one, 1 unread mention" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "two, 2 unread mentions" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "quiet, unread messages" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "minji, 1 unread message" })).toBeInTheDocument();
  });
});

describe("ChannelList drafts", () => {
  it("marks a channel holding a draft, except the open one", () => {
    draftStore.set(1, "plans", "half a thought");
    draftStore.set(1, "general", "also here");
    renderList([channel("general"), channel("plans"), channel("random")], {
      activeChannelId: "general",
    });
    expect(screen.getByRole("link", { name: "plans, draft" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "general" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "random" })).toBeInTheDocument();
  });

  it("follows the draft as it comes and goes", () => {
    renderList([channel("plans")]);
    expect(screen.getByRole("link", { name: "plans" })).toBeInTheDocument();
    act(() => draftStore.set(1, "plans", "x"));
    expect(screen.getByRole("link", { name: "plans, draft" })).toBeInTheDocument();
    act(() => draftStore.set(1, "plans", ""));
    expect(screen.getByRole("link", { name: "plans" })).toBeInTheDocument();
  });
});

describe("ChannelList row menu", () => {
  const openMenu = (name: RegExp) =>
    fireEvent.contextMenu(screen.getByRole("link", { name }));

  it("marks an unread channel read without opening it", async () => {
    const onMarkRead = vi.fn();
    const busy = channel("busy", { unreadCount: 3 });
    renderList([busy], { onMarkRead, onLeave: vi.fn() });
    openMenu(/busy/);
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Mark as read" }),
    );
    expect(onMarkRead).toHaveBeenCalledWith(busy);
  });

  it("offers Mark as read only with something unread", async () => {
    renderList([channel("quiet")], { onMarkRead: vi.fn(), onLeave: vi.fn() });
    openMenu(/quiet/);
    expect(
      await screen.findByRole("menuitem", { name: "Mark as read" }),
    ).toHaveAttribute("data-disabled");
  });

  it("copies the channel's link", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    renderList([channel("general")], { onMarkRead: vi.fn() });
    openMenu(/general/);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/w/w1/chat/general`,
    );
  });

  it("offers Leave where the header would, never for a DM", async () => {
    const onLeave = vi.fn();
    const room = channel("room");
    renderList(
      [
        room,
        channel("d1", {
          kind: "dm",
          name: null,
          members: [{ id: 2, username: "bob", photo: null }],
        }),
      ],
      { onMarkRead: vi.fn(), onLeave },
    );
    openMenu(/room/);
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Leave channel" }),
    );
    expect(onLeave).toHaveBeenCalledWith(room);

    openMenu(/bob/);
    await screen.findByRole("menuitem", { name: "Copy link" });
    expect(
      screen.queryByRole("menuitem", { name: "Leave channel" }),
    ).not.toBeInTheDocument();
  });
});

describe("ChannelList row menu on a touch screen", () => {
  const original = window.matchMedia;
  beforeEach(() => {
    window.matchMedia = vi.fn((query: string) => ({
      matches: query.includes("pointer: coarse"),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    window.matchMedia = original;
  });

  const at = (x: number, y: number) => ({ clientX: x, clientY: y });

  it("opens on a 500ms hold that jitters, and the lift does not navigate", () => {
    renderList([channel("busy", { unreadCount: 3 })], {
      onMarkRead: vi.fn(),
      onLeave: vi.fn(),
    });
    const link = screen.getByRole("link", { name: /busy/ });
    // A resting finger still drifts a few pixels; Radix's own hold (700ms)
    // gives up on the first pointermove.
    fireEvent.pointerDown(link, { pointerType: "touch", ...at(20, 20) });
    fireEvent.touchStart(link, { touches: [at(20, 20)] });
    fireEvent.pointerMove(link, { pointerType: "touch", ...at(23, 22) });
    fireEvent.touchMove(link, { touches: [at(23, 22)] });
    act(() => {
      vi.advanceTimersByTime(520);
    });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.pointerUp(link, { pointerType: "touch", ...at(23, 22) });
    const liftNotPrevented = fireEvent.touchEnd(link, {
      changedTouches: [at(23, 22)],
    });
    const clickNotPrevented = fireEvent.click(link);
    // Either the compatibility click never comes or it is swallowed.
    expect(liftNotPrevented && clickNotPrevented).toBe(false);
    // Even when the browser still sends it, the router stays put.
    expect(screen.getByTestId("location").textContent).toBe("/");
  });

  it("stays shut when the finger scrolls away", () => {
    renderList([channel("busy")], { onMarkRead: vi.fn(), onLeave: vi.fn() });
    const link = screen.getByRole("link", { name: /busy/ });
    fireEvent.touchStart(link, { touches: [at(20, 20)] });
    fireEvent.touchMove(link, { touches: [at(20, 60)] });
    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
