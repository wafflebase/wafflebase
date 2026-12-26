/**
 * `NotesToolbar` mobile layout.
 *
 * The toolbar renders 18 controls and its `Toolbar` root is `overflow-x-auto`,
 * so on a phone nothing was clipped — the strip scrolled sideways instead, and
 * the `ml-auto` view-mode / keymap group was pushed past the right edge. These
 * tests pin the fix: below the mobile breakpoint the list and insert controls
 * leave the strip for an overflow menu, and `Split` (a fixed 50/50 pane layout,
 * ~187px per pane on a 375px screen) gives way to Edit / Done.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  NoteEditorAPI,
  NoteInlineFormats,
  NoteKeymap,
  NoteViewMode,
} from "@wafflebase/notes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NotesToolbar } from "./notes-toolbar";
import {
  ZOOM_RANGES,
  createZoomController,
  type ZoomController,
} from "@/app/shared/zoom";

// jsdom ships no matchMedia; `useIsMobile()` subscribes to it and then reads
// `window.innerWidth` for the actual value, so the width is what each test
// varies. jsdom defaults to 1024 (desktop).
if (typeof window.matchMedia !== "function") {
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

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
}

const FORMATS: NoteInlineFormats = {
  bold: false,
  italic: false,
  strikethrough: false,
  code: false,
  link: false,
  list: null,
  canIndent: true,
  canOutdent: true,
  heading: 0,
};

/** Smallest editor that leaves every toolbar control enabled and clickable. */
function stubEditor(): NoteEditorAPI {
  return {
    getActiveFormats: () => FORMATS,
    onSelectionChange: () => {},
    canUndo: () => true,
    canRedo: () => true,
    canInsertImage: () => true,
    undo: vi.fn(),
    redo: vi.fn(),
    setHeading: vi.fn(),
    toggleBold: vi.fn(),
    toggleItalic: vi.fn(),
    toggleStrikethrough: vi.fn(),
    toggleInlineCode: vi.fn(),
    toggleLink: vi.fn(),
    toggleQuote: vi.fn(),
    insertCodeBlock: vi.fn(),
    insertFoldout: vi.fn(),
    insertTable: vi.fn(),
    toggleBulletList: vi.fn(),
    toggleOrderedList: vi.fn(),
    toggleTaskList: vi.fn(),
    indentList: vi.fn(),
    outdentList: vi.fn(),
    insertImageFiles: vi.fn(),
    startEditing: vi.fn(),
    focus: vi.fn(),
  } as unknown as NoteEditorAPI;
}

function renderToolbar(
  editor: NoteEditorAPI,
  onModeChange = vi.fn(),
  {
    mode = "edit",
    keymap = "default",
    onKeymapChange = vi.fn(),
    showCursors = true,
    onShowCursorsChange = vi.fn(),
    readOnly = false,
    zoomController,
  }: {
    mode?: NoteViewMode;
    keymap?: NoteKeymap;
    onKeymapChange?: (k: NoteKeymap) => void;
    showCursors?: boolean;
    onShowCursorsChange?: (show: boolean) => void;
    readOnly?: boolean;
    zoomController?: ZoomController;
  } = {},
) {
  render(
    <TooltipProvider>
      <NotesToolbar
        mode={mode}
        onModeChange={onModeChange}
        keymap={keymap}
        onKeymapChange={onKeymapChange}
        showAuthors={false}
        onShowAuthorsChange={vi.fn()}
        showCursors={showCursors}
        onShowCursorsChange={onShowCursorsChange}
        editor={editor}
        readOnly={readOnly}
        zoomController={zoomController}
      />
    </TooltipProvider>,
  );
  return { onModeChange, onShowCursorsChange };
}

/** The toolbar strip itself, excluding anything Radix portals out of it. */
function strip() {
  return screen.getByRole("toolbar", { name: "Note toolbar" });
}

// Controls that stay inline at every width, and the ones that move.
const ALWAYS_INLINE = ["Undo", "Redo", "Bold", "Italic", "Strikethrough"];
// On a phone Strikethrough moves into the overflow menu so the strip fits
// beside the pinned More / Preview / Editor settings controls.
const PHONE_INLINE = ALWAYS_INLINE.filter((l) => l !== "Strikethrough");
const MOVES_TO_MENU = [
  "Bullet list",
  "Numbered list",
  "Checkbox",
  "Indent",
  "Outdent",
  "Link",
  "Quote",
  "Code block",
  "Foldout",
];

beforeEach(() => {
  setViewportWidth(1024);
});

describe("NotesToolbar on a desktop viewport", () => {
  it("keeps every formatting control inline", () => {
    renderToolbar(stubEditor());
    for (const label of [...ALWAYS_INLINE, ...MOVES_TO_MENU]) {
      expect(
        within(strip()).getByRole("button", { name: label }),
      ).toBeDefined();
    }
    expect(
      within(strip()).getByRole("button", { name: "Insert table" }),
    ).toBeDefined();
    expect(
      within(strip()).getByRole("button", { name: "Insert image" }),
    ).toBeDefined();
  });

  it("offers no overflow menu", () => {
    renderToolbar(stubEditor());
    expect(
      within(strip()).queryByRole("button", {
        name: "More formatting options",
      }),
    ).toBeNull();
  });

  it("shows Editor / Split / Preview as toggles, the current one pressed", () => {
    renderToolbar(stubEditor());
    const group = within(strip()).getByRole("group", { name: "View mode" });
    for (const label of ["Editor", "Split", "Preview"]) {
      expect(within(group).getByRole("button", { name: label })).toBeDefined();
    }
    expect(
      within(group)
        .getByRole("button", { name: "Editor" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  // An unfolded foldable (640–767px) is not a phone, but the sidebar leaves
  // Split two ~200px panes, and the hosts demote a stored `both` there.
  it("offers Split only from the dock width", () => {
    setViewportWidth(700);
    renderToolbar(stubEditor());
    let group = within(strip()).getByRole("group", { name: "View mode" });
    expect(within(group).queryByRole("button", { name: "Split" })).toBeNull();
    expect(within(group).getByRole("button", { name: "Editor" })).toBeDefined();
    expect(within(group).getByRole("button", { name: "Preview" })).toBeDefined();
    cleanup();

    setViewportWidth(800);
    renderToolbar(stubEditor());
    group = within(strip()).getByRole("group", { name: "View mode" });
    expect(within(group).getByRole("button", { name: "Split" })).toBeDefined();
  });

  it("reports a picked mode, and not a re-picked one", async () => {
    // `mode` is the *effective* mode. Echoing it back on a click that changed
    // nothing would persist whatever the host demoted it to.
    const user = userEvent.setup();
    const onModeChange = vi.fn();
    renderToolbar(stubEditor(), onModeChange);
    const group = within(strip()).getByRole("group", { name: "View mode" });

    await user.click(within(group).getByRole("button", { name: "Editor" }));
    expect(onModeChange).not.toHaveBeenCalled();
    await user.click(within(group).getByRole("button", { name: "Split" }));
    expect(onModeChange).toHaveBeenCalledWith("both");
  });

  it("names each formatting shortcut on its control", () => {
    renderToolbar(stubEditor());
    // jsdom is not a Mac, so the chord is Control-based.
    const expected: Record<string, string> = {
      Bold: "Control+B",
      Italic: "Control+I",
      Strikethrough: "Control+Shift+X",
      Link: "Control+K",
      "Numbered list": "Control+Shift+7",
      "Bullet list": "Control+Shift+8",
      Checkbox: "Control+Shift+9",
      "Inline code": "Control+E",
      Quote: "Control+Shift+.",
      "Code block": "Control+Alt+C",
      Indent: "Control+]",
      Outdent: "Control+[",
      Undo: "Control+Z",
      Redo: "Control+Shift+Z",
    };
    for (const [label, chord] of Object.entries(expected)) {
      expect(
        within(strip())
          .getByRole("button", { name: label })
          .getAttribute("aria-keyshortcuts"),
      ).toBe(chord);
    }
  });

  it("toggles inline code from its button", async () => {
    const user = userEvent.setup();
    const editor = stubEditor();
    renderToolbar(editor);
    await user.click(within(strip()).getByRole("button", { name: "Inline code" }));
    expect(editor.toggleInlineCode).toHaveBeenCalledTimes(1);
  });

  it("advertises no Ctrl shortcut in vim mode, which leaves them to vim", () => {
    renderToolbar(stubEditor(), vi.fn(), { keymap: "vim" });
    expect(
      within(strip())
        .getByRole("button", { name: "Bold" })
        .hasAttribute("aria-keyshortcuts"),
    ).toBe(false);
  });

  it("applies a heading level from the text style menu", async () => {
    const user = userEvent.setup();
    const editor = stubEditor();
    renderToolbar(editor);

    await user.click(
      within(strip()).getByRole("button", { name: "Text style: Normal text" }),
    );
    await user.click(
      screen.getByRole("menuitemcheckbox", { name: /^Heading 2/ }),
    );

    expect(editor.setHeading).toHaveBeenCalledWith(2);
    // Focus goes back to the source, not to the menu trigger.
    expect(editor.focus).toHaveBeenCalled();
  });

  it("switches the keyboard mode from the editor settings menu", async () => {
    const user = userEvent.setup();
    const onKeymapChange = vi.fn();
    renderToolbar(stubEditor(), vi.fn(), { onKeymapChange });

    await user.click(
      within(strip()).getByRole("button", { name: "Editor settings" }),
    );
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Default" }));
    expect(onKeymapChange).not.toHaveBeenCalled();

    await user.click(
      within(strip()).getByRole("button", { name: "Editor settings" }),
    );
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Vim" }));
    expect(onKeymapChange).toHaveBeenCalledWith("vim");
  });

  // The preview's presence layer, checked by default and turned off from the
  // same menu. Rendered on a read-only mount too — a viewer is exactly who is
  // watching someone present — which is why a mount that hands it no handler
  // gets the uncontrolled fallback below rather than a broken item.
  it("turns the preview's participant cursors off from the settings menu", async () => {
    const user = userEvent.setup();
    const onShowCursorsChange = vi.fn();
    renderToolbar(stubEditor(), vi.fn(), { onShowCursorsChange });

    await user.click(
      within(strip()).getByRole("button", { name: "Editor settings" }),
    );
    const item = screen.getByRole("menuitemcheckbox", { name: "Show cursors" });
    expect(item.getAttribute("aria-checked")).toBe("true");
    await user.click(item);
    expect(onShowCursorsChange).toHaveBeenCalledWith(false);
  });

  it("offers the cursors toggle on a read-only mount as well", async () => {
    const user = userEvent.setup();
    const onShowCursorsChange = vi.fn();
    renderToolbar(stubEditor(), vi.fn(), {
      readOnly: true,
      mode: "view",
      showCursors: false,
      onShowCursorsChange,
    });

    await user.click(
      within(strip()).getByRole("button", { name: "Editor settings" }),
    );
    await user.click(
      screen.getByRole("menuitemcheckbox", { name: "Show cursors" }),
    );
    expect(onShowCursorsChange).toHaveBeenCalledWith(true);
  });

  // `shared-notes-layout.tsx` mounts this toolbar without the pair. Required,
  // the item there rendered unchecked while the markers were on and its click
  // called `undefined`; the fallback keeps it checked and sends the change to
  // the editor instead.
  it("drives the editor itself when given no cursors handler", async () => {
    const user = userEvent.setup();
    const setShowCursors = vi.fn();
    const editor = {
      ...stubEditor(),
      setShowCursors,
    } as unknown as NoteEditorAPI;
    render(
      <TooltipProvider>
        <NotesToolbar
          mode="edit"
          onModeChange={vi.fn()}
          keymap="default"
          onKeymapChange={vi.fn()}
          showAuthors={false}
          onShowAuthorsChange={vi.fn()}
          editor={editor}
        />
      </TooltipProvider>,
    );

    await user.click(
      within(strip()).getByRole("button", { name: "Editor settings" }),
    );
    const item = screen.getByRole("menuitemcheckbox", { name: "Show cursors" });
    expect(item.getAttribute("aria-checked")).toBe("true");

    await user.click(item);

    expect(setShowCursors).toHaveBeenCalledWith(false);
    // Re-opened, the item reflects the change it just made.
    await user.click(
      within(strip()).getByRole("button", { name: "Editor settings" }),
    );
    expect(
      screen
        .getByRole("menuitemcheckbox", { name: "Show cursors" })
        .getAttribute("aria-checked"),
    ).toBe("false");
  });

  // `NotesView` lists `readOnly` in its init effect's deps, so a share-link
  // role downgrade disposes the editor mid-session and builds a new one seeded
  // from the *stored* preference. Applied once from the click handler, the
  // fallback did not survive that: the markers came back on while this menu
  // still read "off".
  it("re-applies its own cursors setting to a replaced editor", async () => {
    const user = userEvent.setup();
    const first = { ...stubEditor(), setShowCursors: vi.fn() };
    const second = { ...stubEditor(), setShowCursors: vi.fn() };
    const unwired = (editor: NoteEditorAPI) => (
      <TooltipProvider>
        <NotesToolbar
          mode="edit"
          onModeChange={vi.fn()}
          keymap="default"
          onKeymapChange={vi.fn()}
          showAuthors={false}
          onShowAuthorsChange={vi.fn()}
          editor={editor}
        />
      </TooltipProvider>
    );
    const { rerender } = render(unwired(first as unknown as NoteEditorAPI));

    await user.click(
      within(strip()).getByRole("button", { name: "Editor settings" }),
    );
    await user.click(
      screen.getByRole("menuitemcheckbox", { name: "Show cursors" }),
    );
    expect(first.setShowCursors).toHaveBeenCalledWith(false);

    // The rebuild: a fresh editor arrives through `onEditorReady`, drawing
    // cursors because `NotesView` seeded it from the stored preference.
    rerender(unwired(second as unknown as NoteEditorAPI));

    expect(second.setShowCursors).toHaveBeenCalledWith(false);
    await user.click(
      within(strip()).getByRole("button", { name: "Editor settings" }),
    );
    expect(
      screen
        .getByRole("menuitemcheckbox", { name: "Show cursors" })
        .getAttribute("aria-checked"),
    ).toBe("false");
  });

  // Before the engine resolves, `editor` is null — the click used to reach
  // nothing at all and was then forgotten.
  it("applies a cursors change made before the editor is ready", async () => {
    const user = userEvent.setup();
    const editor = { ...stubEditor(), setShowCursors: vi.fn() };
    const unwired = (e: NoteEditorAPI | null) => (
      <TooltipProvider>
        <NotesToolbar
          mode="edit"
          onModeChange={vi.fn()}
          keymap="default"
          onKeymapChange={vi.fn()}
          showAuthors={false}
          onShowAuthorsChange={vi.fn()}
          editor={e}
        />
      </TooltipProvider>
    );
    const { rerender } = render(unwired(null));

    await user.click(
      within(strip()).getByRole("button", { name: "Editor settings" }),
    );
    await user.click(
      screen.getByRole("menuitemcheckbox", { name: "Show cursors" }),
    );

    rerender(unwired(editor as unknown as NoteEditorAPI));
    expect(editor.setShowCursors).toHaveBeenCalledWith(false);
  });
});

describe("NotesToolbar on a phone viewport", () => {
  beforeEach(() => {
    setViewportWidth(375);
  });

  it("keeps undo/redo and the inline text formats in the strip", () => {
    renderToolbar(stubEditor());
    for (const label of PHONE_INLINE) {
      expect(
        within(strip()).getByRole("button", { name: label }),
      ).toBeDefined();
    }
  });

  it("moves the list and insert controls out of the strip", () => {
    renderToolbar(stubEditor());
    for (const label of [
      ...MOVES_TO_MENU,
      "Strikethrough",
      "Insert table",
      "Insert image",
    ]) {
      expect(within(strip()).queryByRole("button", { name: label })).toBeNull();
    }
  });

  it("exposes the moved controls in the overflow menu", async () => {
    const user = userEvent.setup();
    const editor = stubEditor();
    renderToolbar(editor);

    await user.click(
      within(strip()).getByRole("button", { name: "More formatting options" }),
    );

    // The three list kinds are toggles, so they render as checkbox items.
    for (const label of [
      "Strikethrough",
      "Bullet list",
      "Numbered list",
      "Checkbox",
      "Link",
    ]) {
      expect(
        screen.getByRole("menuitemcheckbox", { name: label }),
      ).toBeDefined();
    }
    for (const label of [
      "Indent",
      "Outdent",
      "Quote",
      "Code block",
      "Foldout",
      "Table (3×3)",
      "Image",
    ]) {
      expect(screen.getByRole("menuitem", { name: label })).toBeDefined();
    }
  });

  it("drives the editor from an overflow menu item", async () => {
    const user = userEvent.setup();
    const editor = stubEditor();
    renderToolbar(editor);

    await user.click(
      within(strip()).getByRole("button", { name: "More formatting options" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Quote" }));

    expect(editor.toggleQuote).toHaveBeenCalledTimes(1);
  });

  it("returns focus to the editor when the overflow menu closes", async () => {
    // Radix's default is to focus the trigger again, which on a phone drops
    // the soft keyboard immediately after a formatting change.
    const user = userEvent.setup();
    const editor = stubEditor();
    renderToolbar(editor);

    await user.click(
      within(strip()).getByRole("button", { name: "More formatting options" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Quote" }));

    expect(editor.focus).toHaveBeenCalled();
  });

  it("inserts a 3×3 table from the overflow menu", async () => {
    const user = userEvent.setup();
    const editor = stubEditor();
    renderToolbar(editor);

    await user.click(
      within(strip()).getByRole("button", { name: "More formatting options" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Table (3×3)" }));

    expect(editor.insertTable).toHaveBeenCalledWith(3, 3);
  });

  it("ends an edit with Done, in place of the view modes", async () => {
    // Split is not offered on a phone: a two-pane split is ~187px a pane.
    const user = userEvent.setup();
    const onModeChange = vi.fn();
    renderToolbar(stubEditor(), onModeChange);

    for (const name of ["Split", "Editor", "Preview", "Edit"]) {
      expect(within(strip()).queryByRole("button", { name })).toBeNull();
    }
    await user.click(within(strip()).getByRole("button", { name: "Done" }));
    expect(onModeChange).toHaveBeenCalledWith("view");
  });

  it("starts an edit from Edit, focusing the source in the tap itself", async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const editor = stubEditor();
    vi.mocked(editor.startEditing).mockImplementation(() => void calls.push("focus"));
    renderToolbar(editor, vi.fn((m) => void calls.push(m)), { mode: "view" });

    expect(within(strip()).queryByRole("button", { name: "Undo" })).toBeNull();
    await user.click(within(strip()).getByRole("button", { name: "Edit" }));
    expect(calls).toEqual(["focus", "edit"]);
  });

  it("gives a viewer a Preview toggle and no Edit", async () => {
    const user = userEvent.setup();
    const onModeChange = vi.fn();
    renderToolbar(stubEditor(), onModeChange, { mode: "view", readOnly: true });

    expect(within(strip()).queryByRole("button", { name: "Edit" })).toBeNull();
    const preview = within(strip()).getByRole("button", { name: "Preview" });
    expect(preview.getAttribute("aria-pressed")).toBe("true");
    await user.click(preview);
    expect(onModeChange).toHaveBeenCalledWith("edit");
  });

  it("sits under the source while editing by touch, and keeps its focus", () => {
    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      ...matchMedia(query),
      matches: query === "(pointer: coarse)",
    })) as typeof window.matchMedia;
    try {
      renderToolbar(stubEditor());
      expect(strip().className).toContain("order-last");
      const undo = within(strip()).getByRole("button", { name: "Undo" });
      expect(fireEvent.mouseDown(undo)).toBe(false);
      cleanup();
      renderToolbar(stubEditor(), vi.fn(), { mode: "view" });
      expect(strip().className).not.toContain("order-last");
    } finally {
      window.matchMedia = matchMedia;
    }
  });

  it("keeps the text style picker on the strip, shortened", () => {
    renderToolbar(stubEditor());
    const trigger = within(strip()).getByRole("button", {
      name: "Text style: Normal text",
    });
    expect(trigger.textContent).toBe("Text");
  });
});

describe("NotesToolbar zoom", () => {
  const notesZoom = () => createZoomController({ range: ZOOM_RANGES.notes });

  it("pins the zoom level beside the view modes", () => {
    renderToolbar(stubEditor(), vi.fn(), { zoomController: notesZoom() });
    expect(
      within(strip()).getByRole("button", { name: "Zoom, 100%" }),
    ).toBeDefined();
  });

  it("offers the notes ladder and no Fit — a note reflows to any width", async () => {
    const user = userEvent.setup();
    const controller = notesZoom();
    renderToolbar(stubEditor(), vi.fn(), { zoomController: controller });

    await user.click(within(strip()).getByRole("button", { name: "Zoom, 100%" }));
    const items = screen
      .getAllByRole("menuitemradio")
      .map((item) => item.textContent);
    expect(items).toEqual(["75%", "90%", "100%", "125%", "150%", "200%"]);

    await user.click(screen.getByRole("menuitemradio", { name: "150%" }));
    expect(controller.get()).toBe(1.5);
  });

  it("stays on a read-only mount, where the formatting group is gone", () => {
    renderToolbar(stubEditor(), vi.fn(), {
      readOnly: true,
      mode: "view",
      zoomController: notesZoom(),
    });
    expect(
      within(strip()).getByRole("button", { name: "Zoom, 100%" }),
    ).toBeDefined();
  });

  // On a phone the zoom trigger is a 66px control in a 393px row: ahead of
  // the formatting strip it pushed Bold and Italic off screen, though pinch
  // is the phone's main way in. It goes last in the scrolling strip.
  it("sits after the formatting buttons on a phone", () => {
    setViewportWidth(375);
    renderToolbar(stubEditor(), vi.fn(), { zoomController: notesZoom() });
    const zoom = within(strip()).getByRole("button", { name: "Zoom, 100%" });
    // The formatting strip is the one holding Undo; the pinned right-hand
    // cluster (Preview, settings) must not carry the zoom trigger.
    const formatting = within(strip()).getByRole("button", { name: "Undo" })
      .parentElement!;
    expect(formatting.contains(zoom)).toBe(true);
    const bold = within(formatting).getByRole("button", { name: /^Bold/ });
    expect(
      bold.compareDocumentPosition(zoom) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("stays on a phone, where pinch is the other way in", () => {
    setViewportWidth(375);
    renderToolbar(stubEditor(), vi.fn(), { zoomController: notesZoom() });
    expect(
      within(strip()).getByRole("button", { name: "Zoom, 100%" }),
    ).toBeDefined();
  });
});
