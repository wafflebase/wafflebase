/**
 * App Review 5.1.1(v) needs account deletion to be findable. It lives in the
 * account settings, but inside a workspace the sidebar's Settings opens the
 * workspace's settings, so the account menu carries the way to the account's
 * own — opened over the current page, not by leaving it.
 */

import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NavUser } from "@/components/nav-user";
import { AccountSettingsContext } from "@/app/settings/use-account-settings";
import type { User } from "@/types/users";

const fetchShowDocument = vi.fn(() => Promise.resolve<boolean | null>(null));
vi.mock("@/api/chat-live", () => ({
  fetchAway: () => Promise.resolve(null),
  setAway: () => Promise.resolve(false),
  fetchShowDocument: () => fetchShowDocument(),
  setShowDocument: (show: boolean) => Promise.resolve(show),
}));

const fetchRecordViews = vi.fn(() => Promise.resolve<boolean | null>(null));
vi.mock("@/api/analytics", () => ({
  fetchRecordViews: () => fetchRecordViews(),
  setRecordViews: (next: boolean) => Promise.resolve(next),
}));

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

const user = {
  id: 1,
  username: "Ada",
  email: "ada@example.com",
  photo: "",
} as unknown as User;

function Here() {
  const { pathname, search } = useLocation();
  return <output data-testid="here">{pathname + search}</output>;
}

const openSettings = vi.fn();

function renderAt(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <TooltipProvider>
          <SidebarProvider>
            <AccountSettingsContext.Provider value={openSettings}>
              <Routes>
                <Route
                  path="*"
                  element={
                    <>
                      <NavUser user={user} />
                      <Here />
                    </>
                  }
                />
              </Routes>
            </AccountSettingsContext.Provider>
          </SidebarProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("NavUser", () => {
  it("opens the account settings over the current page", () => {
    renderAt("/w/team/settings?tab=members");
    fireEvent.pointerDown(screen.getByRole("button", { name: /Ada/ }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(screen.getByRole("menuitem", { name: "Account settings" }));

    expect(openSettings).toHaveBeenCalledTimes(1);
    // The page stays where it was: no navigation to an account page.
    expect(screen.getByTestId("here").textContent).toBe(
      "/w/team/settings?tab=members",
    );
  });

  // Help sits beside Account settings. It must be absolute — `/docs` is
  // served only beside wafflebase.io — and open outside the app.
  it("links the documentation site in a new tab", () => {
    renderAt("/w/team");
    fireEvent.pointerDown(screen.getByRole("button", { name: /Ada/ }), {
      button: 0,
      ctrlKey: false,
    });
    const item = screen.getByRole("menuitem", { name: "Documentation" });
    expect(item.getAttribute("href")).toBe("https://wafflebase.io/docs/");
    expect(item.getAttribute("target")).toBe("_blank");
    expect(item.getAttribute("rel")).toBe("noopener noreferrer");
  });

  // The mode has three states (Light, Dark, System) and lives in Settings →
  // Appearance; a two-state toggle in the menu could not show System.
  it("leaves the color mode to the settings", () => {
    renderAt("/w/team");
    fireEvent.pointerDown(screen.getByRole("button", { name: /Ada/ }), {
      button: 0,
      ctrlKey: false,
    });
    // The menu is open (so the absences below mean something).
    expect(screen.getByRole("menuitem", { name: "Account settings" })).toBeTruthy();
    expect(screen.queryByRole("menuitemcheckbox", { name: /Dark mode/ })).toBeNull();
    expect(screen.queryByText("Dark mode")).toBeNull();
  });

  // Butter (`sidebar-accent`) marks the chosen page; an open menu showing it
  // too read as a second chosen row. Open is the hover wash.
  it("washes the open trigger as hover, not as selected", () => {
    renderAt("/w/team");
    const trigger = screen.getByRole("button", { name: /Ada/ });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    expect(trigger.getAttribute("data-state")).toBe("open");
    expect(trigger.className).toContain("data-[state=open]:bg-sidebar-hover");
    expect(trigger.className).not.toContain("data-[state=open]:bg-sidebar-accent");
  });

  // Beside "Set yourself away": whether co-members see which document the
  // person is in, on by default (docs/design/chat-presence.md § Where a
  // person is).
  it("offers 'Show which document I'm in', checked by default", async () => {
    fetchShowDocument.mockResolvedValueOnce(true);
    renderAt("/w/team");
    fireEvent.pointerDown(screen.getByRole("button", { name: /Ada/ }), {
      button: 0,
      ctrlKey: false,
    });
    const item = await screen.findByRole("menuitemcheckbox", {
      name: /^Show which document I'm in/,
    });
    expect(item.getAttribute("aria-checked")).toBe("true");
  });

  // Beside it: whether opening a document counts in workspace Analytics
  // (docs/design/workspace-analytics-tabs.md § Record-views setting).
  it("offers 'Record my document views', checked by default", async () => {
    fetchRecordViews.mockResolvedValueOnce(true);
    renderAt("/w/team");
    fireEvent.pointerDown(screen.getByRole("button", { name: /Ada/ }), {
      button: 0,
      ctrlKey: false,
    });
    const item = await screen.findByRole("menuitemcheckbox", {
      name: /^Record my document views/,
    });
    expect(item.getAttribute("aria-checked")).toBe("true");
  });
});
