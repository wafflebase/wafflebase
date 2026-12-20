import { useEffect, useState } from "react";
import {
  NOTE_SHORTCUT_CATEGORIES,
  noteShortcutCategoryLabel,
  noteShortcuts,
  type NoteKeymap,
} from "@wafflebase/notes";
import {
  formatCombo,
  isImeKeyEvent,
  matchesCombo,
} from "@wafflebase/core/keymap";

import { ShortcutsHelpDialog } from "@/components/shortcuts-help-dialog";
import { modalSurfaceOpen } from "@/components/quick-switcher/mod-k";
import { notesMessages } from "./messages";

/**
 * The note editor's shortcut sheet, toggled by Mod+/ anywhere on the page
 * (docs/design/keyboard-shortcuts.md). The editor leaves Mod+/ unhandled for
 * this (it drops CodeMirror's toggle-comment binding). A key something else
 * took — the chat panel's own sheet, an IME — is left alone, and the sheet
 * does not open over another dialog or menu.
 *
 * Lists the keys of the active keymap: vim takes most Ctrl chords off the Mac.
 */
export function NotesShortcutsHelp({ keymap }: { keymap: NoteKeymap }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isImeKeyEvent(e)) return;
      if (!matchesCombo(e, { key: "/", mod: true })) return;
      e.preventDefault();
      setOpen((wasOpen) => (wasOpen ? false : !modalSurfaceOpen()));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <ShortcutsHelpDialog
      open={open}
      onOpenChange={setOpen}
      title={notesMessages().keyboardShortcuts}
      shortcuts={noteShortcuts(keymap)}
      categoryOrder={NOTE_SHORTCUT_CATEGORIES}
      categoryLabel={noteShortcutCategoryLabel}
      formatCombo={formatCombo}
    />
  );
}
