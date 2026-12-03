/**
 * App Review 5.1.1(v) needs account deletion to be findable. It lives on
 * `/settings`, but inside a workspace the sidebar's Settings opens the
 * workspace's settings, so the account menu carries the way to the account's
 * own page.
 */

import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NavUser } from "@/components/nav-user";
import type { User } from "@/types/users";

vi.mock("@/api/chat-live", () => ({
  fetchAway: () => Promise.resolve(null),
  setAway: () => Promise.resolve(false),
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

function renderAt(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <TooltipProvider>
          <SidebarProvider>
            <Routes>
              <Route path="/settings" element={<p>Account page</p>} />
              <Route path="*" element={<NavUser user={user} />} />
            </Routes>
          </SidebarProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("NavUser", () => {
  it("opens the account settings page from a workspace", () => {
    renderAt("/w/team/settings");
    fireEvent.pointerDown(screen.getByRole("button", { name: /Ada/ }), {
      button: 0,
      ctrlKey: false,
    });
    const item = screen.getByRole("menuitem", { name: "Account settings" });
    expect(item.getAttribute("href")).toBe("/settings");

    fireEvent.click(item);
    expect(screen.getByText("Account page")).toBeTruthy();
  });
});
