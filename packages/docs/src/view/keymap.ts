/**
 * The docs editor's chord bindings as data (docs/design/keyboard-shortcuts.md).
 *
 * `TextEditor.handleKeyDown` matches these through `@wafflebase/core/keymap`
 * — strict modifiers, with a physical-key fallback so Mod+Shift+7 (`&`) and
 * Mac Option chords (`¡`, `ç`) fire — and the shortcut catalog lists the
 * same combos, which a test checks so the help sheet cannot drift from what
 * the editor does. Caret keys (arrows, Home/End, Backspace/Delete, Tab,
 * Enter) stay in the editor's own switch: their modifiers vary the motion
 * rather than pick a command.
 */

import { isMac, matchesAny } from '@wafflebase/core/keymap';

export type DocsKeyCommand =
  | 'selectAll'
  | 'find'
  | 'findReplace'
  | 'findNext'
  | 'findPrevious'
  | 'undo'
  | 'redo'
  | 'copyFormat'
  | 'pasteFormat'
  | 'pastePlain'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strikethrough'
  | 'superscript'
  | 'subscript'
  | 'fontSizeUp'
  | 'fontSizeDown'
  | 'link'
  | 'clearFormatting'
  | 'alignLeft'
  | 'alignCenter'
  | 'alignRight'
  | 'justify'
  | 'orderedList'
  | 'unorderedList'
  | 'outdent'
  | 'indent'
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'heading4'
  | 'heading5'
  | 'heading6'
  | 'pageBreak'
  | 'softBreak'
  | 'footnote';

/** Combos for both platforms, or one list per platform. */
type Keys = ReadonlyArray<string> | { mac: ReadonlyArray<string>; other: ReadonlyArray<string> };

interface KeyRule {
  command: DocsKeyCommand;
  keys: Keys;
  /** Allowed in view-only mode. */
  readOnly?: boolean;
}

const RULES: ReadonlyArray<KeyRule> = [
  { command: 'selectAll', keys: ['Mod+A'], readOnly: true },
  { command: 'find', keys: ['Mod+F'], readOnly: true },
  // ⌘H is macOS Hide, so the Mac binding is Google's ⌘⇧H. View-only has
  // no replace, so the editor opens plain find there — otherwise Ctrl+H
  // would fall through to the browser's history page.
  {
    command: 'findReplace',
    keys: { mac: ['Mod+Shift+H'], other: ['Mod+H'] },
    readOnly: true,
  },
  { command: 'findNext', keys: ['Mod+G'], readOnly: true },
  { command: 'findPrevious', keys: ['Mod+Shift+G'], readOnly: true },
  { command: 'undo', keys: ['Mod+Z'] },
  { command: 'redo', keys: ['Mod+Shift+Z', 'Mod+Y'] },
  { command: 'copyFormat', keys: ['Mod+Alt+C'] },
  { command: 'pasteFormat', keys: ['Mod+Alt+V'] },
  { command: 'pastePlain', keys: ['Mod+Shift+V'] },
  { command: 'bold', keys: ['Mod+B'] },
  { command: 'italic', keys: ['Mod+I'] },
  { command: 'underline', keys: ['Mod+U'] },
  {
    command: 'strikethrough',
    keys: { mac: ['Mod+Shift+X'], other: ['Mod+Shift+X', 'Alt+Shift+5'] },
  },
  { command: 'superscript', keys: ['Mod+.'] },
  // The desktop app's Settings… menu item claims ⌘, before the page sees
  // it, so a Mac also gets Pages' subscript chord ⌃⌘-. ⌘, stays first (the
  // label) and still works in a browser tab.
  {
    command: 'subscript',
    keys: { mac: ['Mod+,', 'Ctrl+Mod+-'], other: ['Mod+,'] },
  },
  { command: 'fontSizeUp', keys: ['Mod+Shift+.'] },
  { command: 'fontSizeDown', keys: ['Mod+Shift+,'] },
  { command: 'link', keys: ['Mod+K'] },
  { command: 'clearFormatting', keys: ['Mod+\\'] },
  { command: 'alignLeft', keys: ['Mod+Shift+L'] },
  { command: 'alignCenter', keys: ['Mod+Shift+E'] },
  { command: 'alignRight', keys: ['Mod+Shift+R'] },
  { command: 'justify', keys: ['Mod+Shift+J'] },
  { command: 'orderedList', keys: ['Mod+Shift+7'] },
  { command: 'unorderedList', keys: ['Mod+Shift+8'] },
  { command: 'outdent', keys: ['Mod+['] },
  { command: 'indent', keys: ['Mod+]'] },
  { command: 'paragraph', keys: ['Mod+Alt+0'] },
  { command: 'heading1', keys: ['Mod+Alt+1'] },
  { command: 'heading2', keys: ['Mod+Alt+2'] },
  { command: 'heading3', keys: ['Mod+Alt+3'] },
  { command: 'heading4', keys: ['Mod+Alt+4'] },
  { command: 'heading5', keys: ['Mod+Alt+5'] },
  { command: 'heading6', keys: ['Mod+Alt+6'] },
  { command: 'pageBreak', keys: ['Mod+Enter'] },
  { command: 'softBreak', keys: ['Shift+Enter'] },
  { command: 'footnote', keys: ['Mod+Alt+F'] },
];

const resolve = (keys: Keys, mac: boolean): ReadonlyArray<string> =>
  'mac' in keys ? (mac ? keys.mac : keys.other) : keys;

/** The combos bound to `command` on the platform (first one is the label). */
export function docsKeyCombos(
  command: DocsKeyCommand,
  mac: boolean = isMac,
): ReadonlyArray<string> {
  const rule = RULES.find((r) => r.command === command);
  return rule ? resolve(rule.keys, mac) : [];
}

/** The primary combo for `command`, for a tooltip or menu label. */
export function docsShortcut(command: DocsKeyCommand, mac: boolean = isMac): string {
  return docsKeyCombos(command, mac)[0] ?? '';
}

/** Every combo the editor binds on the platform. */
export function docsBoundCombos(mac: boolean = isMac): ReadonlyArray<string> {
  return RULES.flatMap((r) => resolve(r.keys, mac));
}

/** The command a key event triggers, if any. */
export function matchDocsKeyCommand(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  mac: boolean = isMac,
): { command: DocsKeyCommand; readOnly: boolean } | null {
  for (const rule of RULES) {
    if (matchesAny(e, resolve(rule.keys, mac), mac)) {
      return { command: rule.command, readOnly: !!rule.readOnly };
    }
  }
  return null;
}

/**
 * Chords the host app binds around the editor (comments, version history,
 * the shortcut sheet). Shared so the frontend's listeners, its menu labels
 * and the catalog all read one string.
 */
export const DOCS_HOST_SHORTCUTS = {
  comment: 'Mod+Alt+M',
  commentsPanel: 'Mod+Alt+Shift+M',
  versionHistory: 'Mod+Alt+Shift+H',
  showShortcuts: 'Mod+/',
} as const;
