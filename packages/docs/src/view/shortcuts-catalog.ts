/**
 * The keyboard shortcuts shipped by the docs editor, for the help sheet
 * opened by Mod+/. Chords the editor binds come from `keymap.ts`
 * (`docsKeyCombos`), and the host-bound ones (comments, version history,
 * the sheet itself) from `DOCS_HOST_SHORTCUTS`, so neither can drift; a
 * test checks every bound combo appears here. Caret keys and the native
 * clipboard chords are listed by hand.
 *
 * Keys use the `@wafflebase/core/keymap` tokens: `Mod`, `Ctrl`, `Alt`,
 * `Shift`, `WordMod` (Option on macOS, Ctrl elsewhere) and a key. Prose
 * keys such as `Arrow ←/→` pass through `formatCombo` unchanged.
 *
 * A combo is a `+`-joined string; alternative combos are an array.
 */

import { isMac } from '@wafflebase/core/keymap';
import { DOCS_HOST_SHORTCUTS, docsKeyCombos, type DocsKeyCommand } from './keymap.js';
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

/**
 * The catalog for one platform. Find & replace, the Alt+Shift+5
 * strikethrough alias and the Ctrl+Mod+- subscript alias differ between a
 * Mac and other platforms.
 */
export function docsShortcuts(mac: boolean): ReadonlyArray<ShortcutEntry> {
  const k = (command: DocsKeyCommand) => docsKeyCombos(command, mac);
  const host = DOCS_HOST_SHORTCUTS;
  return [
    // Editing -----------------------------------------------------------
    entry('Editing', k('selectAll'), 'selectAll'),
    entry('Editing', ['Mod+C'], 'copy'),
    entry('Editing', ['Mod+X'], 'cut'),
    entry('Editing', ['Mod+V'], 'paste'),
    entry('Editing', k('pastePlain'), 'pastePlain'),
    entry('Editing', k('copyFormat'), 'copyFormat'),
    entry('Editing', k('pasteFormat'), 'pasteFormat'),
    entry('Editing', ['WordMod+Backspace'], 'deleteWordBack'),
    entry('Editing', ['WordMod+Delete'], 'deleteWordForward'),
    // A Mac's ⌘⌫ (text-editor.ts's caret switch); elsewhere Ctrl+Backspace
    // is the word delete above.
    ...(mac ? [entry('Editing', ['Mod+Backspace'], 'deleteLineBack')] : []),
    entry('Editing', k('softBreak'), 'softBreak'),

    // Navigation --------------------------------------------------------
    entry('Navigation', ['Arrow ←/→'], 'moveChar'),
    entry('Navigation', ['WordMod+Arrow ←/→'], 'moveWord'),
    entry('Navigation', ['Arrow ↑/↓'], 'moveLine'),
    // MacBooks have no Home/End keys; ⌘←/→ and ⌘↑/↓ are the Cocoa motions
    // the caret switch binds. Listed first so the sheet leads with them.
    entry(
      'Navigation',
      mac ? ['Mod+ArrowLeft', 'Mod+ArrowRight', 'Home', 'End'] : ['Home', 'End'],
      'lineStartEnd',
    ),
    entry(
      'Navigation',
      mac
        ? ['Mod+ArrowUp', 'Mod+ArrowDown', 'Mod+Home', 'Mod+End']
        : ['Mod+Home', 'Mod+End'],
      'docStartEnd',
    ),
    entry('Navigation', ['Tab', 'Shift+Tab'], 'indentListItem'),

    // Format (inline) ---------------------------------------------------
    entry('Format', k('bold'), 'bold'),
    entry('Format', k('italic'), 'italic'),
    entry('Format', k('underline'), 'underline'),
    entry('Format', k('strikethrough'), 'strikethrough'),
    entry('Format', k('superscript'), 'superscript'),
    entry('Format', k('subscript'), 'subscript'),
    entry('Format', k('fontSizeUp'), 'fontSizeUp'),
    entry('Format', k('fontSizeDown'), 'fontSizeDown'),
    entry('Format', k('link'), 'link'),
    entry('Format', k('clearFormatting'), 'clearFormatting'),

    // Paragraph ---------------------------------------------------------
    entry('Paragraph', k('alignLeft'), 'alignLeft'),
    entry('Paragraph', k('alignCenter'), 'alignCenter'),
    entry('Paragraph', k('alignRight'), 'alignRight'),
    entry('Paragraph', k('justify'), 'justify'),
    entry('Paragraph', k('orderedList'), 'orderedList'),
    entry('Paragraph', k('unorderedList'), 'unorderedList'),
    entry('Paragraph', [...k('indent'), ...k('outdent')], 'indent'),
    entry('Paragraph', k('paragraph'), 'paragraph'),
    entry(
      'Paragraph',
      (['heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6'] as const)
        .flatMap(k),
      'heading',
    ),
    entry('Paragraph', k('pageBreak'), 'pageBreak'),
    entry('Paragraph', k('footnote'), 'footnote'),

    // Find --------------------------------------------------------------
    entry('Find', k('find'), 'find'),
    entry('Find', k('findReplace'), 'findReplace'),
    entry('Find', k('findNext'), 'findNext'),
    entry('Find', k('findPrevious'), 'findPrevious'),

    // Comments ----------------------------------------------------------
    entry('Comments', [host.comment], 'comment'),
    entry('Comments', [host.commentsPanel], 'commentsPanel'),

    // History -----------------------------------------------------------
    entry('History', k('undo'), 'undo'),
    entry('History', k('redo'), 'redo'),
    entry('History', [host.versionHistory], 'versionHistory'),

    // View --------------------------------------------------------------
    // Bound by the frontend zoom kit (`useZoomShortcuts`), not text-editor.ts.
    entry('View', ['Mod+='], 'zoomIn'),
    entry('View', ['Mod+-'], 'zoomOut'),
    entry('View', ['Mod+0'], 'zoomReset'),

    // Help --------------------------------------------------------------
    entry('Help', [host.showShortcuts], 'showShortcuts'),
  ];
}

/** The catalog for the running platform. */
export const SHORTCUTS: ReadonlyArray<ShortcutEntry> = docsShortcuts(isMac);

/**
 * Render a combo for display (`⌘⇧H` on a Mac, `Ctrl+Shift+H` elsewhere).
 * Core's formatter, re-exported under the name hosts already import.
 */
export { formatCombo } from '@wafflebase/core/keymap';
