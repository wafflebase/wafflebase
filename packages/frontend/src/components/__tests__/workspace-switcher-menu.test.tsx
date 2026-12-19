/**
 * The switcher's rows reorder by a grip at their trailing edge: dragged by
 * mouse or a touch long press, or picked up from the keyboard. The grip
 * lives inside a Radix menu item, which selects on click and Enter/Space,
 * so these pin that a press on the grip never switches workspace, the menu
 * stays open through a drag, and a failed save puts the old order back.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { Workspace } from "@/api/workspaces";

vi.mock("@/api/auth", () => ({
  fetchMe: vi.fn().mockResolvedValue({
    id: 1,
    username: "waffle",
    email: "waffle@example.com",
    photo: "",
  }),
}));
vi.mock("@/api/workspaces", () => ({
  createWorkspace: vi.fn(),
  reorderWorkspaces: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/components/chat/use-chat", () => ({
  useChannels: () => ({ data: undefined }),
}));
vi.mock("@/components/nav-user", () => ({ NavUser: () => null }));

import { toast } from "sonner";
import { reorderWorkspaces } from "@/api/workspaces";
import { AppSidebar } from "@/components/app-sidebar";
import { moveWorkspace } from "@/components/workspace-order";

// jsdom ships no matchMedia; `SidebarProvider` reads it via `useIsMobile()`.
if (typeof window.matchMedia !== "function") {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

const solo = { id: "ws-1", slug: "solo", name: "Solo" } as Workspace;
const team = { id: "ws-2", slug: "team", name: "Team" } as Workspace;
const lab = { id: "ws-3", slug: "lab", name: "Lab" } as Workspace;

// jsdom lays nothing out, so every rect is zero and dnd-kit's keyboard
// coordinates find no row below another. Stack the menu rows 32px apart,
// inside a list box as tall as its rows (restrictToParentElement's bounds).
const ROW = 32;
const realRect = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = function () {
    const row = this.closest('[role="menuitem"]');
    if (!row?.parentElement) {
      const rows = this.querySelectorAll(':scope > [role="menuitem"]').length;
      return rows
        ? DOMRect.fromRect({ x: 0, y: 0, width: 224, height: rows * ROW })
        : realRect.call(this);
    }
    const index = Array.from(row.parentElement.children).indexOf(row);
    return DOMRect.fromRect({ x: 0, y: index * ROW, width: 224, height: ROW });
  };
});
afterEach(() => {
  HTMLElement.prototype.getBoundingClientRect = realRect;
  vi.mocked(reorderWorkspaces).mockReset();
  vi.mocked(toast.error).mockReset();
});

async function openSwitcher(workspaces: Workspace[]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  // The pages pass the sidebar what this query holds; the reorder writes it.
  client.setQueryData(["workspaces"], workspaces);
  const onWorkspaceChange = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <SidebarProvider>
            <AppSidebar
              items={{ main: [], secondary: [] }}
              workspaces={workspaces}
              currentWorkspace={workspaces[0]}
              onWorkspaceChange={onWorkspaceChange}
            />
          </SidebarProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const trigger = await screen.findByRole("button", {
    name: workspaces[0].name,
  });
  await userEvent.click(trigger);
  await screen.findByRole("menu");
  return { client, onWorkspaceChange };
}

const order = (client: QueryClient) =>
  client.getQueryData<Workspace[]>(["workspaces"])?.map((ws) => ws.id);

/** KeyboardSensor binds its document listener a tick after pickup. */
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));

describe("moveWorkspace", () => {
  it("moves the dragged workspace to the drop target's index", () => {
    expect(moveWorkspace([solo, team, lab], "ws-1", "ws-3")).toEqual([
      team,
      lab,
      solo,
    ]);
    expect(moveWorkspace([solo, team, lab], "ws-3", "ws-1")).toEqual([
      lab,
      solo,
      team,
    ]);
  });

  it("is null when the drop changes nothing", () => {
    expect(moveWorkspace([solo, team], "ws-1", "ws-1")).toBeNull();
    expect(moveWorkspace([solo, team], "ws-1", null)).toBeNull();
    expect(moveWorkspace([solo, team], "ws-1", "gone")).toBeNull();
  });
});

describe("Workspace switcher reorder", () => {
  it("gives each workspace a reorder grip", async () => {
    await openSwitcher([solo, team, lab]);
    for (const name of ["Solo", "Team", "Lab"]) {
      expect(
        screen.getByRole("button", { name: `Reorder ${name}` }),
      ).toBeTruthy();
    }
    // "New workspace" is not a workspace and stays last.
    const rows = screen.getAllByRole("menuitem");
    expect(rows.at(-1)?.textContent).toBe("New workspace");
    expect(rows.at(-1)?.querySelector("button")).toBeNull();
  });

  it("keeps the grip's label out of the row's name", async () => {
    await openSwitcher([solo, team]);
    const names = screen
      .getAllByRole("menuitem")
      .map((row) => row.getAttribute("aria-label"));
    expect(names.slice(0, 2)).toEqual(["Current workspace Solo", "Team"]);
  });

  it("shows no grip with one workspace", async () => {
    await openSwitcher([solo]);
    expect(screen.queryByRole("button", { name: /^Reorder/ })).toBeNull();
  });

  it("still switches workspace on a row click", async () => {
    const { onWorkspaceChange } = await openSwitcher([solo, team]);
    await userEvent.click(screen.getByRole("menuitem", { name: /Team/ }));
    expect(onWorkspaceChange).toHaveBeenCalledWith("team");
  });

  it("does not switch workspace or close the menu on a grip click", async () => {
    const { onWorkspaceChange } = await openSwitcher([solo, team]);
    await userEvent.click(screen.getByRole("button", { name: "Reorder Team" }));
    expect(onWorkspaceChange).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("reaches the grip with ArrowRight from its row", async () => {
    await openSwitcher([solo, team]);
    const row = screen.getByRole("menuitem", { name: /Team/ });
    act(() => row.focus());
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Reorder Team" }),
    );
    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(row);
  });

  it("reorders from the keyboard and saves the new order optimistically", async () => {
    let resolve!: (value: Workspace[]) => void;
    vi.mocked(reorderWorkspaces).mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const { client, onWorkspaceChange } = await openSwitcher([solo, team, lab]);
    const handle = screen.getByRole("button", { name: "Reorder Solo" });
    act(() => handle.focus());

    await userEvent.keyboard(" ");
    await tick();
    await userEvent.keyboard("{ArrowDown}");
    await tick();
    await userEvent.keyboard(" ");

    await waitFor(() =>
      expect(reorderWorkspaces).toHaveBeenCalledWith(["ws-2", "ws-1", "ws-3"]),
    );
    // The cache moved before the server answered.
    expect(order(client)).toEqual(["ws-2", "ws-1", "ws-3"]);
    // Neither the pickup nor the drop's Space selected the row.
    expect(onWorkspaceChange).not.toHaveBeenCalled();
    expect(screen.getByRole("menu")).toBeTruthy();
    await act(async () => resolve([team, solo, lab]));
  });

  it("cancels a keyboard drag on Escape without closing the menu", async () => {
    const { client } = await openSwitcher([solo, team]);
    act(() => screen.getByRole("button", { name: "Reorder Solo" }).focus());

    await userEvent.keyboard(" ");
    await tick();
    await userEvent.keyboard("{ArrowDown}");
    await tick();
    await userEvent.keyboard("{Escape}");
    await tick();

    expect(reorderWorkspaces).not.toHaveBeenCalled();
    expect(order(client)).toEqual(["ws-1", "ws-2"]);
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("puts the old order back and says so when the save fails", async () => {
    vi.mocked(reorderWorkspaces).mockRejectedValue(new Error("nope"));
    const { client } = await openSwitcher([solo, team]);
    act(() => screen.getByRole("button", { name: "Reorder Solo" }).focus());

    await userEvent.keyboard(" ");
    await tick();
    await userEvent.keyboard("{ArrowDown}");
    await tick();
    await userEvent.keyboard(" ");

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(order(client)).toEqual(["ws-1", "ws-2"]);
  });
});
