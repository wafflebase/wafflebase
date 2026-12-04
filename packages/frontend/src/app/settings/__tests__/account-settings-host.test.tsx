/**
 * The account settings open over the current page from `?settings=<section>`
 * rather than by navigating to `/settings`, so an open document stays open
 * underneath. These pin the URL contract: the param opens a section, the
 * category list rewrites it, closing removes it, and the page's own params
 * survive throughout.
 */

import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import { AccountSettingsHost } from "@/app/settings/account-settings-host";
import Settings from "@/app/settings/page";

// These fetch on mount; the panel's wiring is under test, not their content.
vi.mock("@/app/settings/blocked-users-section", () => ({
  BlockedUsersSection: () => <h2>Blocked users content</h2>,
}));
vi.mock("@/app/settings/delete-account-section", () => ({
  DeleteAccountSection: () => <h2>Delete account content</h2>,
}));

function Here() {
  const { pathname, search } = useLocation();
  return <output data-testid="here">{pathname + search}</output>;
}

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <AccountSettingsHost />
              <Here />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

const here = () => screen.getByTestId("here").textContent;

describe("AccountSettingsHost", () => {
  it("stays closed without the param", () => {
    renderAt("/w/team");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("ignores a section it does not know", () => {
    renderAt("/w/team?settings=billing");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the named section over the current page", async () => {
    renderAt("/d/doc-1?settings=dates");
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    expect(
      screen.getByRole("tab", { name: "Dates" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(dialog.textContent).toContain("Date display format");
    expect(here()).toBe("/d/doc-1?settings=dates");
  });

  it("rewrites the param when another category is chosen", async () => {
    renderAt("/d/doc-1?page=2&settings=appearance");
    await screen.findByRole("dialog", { name: "Settings" });

    await userEvent.click(screen.getByRole("tab", { name: "Privacy" }));
    expect(await screen.findByText("Blocked users content")).toBeTruthy();
    expect(here()).toBe("/d/doc-1?page=2&settings=privacy");
  });

  it("closes by dropping only its own param", async () => {
    renderAt("/d/doc-1?page=2&settings=account");
    await screen.findByRole("dialog", { name: "Settings" });

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(here()).toBe("/d/doc-1?page=2");
  });
});

describe("the /settings page", () => {
  it("shows the same categories, Account group first, opening on Appearance", async () => {
    render(
      <MemoryRouter>
        <Settings />
      </MemoryRouter>,
    );
    expect(
      screen
        .getByRole("tab", { name: "Appearance" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Account",
      "Privacy",
      "Appearance",
      "Dates",
    ]);

    await userEvent.click(screen.getByRole("tab", { name: "Account" }));
    expect(await screen.findByText("Delete account content")).toBeTruthy();
  });
});

describe("the settings footer", () => {
  // In-app, these are the only way to the help and legal pages. They open
  // in a new tab: the static pages are not routes, and leaving the app for
  // them would drop whatever was open underneath.
  it("links help, then the legal pages, and shows the version", () => {
    render(
      <MemoryRouter>
        <Settings />
      </MemoryRouter>,
    );
    const nav = screen.getByRole("navigation", { name: "Help and legal" });
    const links = [...nav.querySelectorAll("a")].map((a) => ({
      label: a.textContent,
      href: a.getAttribute("href"),
      target: a.getAttribute("target"),
    }));
    expect(links).toEqual([
      {
        label: "Documentation",
        href: "https://wafflebase.io/docs",
        target: "_blank",
      },
      { label: "Support", href: "/support", target: "_blank" },
      { label: "Privacy", href: "/privacy", target: "_blank" },
      { label: "Terms", href: "/terms", target: "_blank" },
    ]);
    expect(screen.getByText(`Wafflebase v${__APP_VERSION__}`)).toBeTruthy();
  });
});
