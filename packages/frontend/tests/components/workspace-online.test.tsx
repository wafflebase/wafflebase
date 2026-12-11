import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkspaceDetail, WorkspaceMember } from "@/api/workspaces";
import {
  __resetPresenceStore,
  applyPresenceEvent,
  resetPresence,
} from "@/components/chat/use-presence";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WorkspaceOnline } from "@/components/workspace-online";

/*
 * docs/design/chat-presence.md § Workspace online list: the sidebar section's
 * groups, disclosure, overflow, exclusions, states and the freeze rule.
 */

const fetchPresenceSpy = vi.fn();
vi.mock("@/api/chat-live", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/chat-live")>();
  return { ...actual, fetchPresence: (w: string) => fetchPresenceSpy(w) };
});

const fetchWorkspaceSpy = vi.fn();
vi.mock("@/api/workspaces", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/workspaces")>();
  return { ...actual, fetchWorkspace: (id: string) => fetchWorkspaceSpy(id) };
});

const ME = 1;

function member(
  id: number,
  username: string,
  extra: { role?: string; kind?: "person" | "bot" } = {},
): WorkspaceMember {
  return {
    id: `m${id}`,
    role: extra.role ?? "member",
    joinedAt: "2026-01-01T00:00:00Z",
    user: { id, username, email: `${username}@x`, kind: extra.kind },
  };
}

function workspace(members: WorkspaceMember[]): WorkspaceDetail {
  return {
    id: "ws1",
    name: "Team",
    slug: "team",
    createdAt: "2026-01-01T00:00:00Z",
    members,
  };
}

type Presence = { userId: number; state: "active" | "away" }[];

function renderSection(members: WorkspaceMember[], presence: Presence | null) {
  fetchWorkspaceSpy.mockResolvedValue(workspace(members));
  fetchPresenceSpy.mockResolvedValue(presence);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <SidebarProvider>{children}</SidebarProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return render(<WorkspaceOnline workspaceId="ws1" meId={ME} />, { wrapper });
}

/** Names of the person rows, in document order. */
function rowNames(): string[] {
  const section = screen.getByTestId("workspace-online");
  return Array.from(section.querySelectorAll("button[aria-label]")).map(
    (b) => b.getAttribute("aria-label") ?? "",
  );
}

const me = member(ME, "Me", { role: "owner" });

describe("WorkspaceOnline", () => {
  beforeEach(() => {
    __resetPresenceStore();
    fetchPresenceSpy.mockReset();
    fetchWorkspaceSpy.mockReset();
    vi.stubGlobal(
      "matchMedia",
      (query: string) =>
        ({
          matches: false,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    try {
      window.localStorage.clear();
    } catch {
      // ignore
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists active then away, each alphabetical, with the state in the name", async () => {
    renderSection(
      [me, member(2, "Sora"), member(3, "minji"), member(4, "Junho"), member(5, "Hyun")],
      [
        { userId: 2, state: "away" },
        { userId: 3, state: "active" },
        { userId: 4, state: "active" },
        { userId: 5, state: "away" },
      ],
    );
    expect(await screen.findByText("Online · 4")).toBeTruthy();
    expect(rowNames()).toEqual([
      "Junho, active",
      "minji, active",
      "Hyun, away",
      "Sora, away",
    ]);
  });

  it("excludes the viewer and bots", async () => {
    renderSection(
      [me, member(2, "Ana"), member(9, "Helper", { kind: "bot" })],
      [
        { userId: ME, state: "active" },
        { userId: 2, state: "active" },
      ],
    );
    expect(await screen.findByText("Online · 1")).toBeTruthy();
    expect(rowNames()).toEqual(["Ana, active"]);
    expect(screen.queryByText("Helper")).toBeNull();
    expect(screen.queryByText("Me")).toBeNull();
    expect(screen.queryByText(/Offline/)).toBeNull();
  });

  it("keeps Offline collapsed by default, expands it muted, and remembers", async () => {
    const view = renderSection(
      [me, member(2, "Ana"), member(3, "Bo"), member(4, "Cy")],
      [{ userId: 2, state: "active" }],
    );
    const toggle = await screen.findByRole("button", { name: "Offline · 2" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Bo")).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(rowNames()).toEqual(["Ana, active", "Bo", "Cy"]);
    // Offline rows carry no mark.
    const section = screen.getByTestId("workspace-online");
    expect(section.querySelectorAll("[data-presence]")).toHaveLength(1);

    view.unmount();
    renderSection([me, member(2, "Ana"), member(3, "Bo")], [
      { userId: 2, state: "active" },
    ]);
    expect(
      (
        await screen.findByRole("button", { name: "Offline · 1" })
      ).getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("shows 8 rows per group, then +N more that expands in place", async () => {
    const people = Array.from({ length: 11 }, (_, i) =>
      member(10 + i, `User ${String(i).padStart(2, "0")}`),
    );
    renderSection(
      [me, ...people],
      people.map((p) => ({ userId: p.user.id, state: "active" as const })),
    );
    // The group is in the name, so two "+N more" buttons can be told apart.
    const more = await screen.findByRole("button", { name: "+3 more active" });
    expect(rowNames()).toHaveLength(8);
    more.focus();
    fireEvent.click(more);
    expect(rowNames()).toHaveLength(11);
    expect(screen.queryByRole("button", { name: /more/ })).toBeNull();
    // Focus lands on the first revealed row instead of falling to the body.
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "User 08, active",
    );
  });

  it("is named by its label and described by the tooltip text", async () => {
    renderSection([me, member(2, "Ana")], [{ userId: 2, state: "active" }]);
    const section = await screen.findByRole("group", { name: "Online · 1" });
    expect(section.getAttribute("aria-describedby")).toBeTruthy();
    expect(
      document.getElementById(section.getAttribute("aria-describedby")!)
        ?.textContent,
    ).toBe("People with Wafflebase open");
  });

  it("stays, order held, while a reconnect reloads the snapshot", async () => {
    renderSection([me, member(2, "Ana"), member(3, "Bo")], [
      { userId: 2, state: "active" },
      { userId: 3, state: "away" },
    ]);
    await waitFor(() => expect(rowNames()).toEqual(["Ana, active", "Bo, away"]));

    // A stream reconnect drops the snapshot; the reload is still in flight.
    let resolve!: (v: Presence) => void;
    fetchPresenceSpy.mockReturnValue(
      new Promise<Presence>((r) => {
        resolve = r;
      }),
    );
    await act(async () => resetPresence());
    // No jump: the section and its order stay. Marks drop to unknown.
    expect(rowNames()).toEqual(["Ana", "Bo"]);

    await act(async () =>
      resolve([
        { userId: 2, state: "away" },
        { userId: 3, state: "active" },
      ]),
    );
    await waitFor(() => expect(rowNames()).toEqual(["Bo, active", "Ana, away"]));
  });

  it("is hidden while the presence snapshot loads", async () => {
    fetchWorkspaceSpy.mockResolvedValue(workspace([me, member(2, "Ana")]));
    let resolve!: (v: Presence) => void;
    fetchPresenceSpy.mockReturnValue(
      new Promise<Presence>((r) => {
        resolve = r;
      }),
    );
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <TooltipProvider>
            <SidebarProvider>
              <WorkspaceOnline workspaceId="ws1" meId={ME} />
            </SidebarProvider>
          </TooltipProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(fetchWorkspaceSpy).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByTestId("workspace-online")).toBeNull();
    await act(async () => resolve([{ userId: 2, state: "active" }]));
    expect(await screen.findByTestId("workspace-online")).toBeTruthy();
  });

  it("is hidden when presence is unsupported", async () => {
    renderSection([me, member(2, "Ana")], null);
    await waitFor(() => expect(fetchPresenceSpy).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByTestId("workspace-online")).toBeNull();
  });

  it("says Only you so far, with Invite for an owner", async () => {
    renderSection([me, member(9, "Helper", { kind: "bot" })], []);
    expect(await screen.findByText(/Only you so far/)).toBeTruthy();
    const invite = screen.getByRole("link", { name: "Invite" });
    expect(invite.getAttribute("href")).toBe("/w/team/settings#members");
  });

  it("says No one else is online above the Offline disclosure", async () => {
    renderSection([me, member(2, "Ana")], []);
    expect(await screen.findByText("No one else is online")).toBeTruthy();
    expect(screen.getByText("Online · 0")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Offline · 1" })).toBeTruthy();
  });

  it("holds the order while the pointer is over the section", async () => {
    renderSection(
      [me, member(2, "Ana"), member(3, "Bo")],
      [
        { userId: 2, state: "active" },
        { userId: 3, state: "away" },
      ],
    );
    const section = await screen.findByTestId("workspace-online");
    expect(rowNames()).toEqual(["Ana, active", "Bo, away"]);

    fireEvent.pointerEnter(section);
    act(() => {
      applyPresenceEvent({ userId: 2, state: "away" });
      applyPresenceEvent({ userId: 3, state: "active" });
    });
    // Rows stay put; their marks and names follow the live state.
    expect(rowNames()).toEqual(["Ana, away", "Bo, active"]);

    fireEvent.pointerLeave(section);
    expect(rowNames()).toEqual(["Bo, active", "Ana, away"]);
  });
});
