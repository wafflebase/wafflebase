/**
 * Single source of truth for the keyboard shortcuts shipped by the
 * slides editor. It drives the Mod+/ sheet and any user-facing reference
 * docs; `test/view/editor/shortcuts-catalog.test.ts` checks it against
 * the runtime rules in `interactions/keyboard.ts` in both directions, so
 * a rule without a row (or a row without a rule) fails the build.
 *
 * Keys are `@wafflebase/core/keymap` combo strings (`Mod+Shift+D`,
 * `Alt+ArrowLeft`, `PageUp`), rendered with its `formatCombo`. Multiple
 * alternative combos are an array of strings.
 */

import { slidesShortcutMessages } from './shortcuts.messages';

export { formatCombo } from '@wafflebase/core/keymap';

export type ShortcutCategory =
  | 'Selection'
  | 'Edit'
  | 'Slide'
  | 'Clipboard'
  | 'Z-order'
  | 'Nudge'
  | 'Format'
  | 'Present'
  | 'Slideshow'
  | 'View'
  | 'Help'
  | 'Drag';

/** The sheet's categories, in display order. */
export const SHORTCUT_CATEGORY_ORDER: ReadonlyArray<ShortcutCategory> = [
  'Edit',
  'Selection',
  'Slide',
  'Nudge',
  'Drag',
  'Clipboard',
  'Z-order',
  'Format',
  'Present',
  'Slideshow',
  'View',
  'Help',
];

/**
 * Who binds a row's keys, when it is not the editor's key rules
 * (`interactions/keyboard.ts`): the text-box editor, the slide panel,
 * the slideshow, the frontend zoom kit, the host's comments, or a pointer
 * gesture.
 */
export type ShortcutSource = 'text' | 'filmstrip' | 'presenter' | 'zoom' | 'comments' | 'pointer';

export interface ShortcutEntry {
  category: ShortcutCategory;
  keys: ReadonlyArray<string>;
  /** In the UI language, resolved each time it is read. */
  readonly description: string;
  /** Omitted: the editor's key rules. */
  source?: ShortcutSource;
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
  source?: ShortcutSource,
): ShortcutEntry {
  return {
    category,
    keys,
    ...(source ? { source } : {}),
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
  // Edit -----------------------------------------------------------------
  entry('Edit', ['Mod+Z'], 'undo'),
  entry('Edit', ['Mod+Shift+Z', 'Mod+Y'], 'redo'),
  entry('Edit', ['Mod+Alt+M'], 'comment', 'comments'),

  // Selection ------------------------------------------------------------
  entry('Selection', ['Mod+A'], 'selectAll'),
  entry('Selection', ['Esc'], 'escape'),
  entry('Selection', ['Tab', 'Shift+Tab'], 'cycleElements'),
  entry('Selection', ['F2', 'Enter'], 'editText'),
  entry('Selection', ['Delete', 'Backspace'], 'deleteElements'),
  entry('Selection', ['Mod+Alt+G'], 'group'),
  entry('Selection', ['Mod+Alt+Shift+G'], 'ungroup'),

  // Nudge / rotate -------------------------------------------------------
  entry('Nudge', ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], 'nudge'),
  entry(
    'Nudge',
    ['Shift+ArrowLeft', 'Shift+ArrowRight', 'Shift+ArrowUp', 'Shift+ArrowDown'],
    'nudgeLarge',
  ),
  entry('Nudge', ['Alt+ArrowLeft', 'Alt+ArrowRight'], 'rotate'),
  entry('Nudge', ['Alt+Shift+ArrowLeft', 'Alt+Shift+ArrowRight'], 'rotateFine'),

  // Slide ----------------------------------------------------------------
  entry('Slide', ['Mod+M'], 'newSlide'),
  entry('Slide', ['Mod+Shift+D'], 'duplicateSlide'),
  entry('Slide', ['Mod+D'], 'duplicate'),
  entry('Slide', ['PageUp', 'PageDown'], 'prevNextSlide'),
  entry('Slide', ['ArrowUp', 'ArrowDown'], 'prevNextSlideThumbnails', 'filmstrip'),
  entry('Slide', ['Home', 'End'], 'firstLastSlide', 'filmstrip'),
  entry('Slide', ['Shift+ArrowUp', 'Shift+ArrowDown'], 'extendSlideSelection', 'filmstrip'),
  entry('Slide', ['Mod+ArrowUp', 'Mod+ArrowDown'], 'moveSlide', 'filmstrip'),
  entry('Slide', ['Mod+Shift+ArrowUp', 'Mod+Shift+ArrowDown'], 'moveSlideToEnd', 'filmstrip'),
  entry('Slide', ['Delete', 'Backspace'], 'deleteSlides', 'filmstrip'),

  // Clipboard ------------------------------------------------------------
  entry('Clipboard', ['Mod+C'], 'copy'),
  entry('Clipboard', ['Mod+X'], 'cut'),
  entry('Clipboard', ['Mod+V'], 'paste'),
  entry('Clipboard', ['Mod+Shift+V'], 'pastePlain'),
  entry('Clipboard', ['Mod+Alt+C'], 'copyStyle'),
  entry('Clipboard', ['Mod+Alt+V'], 'pasteStyle'),

  // Z-order --------------------------------------------------------------
  entry('Z-order', ['Mod+ArrowUp', 'Mod+ArrowDown'], 'forwardBackward'),
  entry('Z-order', ['Mod+Shift+ArrowUp', 'Mod+Shift+ArrowDown'], 'frontBack'),

  // Format (text-box edit mode) ------------------------------------------
  entry('Format', ['Mod+B'], 'bold', 'text'),
  entry('Format', ['Mod+I'], 'italic', 'text'),
  entry('Format', ['Mod+U'], 'underline', 'text'),
  entry('Format', ['Mod+K'], 'link', 'text'),
  entry('Format', ['Mod+\\'], 'clearFormatting', 'text'),
  entry('Format', ['Mod+Shift+L', 'Mod+Shift+E', 'Mod+Shift+R'], 'align', 'text'),
  entry('Format', ['Mod+Shift+J'], 'justify', 'text'),
  entry('Format', ['Mod+Shift+7'], 'numberedList', 'text'),
  entry('Format', ['Mod+Shift+8'], 'bulletedList', 'text'),
  entry('Format', ['Mod+[', 'Mod+]'], 'outdentIndent', 'text'),
  entry('Format', ['Mod+.'], 'superscript', 'text'),
  entry('Format', ['Mod+,'], 'subscript', 'text'),
  entry('Format', ['Mod+Shift+.', 'Mod+Shift+,'], 'fontSizeUpDown', 'text'),
  entry('Format', ['Shift+Enter'], 'lineBreak', 'text'),

  // Present --------------------------------------------------------------
  entry('Present', ['Mod+Enter'], 'presentCurrent'),
  entry('Present', ['Mod+Shift+Enter'], 'presentFirst'),

  // Slideshow (while presenting) -----------------------------------------
  // Checked against `PRESENTER_KEYS` (present/presenter.ts).
  entry(
    'Slideshow',
    ['ArrowRight', 'ArrowDown', 'Space', 'Enter', 'PageDown', 'N'],
    'showNext',
    'presenter',
  ),
  entry('Slideshow', ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'P'], 'showPrev', 'presenter'),
  entry('Slideshow', ['Home', 'End'], 'showFirstLast', 'presenter'),
  entry('Slideshow', ['Enter'], 'showGoTo', 'presenter'),
  entry('Slideshow', ['B', 'W'], 'showBlank', 'presenter'),
  entry('Slideshow', ['Esc'], 'showExit', 'presenter'),

  // View -----------------------------------------------------------------
  // Bound by the frontend zoom kit (`useZoomShortcuts`), not keyboard.ts.
  entry('View', ['Mod+='], 'zoomIn', 'zoom'),
  entry('View', ['Mod+-'], 'zoomOut', 'zoom'),
  entry('View', ['Mod+0'], 'zoomFit', 'zoom'),

  // Help -----------------------------------------------------------------
  entry('Help', ['Mod+/'], 'showShortcuts'),

  // Drag modifiers --------------------------------------------------------
  entry('Drag', ['Shift'], 'drawSquare', 'pointer'),
  entry('Drag', ['Shift'], 'drawLineSnap', 'pointer'),
  entry('Drag', ['Shift'], 'dragEndpointSnap', 'pointer'),
  entry('Drag', ['Shift'], 'moveAxisLock', 'pointer'),
];
