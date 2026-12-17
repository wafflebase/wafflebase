/**
 * Single source of truth for the keyboard shortcuts shipped by the
 * docs editor. The runtime bindings live in `text-editor.ts` (and a
 * few in the frontend, e.g. comments toggle); this catalog drives the
 * help modal opened by Cmd/Ctrl+/.
 *
 * Keep this list in sync with `text-editor.ts handleKeyDown` whenever a
 * binding is added or removed. The runtime handler is a `switch`, not a
 * symbolic table, so there is no automated assertion that every binding
 * has a catalog entry — dual-edit is the convention.
 *
 * Keys use platform-neutral tokens:
 *   - `Mod`      — Cmd on macOS, Ctrl elsewhere
 *   - `WordMod`  — Option (⌥) on macOS, Ctrl elsewhere (word-level nav/delete)
 *   - `Shift`, `Alt`
 *   - Named keys (`Enter`, `Tab`, `Esc`, `Arrow ↑`, …)
 *   - Printable letters in upper case (`A`, `B`, …)
 *
 * A combo is a `+`-joined string; alternative combos are an array.
 */

import { docsViewMessages } from './messages.js';

export type ShortcutCategory =
  | 'Editing'
  | 'Navigation'
  | 'Format'
  | 'Paragraph'
  | 'Find'
  | 'Comments'
  | 'History'
  | 'View'
  | 'Help';

export interface ShortcutEntry {
  category: ShortcutCategory;
  keys: ReadonlyArray<string>;
  /** In the UI language, resolved each time it is read. */
  readonly description: string;
}

type ShortcutId = keyof ReturnType<typeof docsViewMessages>['shortcuts'];

/**
 * One catalog row. `description` is a getter so the catalog can stay a
 * module constant while its text follows the UI language: hosts read it
 * at render time, after the locale is set.
 */
function entry(
  category: ShortcutCategory,
  keys: ReadonlyArray<string>,
  id: ShortcutId,
): ShortcutEntry {
  return {
    category,
    keys,
    get description() {
      return docsViewMessages().shortcuts[id];
    },
  };
}

/** A category's heading in the UI language. */
export function shortcutCategoryLabel(category: ShortcutCategory): string {
  return docsViewMessages().shortcutCategories[category];
}

export const SHORTCUTS: ReadonlyArray<ShortcutEntry> = [
  // Editing -------------------------------------------------------------
  entry('Editing', ['Mod+A'], 'selectAll'),
  entry('Editing', ['Mod+C'], 'copy'),
  entry('Editing', ['Mod+X'], 'cut'),
  entry('Editing', ['Mod+V'], 'paste'),
  entry('Editing', ['Mod+Shift+V'], 'pastePlain'),
  entry('Editing', ['Mod+Shift+C'], 'copyFormat'),
  entry('Editing', ['Mod+Alt+V'], 'pasteFormat'),
  entry('Editing', ['WordMod+Backspace'], 'deleteWordBack'),
  entry('Editing', ['WordMod+Delete'], 'deleteWordForward'),

  // Navigation ----------------------------------------------------------
  entry('Navigation', ['Arrow ←/→'], 'moveChar'),
  entry('Navigation', ['WordMod+Arrow ←/→'], 'moveWord'),
  entry('Navigation', ['Arrow ↑/↓'], 'moveLine'),
  entry('Navigation', ['Home', 'End'], 'lineStartEnd'),
  entry('Navigation', ['Mod+Home', 'Mod+End'], 'docStartEnd'),
  entry('Navigation', ['Tab', 'Shift+Tab'], 'indentListItem'),

  // Format (inline) -----------------------------------------------------
  entry('Format', ['Mod+B'], 'bold'),
  entry('Format', ['Mod+I'], 'italic'),
  entry('Format', ['Mod+U'], 'underline'),
  entry('Format', ['Mod+Shift+X'], 'strikethrough'),
  entry('Format', ['Mod+.'], 'superscript'),
  entry('Format', ['Mod+,'], 'subscript'),
  entry('Format', ['Mod+K'], 'link'),
  entry('Format', ['Mod+\\'], 'clearFormatting'),

  // Paragraph -----------------------------------------------------------
  entry('Paragraph', ['Mod+Shift+L'], 'alignLeft'),
  entry('Paragraph', ['Mod+Shift+E'], 'alignCenter'),
  entry('Paragraph', ['Mod+Shift+R'], 'alignRight'),
  entry('Paragraph', ['Mod+Shift+J'], 'justify'),
  entry('Paragraph', ['Mod+Shift+7'], 'orderedList'),
  entry('Paragraph', ['Mod+Shift+8'], 'unorderedList'),
  entry('Paragraph', ['Mod+]', 'Mod+['], 'indent'),
  entry('Paragraph', ['Mod+Alt+0'], 'paragraph'),
  entry(
    'Paragraph',
    ['Mod+Alt+1', 'Mod+Alt+2', 'Mod+Alt+3', 'Mod+Alt+4', 'Mod+Alt+5', 'Mod+Alt+6'],
    'heading',
  ),
  entry('Paragraph', ['Mod+Enter'], 'pageBreak'),

  // Find ---------------------------------------------------------------
  entry('Find', ['Mod+F'], 'find'),
  entry('Find', ['Mod+H'], 'findReplace'),

  // Comments -----------------------------------------------------------
  entry('Comments', ['Mod+Alt+M'], 'comment'),
  entry('Comments', ['Mod+Alt+Shift+M'], 'commentsPanel'),

  // History ------------------------------------------------------------
  entry('History', ['Mod+Z'], 'undo'),
  entry('History', ['Mod+Shift+Z', 'Mod+Y'], 'redo'),

  // View ---------------------------------------------------------------
  // Bound by the frontend zoom kit (`useZoomShortcuts`), not text-editor.ts.
  entry('View', ['Mod+='], 'zoomIn'),
  entry('View', ['Mod+-'], 'zoomOut'),
  entry('View', ['Mod+0'], 'zoomReset'),

  // Help ---------------------------------------------------------------
  entry('Help', ['Mod+/'], 'showShortcuts'),
];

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
      if (part === 'WordMod') return isMac ? '⌥' : 'Ctrl';
      if (part === 'Shift') return isMac ? '⇧' : 'Shift';
      if (part === 'Alt') return isMac ? '⌥' : 'Alt';
      return part;
    })
    .join(isMac ? '' : '+');
}
