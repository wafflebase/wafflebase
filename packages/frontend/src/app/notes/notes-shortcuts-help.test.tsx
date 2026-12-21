import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { NotesShortcutsHelp } from "./notes-shortcuts-help";

// jsdom is not a Mac, so Mod is Ctrl.
const modSlash = { key: "/", code: "Slash", ctrlKey: true };

describe("NotesShortcutsHelp", () => {
  it("toggles the sheet on Mod+/", () => {
    render(<NotesShortcutsHelp keymap="default" />);
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => {
      fireEvent.keyDown(window, modSlash);
    });
    const dialog = screen.getByRole("dialog", { name: /note keyboard shortcuts/i });
    expect(dialog).toHaveTextContent("Bold");
    expect(dialog).toHaveTextContent("Ctrl+B");
    // The exit from the Tab-indent trap is listed.
    expect(dialog).toHaveTextContent("Ctrl+M");
  });

  it("leaves a Mod+/ something else already handled", () => {
    render(<NotesShortcutsHelp keymap="default" />);
    const e = new KeyboardEvent("keydown", { ...modSlash, cancelable: true });
    e.preventDefault();
    act(() => {
      window.dispatchEvent(e);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists only what still works in vim mode off the Mac", () => {
    render(<NotesShortcutsHelp keymap="vim" />);
    act(() => {
      fireEvent.keyDown(window, modSlash);
    });
    const dialog = screen.getByRole("dialog");
    expect(dialog).not.toHaveTextContent("Ctrl+B");
    expect(dialog).toHaveTextContent("Ctrl+M");
  });

  it("lists only the read-only keys on a read-only mount", () => {
    render(<NotesShortcutsHelp keymap="default" readOnly />);
    act(() => {
      fireEvent.keyDown(window, modSlash);
    });
    const dialog = screen.getByRole("dialog");
    expect(dialog).not.toHaveTextContent("Ctrl+B");
    expect(dialog).not.toHaveTextContent("Undo");
    expect(dialog).toHaveTextContent("Zoom in");
    expect(dialog).toHaveTextContent("Ctrl+F");
  });
});
