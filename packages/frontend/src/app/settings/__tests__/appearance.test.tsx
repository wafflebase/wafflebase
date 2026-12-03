import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { COLOR_THEME_IDS, colorThemes } from "@wafflebase/core/tokens";

import Settings from "@/app/settings/page";
import { ThemeProviderContext } from "@/components/theme-provider";

// The account and blocked-users sections fetch on mount; they are not
// under test here.
vi.mock("@/app/settings/delete-account-section", () => ({
  DeleteAccountSection: () => null,
}));
vi.mock("@/app/settings/blocked-users-section", () => ({
  BlockedUsersSection: () => null,
}));

type ContextValue = React.ContextType<typeof ThemeProviderContext>;

/**
 * Renders the page under a theme context that holds `colorTheme` in state,
 * as the real provider does, so a controlled radio group sees its own
 * changes. The setters are spies.
 */
function renderSettings(overrides: Partial<ContextValue> = {}) {
  const setTheme = vi.fn();
  const setColorTheme = vi.fn();
  function Harness() {
    const [colorTheme, setColorThemeState] = useState(
      overrides.colorTheme ?? "maple",
    );
    const value = {
      theme: "light",
      resolvedTheme: "light",
      ...overrides,
      setTheme,
      colorTheme,
      setColorTheme: (id) => {
        setColorTheme(id);
        setColorThemeState(id);
      },
    } as ContextValue;
    return (
      <ThemeProviderContext.Provider value={value}>
        <Settings />
      </ThemeProviderContext.Provider>
    );
  }
  render(<Harness />);
  return { setTheme, setColorTheme };
}

/**
 * Radix moves focus a task after keydown and checks the newly focused radio
 * only while the arrow is still held, as it is in a real browser. A plain
 * `{ArrowRight}` releases the key before that task runs, so hold it across.
 */
async function pressArrow(key: "ArrowLeft" | "ArrowRight") {
  await userEvent.keyboard(`{${key}>}`);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await userEvent.keyboard(`{/${key}}`);
}

function themeGroup() {
  return screen.getByRole("radiogroup", { name: "Theme" });
}

describe("Settings appearance", () => {
  it("offers every color theme as a radio, with the current one checked", () => {
    renderSettings({ colorTheme: "plum" });

    const radios = within(themeGroup()).getAllByRole("radio");
    expect(radios).toHaveLength(13);
    expect(radios).toHaveLength(COLOR_THEME_IDS.length);
    expect(radios.map((r) => r.textContent)).toEqual(
      colorThemes.map((t) => t.label),
    );

    const plum = colorThemes.find((t) => t.id === "plum")!;
    expect(
      within(themeGroup()).getByRole("radio", { name: plum.label }),
    ).toHaveAttribute("aria-checked", "true");
    expect(
      radios.filter((r) => r.getAttribute("aria-checked") === "true"),
    ).toHaveLength(1);
  });

  it("calls setColorTheme with the clicked theme", async () => {
    const ctx = renderSettings();
    const target = colorThemes[3];

    await userEvent.click(
      within(themeGroup()).getByRole("radio", { name: target.label }),
    );

    expect(ctx.setColorTheme).toHaveBeenCalledWith(target.id);
  });

  it("tabs to the checked swatch, then arrows move the selection", async () => {
    const ctx = renderSettings({ colorTheme: "plum" });
    const radios = within(themeGroup()).getAllByRole("radio");

    // One tab stop per group (roving tabindex): Mode, then Theme, which
    // lands on the checked swatch rather than the first.
    await userEvent.tab();
    expect(screen.getByRole("radio", { name: "Light" })).toHaveFocus();
    await userEvent.tab();
    expect(radios[1]).toHaveFocus();

    await pressArrow("ArrowRight");
    expect(radios[2]).toHaveFocus();
    expect(ctx.setColorTheme).toHaveBeenLastCalledWith(colorThemes[2].id);

    await pressArrow("ArrowLeft");
    expect(radios[1]).toHaveFocus();
    expect(ctx.setColorTheme).toHaveBeenLastCalledWith(colorThemes[1].id);
  });

  it("previews each theme in the resolved mode", () => {
    renderSettings({ resolvedTheme: "dark" });
    const radios = within(themeGroup()).getAllByRole("radio");

    // Normalise through the same CSS parser the swatch style went through.
    const parsed = (color: string) => {
      const probe = document.createElement("span");
      probe.style.backgroundColor = color;
      return probe.style.backgroundColor;
    };
    radios.forEach((radio, i) => {
      const fill = radio.querySelector<HTMLElement>("[aria-hidden='true']")!;
      expect(fill.style.backgroundColor).not.toBe("");
      expect(fill.style.backgroundColor).toBe(
        parsed(colorThemes[i].dark.sidebar),
      );
    });
  });

  it("marks the current mode as checked", () => {
    renderSettings({ theme: "dark" });
    const mode = screen.getByRole("radiogroup", { name: "Mode" });

    expect(within(mode).getByRole("radio", { name: "Dark" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(mode).getByRole("radio", { name: "Light" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });

  it.each([
    ["Light", "light"],
    ["Dark", "dark"],
    ["System", "system"],
  ] as const)("mode control sets %s", async (label, value) => {
    // Start from a different mode so every option is a change.
    const ctx = renderSettings({
      theme: value === "light" ? "dark" : "light",
    });
    const mode = screen.getByRole("radiogroup", { name: "Mode" });

    await userEvent.click(within(mode).getByRole("radio", { name: label }));

    expect(ctx.setTheme).toHaveBeenCalledWith(value);
  });
});
