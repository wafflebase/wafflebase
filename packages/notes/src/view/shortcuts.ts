/**
 * The note editor's keyboard shortcuts, for the help sheet opened by Mod+/
 * (docs/design/keyboard-shortcuts.md).
 *
 * The formatting rows are the bindings themselves: `editor.ts` builds its
 * formatting keymap from `NOTE_FORMAT_SHORTCUTS`, so the sheet cannot drift
 * from what the keys do. The rest are CodeMirror's `basicSetup` keymaps
 * (`defaultKeymap`, `searchKeymap`) worth knowing, the store-backed history,
 * the list keys (`listKeyBindings` in `editor.ts`), the host's zoom keys, and
 * the ways out of the editor; a test checks each CodeMirror row is still
 * bound in a mounted editor.
 *
 * Keys use the `@wafflebase/core/keymap` tokens (`Mod`, `Alt`, `Shift`,
 * `Ctrl`, a key), rendered by the host with `formatCombo`.
 */

import { isMac } from '@wafflebase/core/keymap';
import { notesEditorMessages } from './messages.js';

export type NoteShortcutCategory =
  | 'Format'
  | 'Editing'
  | 'Find'
  | 'Focus'
  | 'View'
  | 'Help';

/** Display order of the sheet's sections. */
export const NOTE_SHORTCUT_CATEGORIES: ReadonlyArray<NoteShortcutCategory> = [
  'Format',
  'Editing',
  'Find',
  'Focus',
  'View',
  'Help',
];

export interface NoteShortcutEntry {
  category: NoteShortcutCategory;
  keys: ReadonlyArray<string>;
  /** In the UI language, resolved each time it is read. */
  readonly description: string;
}

type ShortcutId = Exclude<
  keyof ReturnType<typeof notesEditorMessages>['shortcuts'],
  'categories'
>;

/** A formatting key the editor binds; `combo` is in core keymap tokens. */
export type NoteFormatShortcut = {
  combo: string;
  id: ShortcutId;
};

/**
 * The formatting keys, mirroring Google Docs where it has one (inline code,
 * quote and code block follow the common markdown editors). `editor.ts` binds
 * each `combo` to its command, keyed by `id`; the toolbar reads its tooltips
 * from here too.
 */
export const NOTE_FORMAT_SHORTCUTS = [
  { combo: 'Mod+B', id: 'bold' },
  { combo: 'Mod+I', id: 'italic' },
  { combo: 'Mod+Shift+X', id: 'strikethrough' },
  { combo: 'Mod+E', id: 'inlineCode' },
  { combo: 'Mod+K', id: 'link' },
  { combo: 'Mod+Shift+.', id: 'quote' },
  { combo: 'Mod+Alt+C', id: 'codeBlock' },
  { combo: 'Mod+Shift+7', id: 'numberedList' },
  { combo: 'Mod+Shift+8', id: 'bulletedList' },
  { combo: 'Mod+Shift+9', id: 'checklist' },
  { combo: 'Mod+Alt+0', id: 'normalText' },
  { combo: 'Mod+Alt+1', id: 'heading1' },
  { combo: 'Mod+Alt+2', id: 'heading2' },
  { combo: 'Mod+Alt+3', id: 'heading3' },
  { combo: 'Mod+Alt+4', id: 'heading4' },
  { combo: 'Mod+Alt+5', id: 'heading5' },
  { combo: 'Mod+Alt+6', id: 'heading6' },
] as const satisfies ReadonlyArray<NoteFormatShortcut>;

/** `Mod+Shift+X` as CodeMirror writes a key binding: `Mod-Shift-x`. */
export function codeMirrorKey(combo: string): string {
  const parts = combo.split('+');
  const key = parts.pop() ?? '';
  const cmKey =
    key.length === 1
      ? key.toLowerCase()
      : ({ Esc: 'Escape', Up: 'ArrowUp', Down: 'ArrowDown' } as Record<string, string>)[key] ?? key;
  return [...parts, cmKey].join('-');
}

/**
 * CodeMirror's toggle for "Tab moves focus" — its own escape hatch from the
 * Tab-indent trap, and the one that works in vim mode too (vim binds neither
 * chord). `defaultKeymap` binds `Ctrl-m`, or `Shift-Alt-m` on a Mac.
 */
export function tabFocusCombo(mac: boolean = isMac): string {
  return mac ? 'Alt+Shift+M' : 'Ctrl+M';
}

type Row = {
  category: NoteShortcutCategory;
  keys: ReadonlyArray<string>;
  id: ShortcutId;
  /** CodeMirror built-ins, checked against the mounted keymap by a test. */
  builtin?: boolean;
  /** Default keymap only: vim owns this key (Escape). */
  defaultOnly?: boolean;
};

function rows(mac: boolean): Row[] {
  return [
    { category: 'Editing', keys: ['Mod+Z'], id: 'undo' },
    { category: 'Editing', keys: mac ? ['Mod+Shift+Z'] : ['Mod+Y', 'Mod+Shift+Z'], id: 'redo' },
    { category: 'Editing', keys: ['Tab', 'Shift+Tab', 'Mod+]', 'Mod+['], id: 'indent' },
    { category: 'Editing', keys: ['Mod+Enter'], id: 'toggleTask' },
    { category: 'Editing', keys: ['Alt+ArrowUp', 'Alt+ArrowDown'], id: 'moveLine', builtin: true },
    { category: 'Editing', keys: ['Shift+Alt+ArrowUp', 'Shift+Alt+ArrowDown'], id: 'copyLine', builtin: true },
    { category: 'Editing', keys: ['Shift+Mod+K'], id: 'deleteLine', builtin: true },
    { category: 'Editing', keys: ['Mod+Alt+ArrowUp', 'Mod+Alt+ArrowDown'], id: 'addCursor', builtin: true },
    { category: 'Editing', keys: ['Mod+D'], id: 'selectNextOccurrence', builtin: true },
    { category: 'Find', keys: ['Mod+F'], id: 'find', builtin: true },
    { category: 'Find', keys: ['Mod+G', 'Shift+Mod+G'], id: 'findNext', builtin: true },
    { category: 'Find', keys: ['Mod+Alt+G'], id: 'goToLine', builtin: true },
    { category: 'Focus', keys: ['Esc'], id: 'leaveEditor', defaultOnly: true },
    { category: 'Focus', keys: [tabFocusCombo(mac)], id: 'tabMovesFocus', builtin: true },
    // Bound by the frontend zoom kit (`useNotesZoom`), not the editor.
    { category: 'View', keys: ['Mod+='], id: 'zoomIn' },
    { category: 'View', keys: ['Mod+-'], id: 'zoomOut' },
    { category: 'View', keys: ['Mod+0'], id: 'zoomReset' },
    { category: 'Help', keys: ['Mod+/'], id: 'showShortcuts' },
  ];
}

/** The CodeMirror built-in rows, for the drift test. */
export function noteBuiltinShortcutKeys(mac: boolean = isMac): string[] {
  return rows(mac)
    .filter((r) => r.builtin)
    .flatMap((r) => r.keys);
}

/** What a read-only mount still binds: nothing that writes. */
const READ_ONLY_CATEGORIES: ReadonlySet<NoteShortcutCategory> = new Set([
  'Find',
  'Focus',
  'View',
  'Help',
]);

/** Keys vim leaves alone even off the Mac: the store history and the host's. */
const VIM_SAFE: ReadonlySet<ShortcutId> = new Set([
  'undo',
  'redo',
  'zoomIn',
  'zoomOut',
  'zoomReset',
  'showShortcuts',
]);

/**
 * The sheet's rows for a keymap. Off the Mac, vim takes most Ctrl chords for
 * its own (Ctrl-F, Ctrl-D, Ctrl-B, Ctrl-[ …) and the formatting keys are not
 * bound there, so a vim sheet lists only what still works: the history, Tab,
 * the Alt chords, the Tab-focus toggle, zoom and the sheet itself.
 *
 * A `readOnly` mount binds no formatting, history or list keys
 * (`editor.ts`), so its sheet keeps only Find, Focus, View and Help.
 */
export function noteShortcuts(
  keymap: 'default' | 'vim' = 'default',
  mac: boolean = isMac,
  readOnly: boolean = false,
): NoteShortcutEntry[] {
  const vim = keymap === 'vim';
  const shadowedByVim = (key: string, id: ShortcutId) =>
    vim && !mac && !VIM_SAFE.has(id) && key.split('+').includes('Mod');
  const format: Row[] = [
    ...NOTE_FORMAT_SHORTCUTS.filter((s) => !/^heading[2-6]$/.test(s.id)).map(
      (s): Row => ({
        category: 'Format',
        keys: [s.id === 'heading1' ? 'Mod+Alt+1–6' : s.combo],
        id: s.id === 'heading1' ? 'headings' : s.id,
      }),
    ),
  ];
  return [...format, ...rows(mac)]
    .filter((r) => !(vim && r.defaultOnly))
    .filter((r) => !readOnly || READ_ONLY_CATEGORIES.has(r.category))
    .map((r) => ({ ...r, keys: r.keys.filter((k) => !shadowedByVim(k, r.id)) }))
    .filter((r) => r.keys.length > 0)
    .map((r) => entry(r.category, r.keys, r.id));
}

function entry(
  category: NoteShortcutCategory,
  keys: ReadonlyArray<string>,
  id: ShortcutId,
): NoteShortcutEntry {
  return {
    category,
    keys,
    get description() {
      return notesEditorMessages().shortcuts[id];
    },
  };
}

/** A category's heading in the UI language. */
export function noteShortcutCategoryLabel(category: NoteShortcutCategory): string {
  return notesEditorMessages().shortcuts.categories[category];
}
