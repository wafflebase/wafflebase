/**
 * The account settings open over the current page from the account menu,
 * held in memory rather than in the URL: a router navigation would mint a
 * new `location.key` and re-land the chat `?at=` anchors under it. These
 * pin that opening and closing leave the location alone, and that a
 * navigation underneath closes the settings.
 */

import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";

import { AccountSettingsProvider } from "@/app/settings/account-settings-host";
import Settings from "@/app/settings/page";
import { useOpenAccountSettings } from "@/app/settings/use-account-settings";
import type { SettingsSectionId } from "@/app/settings/settings-sections";

// These fetch on mount; the panel's wiring is under test, not their content.
vi.mock("@/app/settings/blocked-users-section", () => ({
  BlockedUsersSection: () => <h2>Blocked users content</h2>,
}));
vi.mock("@/app/settings/delete-account-section", () => ({
  DeleteAccountSection: () => <h2>Delete account content</h2>,
}));

function Page({ section }: { section?: SettingsSectionId }) {
  const open = useOpenAccountSettings();
  const navigate = useNavigate();
  const { pathname, search, key } = useLocation();
  return (
    <>
      <button onClick={() => open(section)}>Open settings</button>
      <button onClick={() => navigate("/w/other")}>Go elsewhere</button>
      <output data-testid="here">{`${pathname}${search} ${key}`}</output>
    </>
  );
}

function renderAt(path: string, section?: SettingsSectionId) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <AccountSettingsProvider>
        <Routes>
          <Route path="*" element={<Page section={section} />} />
        </Routes>
      </AccountSettingsProvider>
    </MemoryRouter>,
  );
}

const here = () => screen.getByTestId("here").textContent;

describe("AccountSettingsProvider", () => {
  it("stays closed until asked", () => {
    renderAt("/d/doc-1");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens on Appearance by default", async () => {
    renderAt("/d/doc-1");
    await userEvent.click(screen.getByRole("button", { name: "Open settings" }));
    await screen.findByRole("dialog", { name: "Settings" });
    expect(
      screen
        .getByRole("tab", { name: "Appearance" })
        .getAttribute("aria-selected"),
    ).toBe("true");
  });

  // The regression the in-memory state exists for: a `?at=` anchor keys on
  // `location.key`, so opening, switching and closing must not touch it.
  it("never navigates: the location and its key stay put", async () => {
    renderAt("/d/doc-1?at=abc", "dates");
    const before = here();

    await userEvent.click(screen.getByRole("button", { name: "Open settings" }));
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    expect(dialog.textContent).toContain("Date display format");
    expect(here()).toBe(before);

    await userEvent.click(screen.getByRole("tab", { name: "Privacy" }));
    expect(await screen.findByText("Blocked users content")).toBeTruthy();
    expect(here()).toBe(before);

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(here()).toBe(before);
  });

  it("closes when the page underneath navigates", async () => {
    renderAt("/d/doc-1");
    await userEvent.click(screen.getByRole("button", { name: "Open settings" }));
    await screen.findByRole("dialog", { name: "Settings" });

    // Radix marks the page inert under a modal; drive the router directly.
    screen.getByRole("button", { name: "Go elsewhere", hidden: true }).click();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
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
        href: "https://wafflebase.io/docs/",
        target: "_blank",
      },
      { label: "Support", href: "/support", target: "_blank" },
      { label: "Privacy", href: "/privacy", target: "_blank" },
      { label: "Terms", href: "/terms", target: "_blank" },
    ]);
    expect(screen.getByText(`Wafflebase v${__APP_VERSION__}`)).toBeTruthy();
  });
});
