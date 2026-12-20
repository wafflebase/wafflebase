/**
 * Single source of truth for the keyboard shortcuts shipped by the
 * sheets editor. `SHEET_KEYS` holds the combos the runtime binds — the
 * worksheet's grid and editor keymaps (`worksheet.ts`) and the frontend
 * sheet view match against these very arrays — and the catalog below,
 * which drives the help modal opened by Mod+/, is built from them, so the
 * sheet cannot advertise a chord that does nothing.
 *
 * Keys use the platform-neutral tokens of `@wafflebase/core/keymap`:
 *   - `Mod`  — Cmd on macOS, Ctrl elsewhere
 *   - `Shift`, `Alt`
 *   - `Ctrl`  — the Control key on every platform (Google binds a few
 *               chords to Ctrl even on macOS, where Cmd+Space is the OS's)
 *   - Named keys (`Enter`, `Tab`, `Esc`, `Home`, `PageDown`, `Up`, …)
 *   - Printable keys in upper case (`A`, `B`, `;`, …)
 *
 * A combo is a `+`-joined string; alternative combos are an array. A few
 * catalog rows (`Arrow ←/→/↑/↓`) are prose: the arrow rules are one
 * predicate per direction, not one combo.
 *
 * Category and description labels live in `shortcuts.messages.ts`; read them
 * at render time through `localizedShortcuts()` and `shortcutCategoryLabel()`.
 */
import {
  sheetsShortcutsMessages,
  type ShortcutId,
} from './shortcuts.messages';

export type { ShortcutId } from './shortcuts.messages';
export { formatCombo } from '@wafflebase/core/keymap';

/**
 * The combos the sheets editor binds, by action. Google Sheets parity
 * (PRODUCT.md); the first combo of each list is the one tooltips show.
 */
export const SHEET_KEYS = {
  // Grid navigation
  prevSheet: ['Alt+Up'],
  nextSheet: ['Alt+Down'],
  rowStart: ['Home'],
  rowEnd: ['End'],
  sheetStart: ['Mod+Home'],
  sheetEnd: ['Mod+End'],
  pageUp: ['PageUp'],
  pageDown: ['PageDown'],
  scrollToActiveCell: ['Mod+Backspace'],
  // Selection
  selectAll: ['Mod+A'],
  selectRow: ['Shift+Space'],
  selectColumn: ['Ctrl+Space'],
  // Editing
  editCellKeep: ['F2'],
  fillDown: ['Mod+D'],
  fillRight: ['Mod+R'],
  cancelEdit: ['Esc'],
  clearContents: ['Delete', 'Backspace'],
  toggleMerge: ['Mod+Shift+M'],
  openLinksInCell: ['Alt+Enter'],
  insertDate: ['Mod+;'],
  insertTime: ['Mod+Shift+;'],
  toggleCheckbox: ['Space'],
  openDropdown: ['Alt+Down'],
  // While editing a cell
  insertLineBreak: ['Alt+Enter', 'Mod+Enter'],
  toggleReference: ['F4'],
  // Clipboard
  copy: ['Mod+C'],
  cut: ['Mod+X'],
  paste: ['Mod+V'],
  pasteValues: ['Mod+Shift+V'],
  // Format
  bold: ['Mod+B'],
  italic: ['Mod+I'],
  underline: ['Mod+U'],
  strikethrough: ['Mod+Shift+X', 'Alt+Shift+5'],
  clearFormatting: ['Mod+\\'],
  alignLeft: ['Mod+Shift+L'],
  alignCenter: ['Mod+Shift+E'],
  alignRight: ['Mod+Shift+R'],
  // History
  undo: ['Mod+Z'],
  redo: ['Mod+Shift+Z', 'Mod+Y'],
  // Bound by the frontend sheet view, not worksheet.ts.
  find: ['Mod+F'],
  insertComment: ['Mod+Alt+M'],
  toggleCommentsPanel: ['Mod+Alt+Shift+M'],
  showShortcuts: ['Mod+/'],
  // Bound by the frontend zoom kit (`useZoomShortcuts`).
  zoomIn: ['Mod+='],
  zoomOut: ['Mod+-'],
  resetZoom: ['Mod+0'],
} as const satisfies Record<string, ReadonlyArray<string>>;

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

const K = SHEET_KEYS;

export const SHORTCUTS: ReadonlyArray<ShortcutEntry> = [
  // Navigation ---------------------------------------------------------
  { category: 'Navigation', keys: ['Arrow ←/→/↑/↓'],          id: 'moveActiveCell' },
  { category: 'Navigation', keys: ['Tab', 'Shift+Tab'],       id: 'moveNextPrevious' },
  { category: 'Navigation', keys: ['Enter'],                  id: 'confirmAndMoveDown' },
  { category: 'Navigation', keys: ['Tab … Enter'],            id: 'returnToTabStart' },
  { category: 'Navigation', keys: ['Mod+Arrow ←/→/↑/↓'],      id: 'jumpToEdge' },
  { category: 'Navigation', keys: K.rowStart,                 id: 'rowStart' },
  { category: 'Navigation', keys: K.rowEnd,                   id: 'rowEnd' },
  { category: 'Navigation', keys: K.sheetStart,               id: 'sheetStart' },
  { category: 'Navigation', keys: K.sheetEnd,                 id: 'sheetEnd' },
  { category: 'Navigation', keys: K.pageUp,                   id: 'pageUp' },
  { category: 'Navigation', keys: K.pageDown,                 id: 'pageDown' },
  { category: 'Navigation', keys: K.scrollToActiveCell,       id: 'scrollToActiveCell' },
  { category: 'Navigation', keys: K.prevSheet,                id: 'prevSheet' },
  { category: 'Navigation', keys: K.nextSheet,                id: 'nextSheet' },

  // Selection ----------------------------------------------------------
  { category: 'Selection', keys: K.selectAll,                 id: 'selectAll' },
  { category: 'Selection', keys: ['Shift+Arrow ←/→/↑/↓'],     id: 'extendSelection' },
  { category: 'Selection', keys: ['Mod+Shift+Arrow ←/→/↑/↓'], id: 'extendToEdge' },
  { category: 'Selection', keys: K.selectRow,                 id: 'selectRow' },
  { category: 'Selection', keys: K.selectColumn,              id: 'selectColumn' },

  // Editing ------------------------------------------------------------
  { category: 'Editing', keys: ['Enter'],                     id: 'editCell' },
  { category: 'Editing', keys: K.editCellKeep,                id: 'editCellKeep' },
  { category: 'Editing', keys: K.insertLineBreak,             id: 'insertLineBreak' },
  { category: 'Editing', keys: K.toggleReference,             id: 'toggleReference' },
  { category: 'Editing', keys: K.fillDown,                    id: 'fillDown' },
  { category: 'Editing', keys: K.fillRight,                   id: 'fillRight' },
  { category: 'Editing', keys: K.insertDate,                  id: 'insertDate' },
  { category: 'Editing', keys: K.insertTime,                  id: 'insertTime' },
  { category: 'Editing', keys: K.cancelEdit,                  id: 'cancelEdit' },
  { category: 'Editing', keys: K.clearContents,               id: 'clearContents' },
  { category: 'Editing', keys: K.toggleCheckbox,              id: 'toggleCheckbox' },
  { category: 'Editing', keys: K.openDropdown,                id: 'openDropdown' },
  { category: 'Editing', keys: K.toggleMerge,                 id: 'toggleMerge' },
  { category: 'Editing', keys: ['Mod+Click'],                 id: 'openLinkUnderPointer' },
  { category: 'Editing', keys: K.openLinksInCell,             id: 'openLinksInCell' },

  // Clipboard ----------------------------------------------------------
  { category: 'Clipboard', keys: K.copy,                      id: 'copy' },
  { category: 'Clipboard', keys: K.cut,                       id: 'cut' },
  { category: 'Clipboard', keys: K.paste,                     id: 'paste' },
  { category: 'Clipboard', keys: K.pasteValues,               id: 'pasteValues' },

  // Format -------------------------------------------------------------
  { category: 'Format', keys: K.bold,                         id: 'bold' },
  { category: 'Format', keys: K.italic,                       id: 'italic' },
  { category: 'Format', keys: K.underline,                    id: 'underline' },
  { category: 'Format', keys: K.strikethrough,                id: 'strikethrough' },
  { category: 'Format', keys: K.alignLeft,                    id: 'alignLeft' },
  { category: 'Format', keys: K.alignCenter,                  id: 'alignCenter' },
  { category: 'Format', keys: K.alignRight,                   id: 'alignRight' },
  { category: 'Format', keys: K.clearFormatting,              id: 'clearFormatting' },

  // Find ---------------------------------------------------------------
  { category: 'Find', keys: K.find,                           id: 'find' },

  // Comments -----------------------------------------------------------
  { category: 'Comments', keys: K.insertComment,              id: 'insertComment' },
  { category: 'Comments', keys: K.toggleCommentsPanel,        id: 'toggleCommentsPanel' },

  // History ------------------------------------------------------------
  { category: 'History', keys: K.undo,                        id: 'undo' },
  { category: 'History', keys: K.redo,                        id: 'redo' },

  // View ---------------------------------------------------------------
  { category: 'View', keys: K.zoomIn,                         id: 'zoomIn' },
  { category: 'View', keys: K.zoomOut,                        id: 'zoomOut' },
  { category: 'View', keys: K.resetZoom,                      id: 'resetZoom' },

  // Help ---------------------------------------------------------------
  { category: 'Help', keys: K.showShortcuts,                  id: 'showShortcuts' },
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
