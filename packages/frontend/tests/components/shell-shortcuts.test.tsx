import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { codeForKey, matchesCombo, parseCombo } from "@wafflebase/core/keymap";

import { isModK } from "@/components/quick-switcher/mod-k";
import {
  SHELL_HELP_SHORTCUT,
  SHELL_SHORTCUTS,
  isShellHelpKey,
  shellShortcutItems,
} from "@/components/shell-shortcuts/catalog";
import { ShellShortcutsProvider } from "@/components/shell-shortcuts/shell-shortcuts-provider";
import {
  SIDEBAR_KEYBOARD_SHORTCUT,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";

/*
 * docs/design/keyboard-shortcuts.md: the workspace shell's chords — Mod+/
 * opens its sheet (not on chat, which has its own), Mod+B toggles the
 * sidebar only where the shell opts in and never from a text field, and the
 * sheet lists only chords the shell actually binds.
 */

// jsdom is not a Mac, so Mod is Ctrl.
function press(combo: string, target: EventTarget = window, init: KeyboardEventInit = {}) {
  const c = parseCombo(combo, false);
  const event = new KeyboardEvent("keydown", {
    key: c.key,
    code: codeForKey(c.key) ?? "",
    ctrlKey: !!c.mod,
    shiftKey: !!c.shift,
    altKey: !!c.alt,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  document.body.innerHTML = "";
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

describe("shell shortcut catalog", () => {
  it("lists the chords the shell's matchers take", () => {
    const general = SHELL_SHORTCUTS.filter((s) => s.category === "general");
    const toEvent = (combo: string) => {
      const c = parseCombo(combo, false);
      return new KeyboardEvent("keydown", {
        key: c.key,
        code: codeForKey(c.key) ?? "",
        ctrlKey: !!c.mod,
      });
    };
    for (const { keys, description } of general) {
      const e = toEvent(keys[0]);
      if (description === "quickSwitcher") expect(isModK(e, false)).toBe(true);
      if (description === "toggleSidebar")
        expect(matchesCombo(e, parseCombo(SIDEBAR_KEYBOARD_SHORTCUT, false), false)).toBe(true);
      if (description === "showShortcuts") expect(isShellHelpKey(e)).toBe(true);
    }
  });

  it("drops the quick switcher's rows where there is none", () => {
    const without = shellShortcutItems({ quickSwitcher: false });
    expect(without.some((s) => s.keys.includes("Mod+K"))).toBe(false);
    expect(without.some((s) => s.category === "Quick switcher")).toBe(false);
    const withIt = shellShortcutItems({ quickSwitcher: true });
    expect(withIt.some((s) => s.keys.includes("Mod+K"))).toBe(true);
  });
});

describe("ShellShortcutsProvider", () => {
  const renderAt = (url: string) =>
    render(
      <MemoryRouter initialEntries={[url]}>
        <ShellShortcutsProvider quickSwitcher>
          <input aria-label="title" />
        </ShellShortcutsProvider>
      </MemoryRouter>,
    );

  it("opens the sheet on Mod+/ and closes it on a second", () => {
    renderAt("/w/team/documents");
    const event = press(SHELL_HELP_SHORTCUT);
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeTruthy();
    expect(screen.getByText("Open the quick switcher")).toBeTruthy();
    press(SHELL_HELP_SHORTCUT);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("leaves chat's own sheet alone", () => {
    renderAt("/w/team/chat/c1");
    const event = press(SHELL_HELP_SHORTCUT);
    expect(event.defaultPrevented).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("yields to a page that handled the chord, or an IME", () => {
    renderAt("/w/team/documents");
    const handled = (e: KeyboardEvent) => e.preventDefault();
    document.addEventListener("keydown", handled);
    press(SHELL_HELP_SHORTCUT, document.body);
    document.removeEventListener("keydown", handled);
    expect(screen.queryByRole("dialog")).toBeNull();
    press(SHELL_HELP_SHORTCUT, window, { isComposing: true });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not take a Mac-style ⌘/ off a Mac", () => {
    renderAt("/w/team/documents");
    press(SHELL_HELP_SHORTCUT, window, { ctrlKey: false, metaKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("sidebar Mod+B", () => {
  let state = "";
  function Probe() {
    state = useSidebar().state;
    return null;
  }
  const renderSidebar = (keyboardShortcut: boolean) =>
    render(
      <TooltipProvider>
        <SidebarProvider keyboardShortcut={keyboardShortcut}>
          <Probe />
          <SidebarTrigger />
          <input aria-label="title" />
        </SidebarProvider>
      </TooltipProvider>,
    );

  it("toggles where the shell opts in, and names the chord", () => {
    renderSidebar(true);
    expect(state).toBe("expanded");
    press(SIDEBAR_KEYBOARD_SHORTCUT, document.body);
    expect(state).toBe("collapsed");
    expect(
      screen.getByRole("button", { name: "Toggle Sidebar" }),
    ).toHaveAttribute("aria-keyshortcuts", "Control+B");
  });

  it("keeps Mod+B for Bold in a text field", () => {
    renderSidebar(true);
    const event = press(SIDEBAR_KEYBOARD_SHORTCUT, screen.getByLabelText("title"));
    expect(state).toBe("expanded");
    expect(event.defaultPrevented).toBe(false);
  });

  it("ignores a chord with extra modifiers, an IME key, or a handled event", () => {
    renderSidebar(true);
    press("Mod+Shift+B", document.body);
    press(SIDEBAR_KEYBOARD_SHORTCUT, document.body, { isComposing: true });
    const handled = (e: KeyboardEvent) => e.preventDefault();
    document.body.addEventListener("keydown", handled);
    press(SIDEBAR_KEYBOARD_SHORTCUT, document.body);
    document.body.removeEventListener("keydown", handled);
    expect(state).toBe("expanded");
  });

  it("is unbound by default, as on editor routes where Mod+B is Bold", () => {
    renderSidebar(false);
    const event = press(SIDEBAR_KEYBOARD_SHORTCUT, document.body);
    expect(state).toBe("expanded");
    expect(event.defaultPrevented).toBe(false);
    expect(
      screen.getByRole("button", { name: "Toggle Sidebar" }),
    ).not.toHaveAttribute("aria-keyshortcuts");
  });

});
