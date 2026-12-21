// Store
export type {
  NoteStore,
  NoteAuthorSpan,
  NoteTextChange,
  NoteRemoteChange,
  NotePeerSelection,
  NoteSelection,
} from './store/store.js';
export { MemNoteStore } from './store/memory.js';
export { readOnlyNoteStore } from './store/read-only.js';
export type { Unsubscribe } from './types.js';
export {
  MAX_DISPLAY_NAME_LENGTH,
  sanitizeDisplayName,
} from './display-name.js';

// View
export {
  initialize,
  type NoteEditorAPI,
  type NoteEditorOptions,
  type ThemeMode,
  type NoteViewMode,
  type NoteKeymap,
} from './view/editor.js';
export type {
  NoteInlineFormats,
  NoteHeadingLevel,
} from './view/commands.js';
export type { NoteListKind } from './view/list-commands.js';
export {
  NOTE_FORMAT_SHORTCUTS,
  NOTE_SHORTCUT_CATEGORIES,
  noteShortcuts,
  noteShortcutCategoryLabel,
  type NoteFormatShortcut,
  type NoteShortcutCategory,
  type NoteShortcutEntry,
} from './view/shortcuts.js';
export {
  PreviewCursors,
  type PreviewPeerCursor,
} from './view/preview-cursors.js';
export type { UploadImage } from './view/image-upload.js';
export { noteStoreFacet, noteSync } from './view/note-sync.js';
export {
  noteRemoteSelections,
  noteRemoteSelectionsTheme,
} from './view/remote-selection.js';
export {
  anonymousAuthorLabel,
  computeBlameLabels,
  noteBlameGutter,
  noteBlameTracker,
} from './view/blame-gutter.js';
// Lets a shared-link mount append its `?token=` to workspace image URLs at
// render time (see `setImageUrlResolver`'s comment in `view/preview.ts`).
export { setImageUrlResolver } from './view/preview.js';
