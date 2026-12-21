import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  commandMatches,
  useCommandsSource,
} from "@/components/quick-switcher/sources/commands-source";
import type { SwitcherContext } from "@/components/quick-switcher/types";
import { ShellShortcutsContext } from "@/components/shell-shortcuts/use-shell-shortcuts";

/*
 * docs/design/keyboard-shortcuts.md: the switcher's commands — hidden until
 * something is typed, filtered by every typed word, and running the same
 * action as the shortcut their row shows.
 */

const createSpy = vi.fn();
vi.mock("@/api/workspaces", () => ({
  createWorkspaceDocument: (...args: unknown[]) => createSpy(...args),
}));

const ctx = (query: string): SwitcherContext => ({
  workspaceId: "w1",
  workspaceRef: "team",
  query,
  open: true,
  activeChannelId: null,
  chatEnabled: true,
});

const openSheet = vi.fn();

function setup(query: string) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter>
      <ShellShortcutsContext.Provider value={{ open: openSheet }}>
        {children}
      </ShellShortcutsContext.Provider>
    </MemoryRouter>
  );
  return renderHook(() => useCommandsSource(ctx(query)), { wrapper });
}

beforeEach(() => {
  createSpy.mockReset();
  openSheet.mockReset();
});

describe("commandMatches", () => {
  it("needs every word, in any order, ignoring case", () => {
    expect(commandMatches("New presentation", "pres new")).toBe(true);
    expect(commandMatches("New presentation", "NEW")).toBe(true);
    expect(commandMatches("New presentation", "new sheet")).toBe(false);
  });
});

describe("useCommandsSource", () => {
  it("offers nothing until something is typed", () => {
    const { result } = setup("  ");
    expect(result.current.rows).toEqual([]);
  });

  it("lists the create commands for 'new'", () => {
    const { result } = setup("new");
    expect(result.current.rows.map((r) => r.label)).toEqual([
      "New document",
      "New sheet",
      "New presentation",
      "New note",
      "New board",
      "New form",
    ]);
  });

  it("creates the document type picked in this workspace", () => {
    createSpy.mockReturnValue(new Promise(() => {}));
    const { result } = setup("new sheet");
    expect(result.current.rows).toHaveLength(1);
    result.current.rows[0].onPick();
    expect(createSpy).toHaveBeenCalledWith("w1", {
      title: "New Sheet",
      type: "sheet",
    });
  });

  it("opens the shortcut sheet, showing its chord", () => {
    const { result } = setup("keyboard");
    const row = result.current.rows.find((r) => r.key === "command-shortcuts");
    expect(row).toBeDefined();
    row!.onPick();
    expect(openSheet).toHaveBeenCalledTimes(1);
  });

  it("leaves out the sidebar toggle outside a sidebar", () => {
    const { result } = setup("sidebar");
    expect(result.current.rows).toEqual([]);
  });
});
