import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppSidebar } from "@/components/app-sidebar";
import {
  QuickSwitcherContext,
  type QuickSwitcherApi,
} from "@/components/quick-switcher/use-quick-switcher";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";

/*
 * docs/design/quick-switcher.md § Entry points: the app sidebar's Search row
 * opens the switcher, and is absent where there is no switcher.
 */

vi.mock("@/api/auth", () => ({
  fetchMe: async () => ({ id: 1, username: "me", email: "me@x", photo: null }),
}));
vi.mock("@/api/chat", () => ({
  fetchChannels: () => Promise.resolve([]),
}));

// The footer and presence list need their own providers; not under test.
vi.mock("@/components/nav-user", () => ({ NavUser: () => null }));
vi.mock("@/components/workspace-online", () => ({ WorkspaceOnline: () => null }));
vi.mock("@/app/onboarding/onboarding-card", () => ({
  OnboardingCard: () => null,
}));

const items = { main: [], secondary: [] };

function renderSidebar(api: QuickSwitcherApi | null) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <TooltipProvider>
          <QuickSwitcherContext.Provider value={api}>
            <SidebarProvider>
              <AppSidebar items={items} />
            </SidebarProvider>
          </QuickSwitcherContext.Provider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function fakeApi(): QuickSwitcherApi {
  return {
    isOpen: false,
    open: vi.fn(),
    close: vi.fn(),
    toggle: vi.fn(),
    registerRestoreFocus: () => () => {},
  };
}

describe("app sidebar Search row", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      (query: string) =>
        ({
          matches: false,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
        }) as unknown as MediaQueryList,
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens the quick switcher", async () => {
    const api = fakeApi();
    renderSidebar(api);
    const row = await screen.findByRole("button", { name: /^Search/ });
    expect(row).toHaveAttribute("aria-keyshortcuts");
    await userEvent.setup().click(row);
    expect(api.open).toHaveBeenCalledTimes(1);
  });

  it("is absent outside a workspace", async () => {
    renderSidebar(null);
    // The sidebar renders once `me` loads; wait for its content.
    await screen.findByText("Wafflebase");
    expect(screen.queryByRole("button", { name: /^Search/ })).toBeNull();
  });
});
