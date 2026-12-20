import {
  isImeKeyEvent,
  matchesCombo,
  parseCombo,
} from "@wafflebase/core/keymap";

import type { ShortcutItem } from "@/components/shortcuts-help-dialog";
import { QUICK_SWITCHER_SHORTCUT } from "@/components/quick-switcher/mod-k";
import { SIDEBAR_KEYBOARD_SHORTCUT } from "@/components/ui/sidebar";
import { shellShortcutsMessages } from "./messages";

/** The shell's own sheet chord, as every editor binds it. */
export const SHELL_HELP_SHORTCUT = "Mod+/";
const HELP_COMBO = parseCombo(SHELL_HELP_SHORTCUT);

/**
 * Whether the event asks for the shell's shortcut sheet. An event something
 * else already handled (a page with its own sheet), or one inside an IME
 * composition, is left alone.
 */
export function isShellHelpKey(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || isImeKeyEvent(e)) return false;
  return matchesCombo(e, HELP_COMBO);
}

export const SHELL_SHORTCUT_CATEGORIES = [
  "general",
  "documents",
  "quickLook",
  "quickSwitcher",
] as const;

type Category = (typeof SHELL_SHORTCUT_CATEGORIES)[number];
type Row = keyof ReturnType<typeof shellShortcutsMessages>["rows"];

export interface ShellShortcutDef {
  category: Category;
  keys: ReadonlyArray<string>;
  description: Row;
}

/**
 * The workspace shell's Mod+/ sheet (docs/design/keyboard-shortcuts.md):
 * the shell's chords, then the keys of the documents list
 * (`use-list-keyboard.ts`), its quick look and the quick switcher. Each row
 * is a binding that exists; `catalog.test.ts` checks the chords against
 * their matchers.
 */
export const SHELL_SHORTCUTS: ReadonlyArray<ShellShortcutDef> = [
  { category: "general", keys: [QUICK_SWITCHER_SHORTCUT], description: "quickSwitcher" },
  { category: "general", keys: [SIDEBAR_KEYBOARD_SHORTCUT], description: "toggleSidebar" },
  { category: "general", keys: [SHELL_HELP_SHORTCUT], description: "showShortcuts" },

  { category: "documents", keys: ["/"], description: "search" },
  { category: "documents", keys: ["ArrowUp", "ArrowDown"], description: "moveRow" },
  { category: "documents", keys: ["Home", "End"], description: "firstLastRow" },
  { category: "documents", keys: ["Shift+ArrowUp", "Shift+ArrowDown"], description: "extendSelection" },
  { category: "documents", keys: ["Enter"], description: "openRow" },
  { category: "documents", keys: ["Space"], description: "quickLook" },
  { category: "documents", keys: ["Shift+Space"], description: "selectRow" },
  { category: "documents", keys: ["Delete", "Backspace"], description: "deleteRow" },
  { category: "documents", keys: ["F2"], description: "renameRow" },
  { category: "documents", keys: ["Esc"], description: "clearSearch" },

  { category: "quickLook", keys: ["ArrowLeft", "ArrowRight"], description: "prevNextDocument" },
  { category: "quickLook", keys: ["Enter"], description: "openDocument" },
  { category: "quickLook", keys: ["Esc"], description: "close" },

  { category: "quickSwitcher", keys: ["ArrowUp", "ArrowDown"], description: "moveResult" },
  { category: "quickSwitcher", keys: ["Home", "End"], description: "firstLastResult" },
  { category: "quickSwitcher", keys: ["Enter"], description: "openResult" },
  { category: "quickSwitcher", keys: ["Esc"], description: "close" },
];

/**
 * The sheet's rows in the UI language. Without a workspace there is no
 * quick switcher, so its rows drop out.
 */
export function shellShortcutItems({
  quickSwitcher,
}: {
  quickSwitcher: boolean;
}): ShortcutItem[] {
  const t = shellShortcutsMessages();
  return SHELL_SHORTCUTS.filter(
    (s) =>
      quickSwitcher ||
      (s.category !== "quickSwitcher" &&
        !s.keys.includes(QUICK_SWITCHER_SHORTCUT)),
  ).map((s) => ({
    category: t.categories[s.category],
    keys: s.keys,
    description: t.rows[s.description],
  }));
}

/** The sheet's section order in the UI language. */
export function shellShortcutCategories(): string[] {
  const t = shellShortcutsMessages();
  return SHELL_SHORTCUT_CATEGORIES.map((c) => t.categories[c]);
}
