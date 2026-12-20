import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@wafflebase/core/i18n";

const { NavBar } = await import("../nav-bar");

function renderNav() {
  return render(
    <MemoryRouter>
      <NavBar workspacePath={null} />
    </MemoryRouter>,
  );
}

describe("NavBar agents link", () => {
  afterEach(() => setLocale("en"));

  it("links Agents to the homepage section, right after Features", () => {
    renderNav();
    const nav = screen.getByRole("navigation");
    const links = within(nav).getAllByRole("link");
    const names = links.map((l) => l.textContent);
    expect(names.indexOf("Agents")).toBe(names.indexOf("Features") + 1);
    expect(within(nav).getByRole("link", { name: "Agents" })).toHaveAttribute(
      "href",
      "/#agents",
    );
  });

  it("offers it in the phone menu too", () => {
    renderNav();
    fireEvent.click(screen.getByRole("button", { name: "Toggle menu" }));
    const menu = document.getElementById("mobile-menu")!;
    expect(within(menu).getByRole("link", { name: "Agents" })).toHaveAttribute(
      "href",
      "/#agents",
    );
  });

  it("speaks Korean", () => {
    setLocale("ko");
    renderNav();
    expect(screen.getByRole("link", { name: "에이전트" })).toHaveAttribute(
      "href",
      "/#agents",
    );
  });
});
