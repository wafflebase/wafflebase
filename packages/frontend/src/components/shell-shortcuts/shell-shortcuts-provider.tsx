import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMatch } from "react-router-dom";
import { formatCombo } from "@wafflebase/core/keymap";

import { ShortcutsHelpDialog } from "@/components/shortcuts-help-dialog";
import { modalSurfaceOpen } from "@/components/quick-switcher/mod-k";
import {
  isShellHelpKey,
  shellShortcutCategories,
  shellShortcutItems,
} from "./catalog";
import {
  ShellShortcutsContext,
  type ShellShortcutsApi,
} from "./use-shell-shortcuts";

/**
 * Mod+/ on the workspace shell's routes (home, documents, templates, trash,
 * settings…) opens the shell's shortcut sheet (docs/design/keyboard-shortcuts.md).
 *
 * Editors sit outside the shell and bind their own. Chat sits inside it
 * with its own sheet, so its route is left to it; any other page that
 * handles the chord first (`defaultPrevented`) wins as well.
 */
export function ShellShortcutsProvider({
  quickSwitcher,
  children,
}: {
  /** Whether the route has the quick switcher, so the sheet lists it. */
  quickSwitcher: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const pageOwnsSheet = !!useMatch("/w/:workspaceId/chat/*");

  useEffect(() => {
    if (pageOwnsSheet) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isShellHelpKey(e) || e.repeat) return;
      e.preventDefault();
      // A second Mod+/ closes it; never on top of another dialog or menu.
      setOpen((was) => (was ? false : !modalSurfaceOpen()));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pageOwnsSheet]);

  const api = useMemo<ShellShortcutsApi>(() => ({ open: () => setOpen(true) }), []);

  return (
    <ShellShortcutsContext.Provider value={api}>
      {children}
      <ShortcutsHelpDialog
        open={open}
        onOpenChange={setOpen}
        shortcuts={shellShortcutItems({ quickSwitcher })}
        categoryOrder={shellShortcutCategories()}
        formatCombo={formatCombo}
      />
    </ShellShortcutsContext.Provider>
  );
}
