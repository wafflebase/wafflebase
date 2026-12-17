/**
 * Single source of truth for the keyboard shortcuts shipped by the
 * sheets editor. The runtime bindings live in `worksheet.ts` (keyRules
 * via `runKeyRules`); this catalog drives the help modal opened by
 * Cmd/Ctrl+/.
 *
 * Keys use platform-neutral tokens:
 *   - `Mod`  — Cmd on macOS, Ctrl elsewhere
 *   - `Shift`, `Alt`
 *   - `Ctrl`  — the Control key on every platform (Google binds a few
 *               chords to Ctrl even on macOS, where Cmd+Space is the OS's)
 *   - Named keys (`Enter`, `Tab`, `Esc`, `Arrow ↑`, …)
 *   - Printable letters in upper case (`A`, `B`, …)
 *
 * A combo is a `+`-joined string; alternative combos are an array.
 *
 * Category and description labels live in `shortcuts.messages.ts`; read them
 * at render time through `localizedShortcuts()` and `shortcutCategoryLabel()`.
 */
import {
  sheetsShortcutsMessages,
  type ShortcutId,
} from './shortcuts.messages';

export type { ShortcutId } from './shortcuts.messages';

export type ShortcutCategory =
  | 'Navigation'
  | 'Selection'
  | 'Editing'
  | 'Clipboard'
  | 'Format'
  | 'Find'
  | 'Comments'
  | 'History'
  | 'View'
  | 'Help';

export interface ShortcutEntry {
  category: ShortcutCategory;
  keys: ReadonlyArray<string>;
  /** Key into `sheetsShortcutsMessages().descriptions`. */
  id: ShortcutId;
}

export const SHORTCUTS: ReadonlyArray<ShortcutEntry> = [
  // Navigation ---------------------------------------------------------
  { category: 'Navigation', keys: ['Arrow ←/→/↑/↓'],          id: 'moveActiveCell' },
  { category: 'Navigation', keys: ['Tab', 'Shift+Tab'],       id: 'moveNextPrevious' },
  { category: 'Navigation', keys: ['Enter'],                  id: 'confirmAndMoveDown' },
  { category: 'Navigation', keys: ['Tab … Enter'],            id: 'returnToTabStart' },
  { category: 'Navigation', keys: ['Mod+Arrow ←/→/↑/↓'],      id: 'jumpToEdge' },

  // Selection ----------------------------------------------------------
  { category: 'Selection', keys: ['Mod+A'],                   id: 'selectAll' },
  { category: 'Selection', keys: ['Shift+Arrow ←/→/↑/↓'],     id: 'extendSelection' },
  { category: 'Selection', keys: ['Shift+Space'],             id: 'selectRow' },
  { category: 'Selection', keys: ['Ctrl+Space'],              id: 'selectColumn' },

  // Editing ------------------------------------------------------------
  { category: 'Editing', keys: ['Enter'],                     id: 'editCell' },
  { category: 'Editing', keys: ['F2'],                        id: 'editCellKeep' },
  { category: 'Editing', keys: ['Mod+D'],                     id: 'fillDown' },
  { category: 'Editing', keys: ['Mod+R'],                     id: 'fillRight' },
  { category: 'Editing', keys: ['Esc'],                       id: 'cancelEdit' },
  { category: 'Editing', keys: ['Delete', 'Backspace'],       id: 'clearContents' },
  { category: 'Editing', keys: ['Mod+Shift+M'],               id: 'toggleMerge' },
  { category: 'Editing', keys: ['Mod+Click'],                 id: 'openLinkUnderPointer' },
  { category: 'Editing', keys: ['Alt+Enter'],                 id: 'openLinksInCell' },

  // Clipboard ----------------------------------------------------------
  { category: 'Clipboard', keys: ['Mod+C'],              id: 'copy' },
  { category: 'Clipboard', keys: ['Mod+X'],              id: 'cut' },
  { category: 'Clipboard', keys: ['Mod+V'],              id: 'paste' },

  // Format -------------------------------------------------------------
  { category: 'Format', keys: ['Mod+B'],                 id: 'bold' },
  { category: 'Format', keys: ['Mod+I'],                 id: 'italic' },
  { category: 'Format', keys: ['Mod+U'],                 id: 'underline' },
  { category: 'Format', keys: ['Mod+Shift+S'],           id: 'strikethrough' },

  // Find ---------------------------------------------------------------
  { category: 'Find', keys: ['Mod+F'],                   id: 'find' },

  // Comments -----------------------------------------------------------
  { category: 'Comments', keys: ['Mod+Alt+M'],           id: 'insertComment' },
  { category: 'Comments', keys: ['Mod+Alt+Shift+M'],     id: 'toggleCommentsPanel' },

  // History ------------------------------------------------------------
  { category: 'History', keys: ['Mod+Z'],                id: 'undo' },
  { category: 'History', keys: ['Mod+Shift+Z', 'Mod+Y'], id: 'redo' },

  // View ---------------------------------------------------------------
  // Bound by the frontend zoom kit (`useZoomShortcuts`), not worksheet.ts.
  { category: 'View', keys: ['Mod+='],                  id: 'zoomIn' },
  { category: 'View', keys: ['Mod+-'],                  id: 'zoomOut' },
  { category: 'View', keys: ['Mod+0'],                  id: 'resetZoom' },

  // Help ---------------------------------------------------------------
  { category: 'Help', keys: ['Mod+/'],                   id: 'showShortcuts' },
];

/** A category's heading in the UI language. */
export function shortcutCategoryLabel(category: ShortcutCategory): string {
  return sheetsShortcutsMessages().categories[category];
}

/** The catalog with its labels in the UI language, for the help dialog. */
export function localizedShortcuts(): ReadonlyArray<{
  category: ShortcutCategory;
  categoryLabel: string;
  keys: ReadonlyArray<string>;
  description: string;
}> {
  const t = sheetsShortcutsMessages();
  return SHORTCUTS.map((entry) => ({
    category: entry.category,
    categoryLabel: t.categories[entry.category],
    keys: entry.keys,
    description: t.descriptions[entry.id],
  }));
}

/**
 * Render a combo string for display, rewriting `Mod` to the
 * platform-correct symbol. Pure helper so the function stays testable.
 */
export function formatCombo(combo: string, isMac: boolean): string {
  const mod = isMac ? '⌘' : 'Ctrl';
  return combo
    .split('+')
    .map((part) => part.trim())
    .map((part) => {
      if (part === 'Mod') return mod;
      if (part === 'Ctrl') return isMac ? '⌃' : 'Ctrl';
      if (part === 'Shift') return isMac ? '⇧' : 'Shift';
      if (part === 'Alt') return isMac ? '⌥' : 'Alt';
      return part;
    })
    .join(isMac ? '' : '+');
}
