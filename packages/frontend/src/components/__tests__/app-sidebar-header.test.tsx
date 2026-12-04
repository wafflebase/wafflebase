/**
 * The workspace switcher heads the sidebar, with no logo row above it. That
 * row linked to `/`, which redirects to the *first* workspace, so from any
 * other workspace the logo took you somewhere else. The brand row remains
 * only where there is no switcher.
 */

import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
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
vi.mock("@/components/chat/use-chat", () => ({
  useChannels: () => ({ data: undefined }),
}));
vi.mock("@/components/nav-user", () => ({ NavUser: () => null }));

import { AppSidebar } from "@/components/app-sidebar";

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

const team = { id: "ws-2", slug: "team", name: "Team" } as Workspace;
const solo = { id: "ws-1", slug: "solo", name: "Solo" } as Workspace;

async function renderSidebar(workspaces: Workspace[], current?: Workspace) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const { container } = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TooltipProvider>
          <SidebarProvider>
            <AppSidebar
              items={{ main: [], secondary: [] }}
              workspaces={workspaces}
              currentWorkspace={current}
            />
          </SidebarProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  // The sidebar renders nothing until `me` resolves.
  await waitFor(() =>
    expect(container.querySelector('[data-sidebar="header"]')).not.toBeNull(),
  );
  return container.querySelector('[data-sidebar="header"]')!;
}

describe("AppSidebar header", () => {
  it("leads with the workspace switcher, with no logo", async () => {
    const header = await renderSidebar([solo, team], team);
    expect(screen.getByRole("button", { name: /Team/ })).toBeTruthy();
    expect(header.querySelector("svg.fill-sidebar-mark")).toBeNull();
    expect(header.querySelector('a[href="/"]')).toBeNull();
    expect(header.textContent).not.toContain("Wafflebase");
  });

  // A `bg-accent` wash marked the current workspace, the same wash the
  // menu paints on the focused row; a check in a shared leading slot says
  // "current" and keeps every name in one column.
  it("checks the current workspace in the switcher", async () => {
    await renderSidebar([solo, team], team);
    await userEvent.click(screen.getByRole("button", { name: /Team/ }));
    const current = await screen.findByRole("menuitem", { name: /Team/ });
    expect(current.querySelector('[aria-label="Current workspace"]')).not.toBeNull();
    const other = screen.getByRole("menuitem", { name: "Solo" });
    expect(other.querySelector('[aria-label="Current workspace"]')).toBeNull();
    expect(current.className.split(" ")).not.toContain("bg-accent");
  });

  it("shows the brand row while there is no switcher", async () => {
    const header = await renderSidebar([]);
    const home = screen.getByRole("link", { name: "Wafflebase" });
    expect(home.getAttribute("href")).toBe("/");
    expect(home.querySelector("svg.fill-sidebar-mark")).not.toBeNull();
    expect(header.querySelector("button")).toBeNull();
  });
});
