/**
 * Single source of truth for the keyboard shortcuts shipped by the
 * slides editor. The runtime keyRule registrations live in
 * `interactions/keyboard.ts`; this catalog drives the help modal and
 * any user-facing reference docs.
 *
 * Keep this list in sync with `buildKeyRules` whenever you add or
 * remove a rule. There is no automated assertion that every rule has
 * a catalog entry (the rules are predicate-based, not symbolic), so
 * dual-edit is the convention.
 *
 * Keys use platform-neutral tokens:
 *   - `Mod`        — Cmd on macOS, Ctrl elsewhere
 *   - `Shift`, `Alt`
 *   - Named keys (`Enter`, `Tab`, `Esc`, `Page Up`, `Arrow ↑`, …)
 *   - Printable letters in upper case (`A`, `M`, `D`, …)
 *
 * A combo is a `+`-joined string; multiple alternative combos are
 * an array of strings.
 */

import { slidesShortcutMessages } from './shortcuts.messages';

export type ShortcutCategory =
  | 'Selection'
  | 'Slide'
  | 'Clipboard'
  | 'Z-order'
  | 'Nudge'
  | 'Format'
  | 'Present'
  | 'View'
  | 'Help'
  | 'Drag';

export interface ShortcutEntry {
  category: ShortcutCategory;
  keys: ReadonlyArray<string>;
  /** In the UI language, resolved each time it is read. */
  readonly description: string;
}

type ShortcutId = keyof ReturnType<typeof slidesShortcutMessages>['descriptions'];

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
      return slidesShortcutMessages().descriptions[id];
    },
  };
}

/** A category's heading in the UI language. */
export function shortcutCategoryLabel(category: ShortcutCategory): string {
  return slidesShortcutMessages().categories[category];
}

export const SHORTCUTS: ReadonlyArray<ShortcutEntry> = [
  // Selection ------------------------------------------------------------
  entry('Selection', ['Mod+A'], 'selectAll'),
  entry('Selection', ['Esc'], 'escape'),
  entry('Selection', ['Tab', 'Shift+Tab'], 'cycleElements'),
  entry('Selection', ['F2', 'Enter'], 'editText'),
  entry('Selection', ['Delete', 'Backspace'], 'deleteElements'),
  entry('Selection', ['Mod+Alt+G'], 'group'),
  entry('Selection', ['Mod+Shift+Alt+G'], 'ungroup'),

  // Nudge ----------------------------------------------------------------
  entry('Nudge', ['Arrow ←/→/↑/↓'], 'nudge'),
  entry('Nudge', ['Shift + Arrow'], 'nudgeLarge'),

  // Slide ----------------------------------------------------------------
  entry('Slide', ['Mod+M'], 'newSlide'),
  entry('Slide', ['Mod+Shift+D'], 'duplicateSlide'),
  entry('Slide', ['Mod+D'], 'duplicate'),
  entry('Slide', ['Page Up', 'Page Down'], 'prevNextSlide'),
  entry('Slide', ['Arrow ↑', 'Arrow ↓'], 'prevNextSlideThumbnails'),

  // Clipboard ------------------------------------------------------------
  entry('Clipboard', ['Mod+C'], 'copy'),
  entry('Clipboard', ['Mod+X'], 'cut'),
  entry('Clipboard', ['Mod+V'], 'paste'),
  entry('Clipboard', ['Mod+Shift+V'], 'pastePlain'),

  // Z-order --------------------------------------------------------------
  entry('Z-order', ['Mod+↑', 'Mod+↓'], 'forwardBackward'),
  entry('Z-order', ['Mod+Shift+↑', 'Mod+Shift+↓'], 'frontBack'),

  // Format (text-box edit mode) ------------------------------------------
  entry('Format', ['Mod+B'], 'bold'),
  entry('Format', ['Mod+I'], 'italic'),
  entry('Format', ['Mod+U'], 'underline'),
  entry('Format', ['Mod+K'], 'link'),
  entry('Format', ['Mod+\\'], 'clearFormatting'),
  entry('Format', ['Mod+Shift+L', 'Mod+Shift+E', 'Mod+Shift+R'], 'align'),

  // Present --------------------------------------------------------------
  entry('Present', ['Mod+Enter'], 'presentCurrent'),
  entry('Present', ['Mod+Shift+Enter'], 'presentFirst'),

  // View -----------------------------------------------------------------
  // Bound by the frontend zoom kit (`useZoomShortcuts`), not keyboard.ts.
  entry('View', ['Mod+='], 'zoomIn'),
  entry('View', ['Mod+-'], 'zoomOut'),
  entry('View', ['Mod+0'], 'zoomFit'),

  // History --------------------------------------------------------------
  entry('Help', ['Mod+Z'], 'undo'),
  entry('Help', ['Mod+Shift+Z'], 'redo'),
  entry('Help', ['Mod+/'], 'showShortcuts'),

  // Drag modifiers --------------------------------------------------------
  entry('Drag', ['Shift'], 'drawSquare'),
  entry('Drag', ['Shift'], 'drawLineSnap'),
  entry('Drag', ['Shift'], 'dragEndpointSnap'),
  entry('Drag', ['Shift'], 'moveAxisLock'),
];

/**
 * Render a combo string for display, rewriting `Mod` to the
 * platform-correct symbol. Pass `isMac` explicitly so the function
 * stays pure / testable.
 */
export function formatCombo(combo: string, isMac: boolean): string {
  const mod = isMac ? '⌘' : 'Ctrl';
  return combo
    .split('+')
    .map((part) => part.trim())
    .map((part) => {
      if (part === 'Mod') return mod;
      if (part === 'Shift') return isMac ? '⇧' : 'Shift';
      if (part === 'Alt') return isMac ? '⌥' : 'Alt';
      return part;
    })
    .join(isMac ? '' : '+');
}
