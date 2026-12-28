/**
 * App Review 5.1.1(v) needs account deletion to be findable. It lives in the
 * account settings, but inside a workspace the sidebar's Settings opens the
 * workspace's settings, so the account menu carries the way to the account's
 * own — opened over the current page, not by leaving it.
 */

import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NavUser } from "@/components/nav-user";
import { AccountSettingsContext } from "@/app/settings/use-account-settings";
import type { User } from "@/types/users";

const fetchShowDocument = vi.fn(() => Promise.resolve<boolean | null>(null));
// Presence answers, so Away renders wherever the menu lets it.
vi.mock("@/api/chat-live", () => ({
  fetchAway: () => Promise.resolve(false),
  setAway: () => Promise.resolve(false),
  fetchShowDocument: () => fetchShowDocument(),
  setShowDocument: (show: boolean) => Promise.resolve(show),
}));

const fetchRecordViews = vi.fn(() => Promise.resolve<boolean | null>(null));
vi.mock("@/api/analytics", () => ({
  fetchRecordViews: () => fetchRecordViews(),
  setRecordViews: (next: boolean) => Promise.resolve(next),
}));

const fetchAdminSummary = vi.fn(() =>
  Promise.resolve({ templateReviews: 0, templateReports: 0, contentReports: 0 }),
);
vi.mock("@/api/admin", () => ({
  ADMIN_SUMMARY_KEY: ["admin-summary"],
  fetchAdminSummary: () => fetchAdminSummary(),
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

function renderAt(
  path: string,
  { chatEnabled = false, who = user }: { chatEnabled?: boolean; who?: User } = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  client.setQueryData(["workspaces"], [{ id: "w1", slug: "team", chatEnabled }]);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <TooltipProvider>
          <SidebarProvider>
            <AccountSettingsContext.Provider value={openSettings}>
              <Routes>
                <Route
                  path="*"
                  element={
                    <>
                      <NavUser user={who} />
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

  // The presence and view-recording switches live in Settings → Privacy
  // (privacy-section.tsx), not beside "Sign out" where a stray click flips
  // them.
  it("leaves the privacy switches to Settings", async () => {
    fetchShowDocument.mockResolvedValueOnce(true);
    fetchRecordViews.mockResolvedValueOnce(true);
    renderAt("/w/team");
    fireEvent.pointerDown(screen.getByRole("button", { name: /Ada/ }), {
      button: 0,
      ctrlKey: false,
    });
    await screen.findByRole("menu");
    expect(screen.queryByText("Show which document I'm in")).toBeNull();
    expect(screen.queryByText("Record my document views")).toBeNull();
  });

  describe("admin entry point", () => {
    const admin = { ...user, isAdmin: true } as User;

    function openMenu() {
      fireEvent.pointerDown(screen.getByRole("button", { name: /Ada/ }), {
        button: 0,
        ctrlKey: false,
      });
    }

    it("shows nothing admin to a regular user, and asks for nothing", async () => {
      fetchAdminSummary.mockClear();
      renderAt("/w/team");
      openMenu();
      await screen.findByRole("menu");
      expect(screen.queryByText("Admin")).toBeNull();
      expect(screen.queryByRole("menuitem", { name: /Template review/ })).toBeNull();
      expect(screen.queryByTestId("admin-waiting-dot")).toBeNull();
      // A non-admin would only collect a 403.
      expect(fetchAdminSummary).not.toHaveBeenCalled();
    });

    it("links the admin pages, with what waits in each", async () => {
      fetchAdminSummary.mockResolvedValueOnce({
        templateReviews: 2,
        templateReports: 1,
        contentReports: 4,
      });
      renderAt("/w/team", { who: admin });
      // Something waits, so the closed trigger carries the dot.
      expect(await screen.findByTestId("admin-waiting-dot")).toBeTruthy();
      openMenu();
      const review = screen.getByRole("menuitem", { name: /Template review/ });
      expect(review.getAttribute("href")).toBe("/admin/templates");
      // Submissions and gallery reports share the review page.
      expect(review.textContent).toContain("3");
      const reports = screen.getByRole("menuitem", { name: /Reported content/ });
      expect(reports.getAttribute("href")).toBe("/admin/reports");
      expect(
        screen.getByRole("menuitem", { name: "Accounts" }).getAttribute("href"),
      ).toBe("/admin/accounts");
      expect(reports.textContent).toContain("4");

      fireEvent.click(reports);
      expect(screen.getByTestId("here").textContent).toBe("/admin/reports");
    });

    it("caps a long queue at 99+ but tells a screen reader the number", async () => {
      fetchAdminSummary.mockResolvedValueOnce({
        templateReviews: 0,
        templateReports: 0,
        contentReports: 150,
      });
      renderAt("/w/team", { who: admin });
      await screen.findByTestId("admin-waiting-dot");
      openMenu();
      const reports = screen.getByRole("menuitem", { name: /Reported content/ });
      const shown = reports.querySelector("span[aria-hidden]");
      expect(shown?.textContent).toBe("99+");
      expect(reports.querySelector(".sr-only")?.textContent).toBe(
        ", 150 waiting",
      );
    });

    it("drops the counts and the dot when nothing waits", async () => {
      fetchAdminSummary.mockClear();
      renderAt("/w/team", { who: admin });
      await waitFor(() => expect(fetchAdminSummary).toHaveBeenCalled());
      openMenu();
      const review = await screen.findByRole("menuitem", {
        name: "Template review",
      });
      expect(review.textContent).toBe("Template review");
      expect(screen.queryByTestId("admin-waiting-dot")).toBeNull();
    });
  });

  // Away is chat presence: offered once some workspace has chat on.
  it("offers Away only once a workspace has chat on", async () => {
    renderAt("/w/team");
    fireEvent.pointerDown(screen.getByRole("button", { name: /Ada/ }), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.getByRole("menuitem", { name: "Account settings" })).toBeTruthy();
    // Give the away query the time it takes to show where it is allowed.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("menuitem", { name: /Set yourself away/ })).toBeNull();
  });

  it("offers Away where a workspace has chat on", async () => {
    renderAt("/w/team", { chatEnabled: true });
    fireEvent.pointerDown(screen.getByRole("button", { name: /Ada/ }), {
      button: 0,
      ctrlKey: false,
    });
    expect(
      await screen.findByRole("menuitem", { name: /Set yourself away/ }),
    ).toBeTruthy();
  });
});
