/**
 * The account settings open over the current page from the account menu,
 * held in a history entry's state rather than in the URL: a router
 * navigation would mint a new `location.key` and re-land the chat `?at=`
 * anchors under it. These pin that opening and closing leave the location
 * alone, that Back closes the settings and closing consumes their entry,
 * and that a navigation underneath closes them.
 *
 * `BrowserRouter`, not `MemoryRouter`: the entry lives in `window.history`.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  BrowserRouter,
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
vi.mock("@/app/settings/privacy-section", () => ({
  PrivacySection: () => <h2>Blocked users content</h2>,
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
      <button
        onClick={() => navigate(`${pathname}?message=m1`, { replace: true })}
      >
        Rewrite query
      </button>
      <output data-testid="here">{`${pathname}${search} ${key}`}</output>
    </>
  );
}

function renderAt(path: string, section?: SettingsSectionId, state?: object) {
  window.history.replaceState(state ?? null, "", path);
  render(
    <BrowserRouter>
      <AccountSettingsProvider>
        <Routes>
          <Route path="*" element={<Page section={section} />} />
        </Routes>
      </AccountSettingsProvider>
    </BrowserRouter>,
  );
}

const here = () => screen.getByTestId("here").textContent;
const marked = () =>
  (window.history.state as Record<string, unknown> | null)?.accountSettings;

// jsdom shares one history across the file; start each test on a clean entry.
beforeEach(() => window.history.replaceState(null, "", "/"));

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

  // A phone's dialog fills the screen; the system Back is the way out.
  it("closes on Back and stays on the page", async () => {
    renderAt("/d/doc-1?at=abc");
    const before = here();

    await userEvent.click(screen.getByRole("button", { name: "Open settings" }));
    await screen.findByRole("dialog", { name: "Settings" });
    expect(marked()).toBe("default");
    expect(window.location.pathname + window.location.search).toBe(
      "/d/doc-1?at=abc",
    );

    window.history.back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(here()).toBe(before);
  });

  // Otherwise the next Back would land on the settings' entry and appear
  // to do nothing.
  it("consumes its history entry when closed with the close button", async () => {
    renderAt("/d/doc-1");
    await userEvent.click(screen.getByRole("button", { name: "Open settings" }));
    await screen.findByRole("dialog", { name: "Settings" });
    expect(marked()).toBe("default");

    await userEvent.click(screen.getByRole("tab", { name: "Privacy" }));
    expect(marked()).toBe("privacy");

    await userEvent.click(screen.getByRole("button", { name: "Close settings" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(marked()).toBeUndefined());
  });

  // A reload keeps the history entry, and with it the open category.
  it("reopens from its history entry", async () => {
    renderAt("/d/doc-1", undefined, { accountSettings: "dates" });
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    expect(dialog.textContent).toContain("Date display format");
  });

  // The chat page rewrites its own `?message=` with a replace navigation
  // while it is read, and that replace lands on the settings' entry. The
  // settings stay open over the same page, and closing leaves the page where
  // it is: stepping back would restore the `?message=` the page had just
  // dropped and land the reader on that message again. Back from here then
  // reaches the page's own previous URL, not a duplicate of this one.
  it("stays open through a replace underneath, and closing keeps the page put", async () => {
    renderAt("/d/doc-1");
    await userEvent.click(screen.getByRole("button", { name: "Open settings" }));
    await screen.findByRole("dialog", { name: "Settings" });

    screen.getByRole("button", { name: "Rewrite query", hidden: true }).click();
    await waitFor(() => expect(window.location.search).toBe("?message=m1"));
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Close settings" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.search).toBe("?message=m1");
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
      "Connected apps",
      "Privacy",
      "Appearance",
      "Language",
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
    // Drawn in two places, of which CSS (not loaded here) shows one.
    const [nav] = screen.getAllByRole("navigation", { name: "Help and legal" });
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
    expect(screen.getAllByText(`Wafflebase v${__APP_VERSION__}`)).toHaveLength(2);
    // Hancom's HWP spec license requires this notice in the product UI.
    expect(
      screen.getAllByText(/Hancom's published \.hwp format/),
    ).toHaveLength(2);
  });
});
