import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import App from "@/App";
import { fetchMe, fetchMeOptional } from "@/api/auth";
import { fetchWorkspaces } from "@/api/workspaces";

vi.mock("@/api/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/auth")>()),
  fetchMeOptional: vi.fn(),
  fetchMe: vi.fn(),
}));
vi.mock("@/api/workspaces", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/workspaces")>()),
  fetchWorkspaces: vi.fn(),
}));

/**
 * The `*` route. Mounted through the whole `App`, because the property under
 * test is where the route sits: an unknown URL used to match nothing and
 * render a blank page, and a catch-all placed inside `PrivateRoute` would
 * bounce a stranger to sign-in instead.
 */
describe("unknown URLs", () => {
  beforeEach(() => {
    // jsdom has no matchMedia; ThemeProvider reads it on mount.
    if (!window.matchMedia) {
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
    vi.mocked(fetchWorkspaces).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    vi.mocked(fetchMe).mockReset();
    vi.mocked(fetchMeOptional).mockReset();
  });

  it.each(["/no-such-page", "/w/acme/no-such"])(
    "answers %s with a brand not-found page and a way home",
    async (path) => {
      vi.mocked(fetchMeOptional).mockResolvedValue(null);
      window.history.pushState({}, "", path);
      render(<App />);

      expect(
        await screen.findByRole("heading", { name: "Page not found" }),
      ).toBeTruthy();
      expect(
        screen.getByRole("link", { name: "Go to Wafflebase" }),
      ).toHaveAttribute("href", "/");
      // Not routed through the sign-in guard.
      expect(fetchMe).not.toHaveBeenCalled();
    },
  );
});
