import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import {
  Compartment,
  EditorSelection,
  EditorState,
  Prec,
  Transaction,
  ChangeSet,
  type ChangeDesc,
  type Extension,
  type Text,
} from '@codemirror/state';
import { EditorView, keymap, placeholder, type KeyBinding } from '@codemirror/view';
import { CodeMirror, vim } from '@replit/codemirror-vim';
import { basicSetup } from '@uiw/codemirror-extensions-basic-setup';
import type { NoteStore, NoteSelection } from '../store/store.js';
import { readOnlyNoteStore } from '../store/read-only.js';
import { noteStoreFacet, noteSync } from './note-sync.js';
import {
  noteRemoteSelections,
  noteRemoteSelectionsTheme,
} from './remote-selection.js';
import { NotePreview } from './preview.js';
import { BLOCK_END_LINE_ATTR, BLOCK_LINE_ATTR } from './preview-blocks.js';
import {
  PreviewCursors,
  type PreviewPeerCursor,
} from './preview-cursors.js';
import { PREVIEW_SYNC_MAX_CHARS, PreviewScheduler } from './preview-scheduler.js';
import { noteCodeLanguage } from './code-languages.js';
import {
  NOTE_FONT_SIZE_PX,
  NOTE_SOURCE_SURFACE,
  noteEditorFontSize,
  noteFontSizePx,
  noteEditorTheme,
  noteMarkdownTags,
} from './theme.js';
import {
  computeActiveFormats,
  toggleBold,
  toggleItalic,
  toggleStrikethrough,
  toggleInlineCode,
  toggleLink,
  toggleQuote,
  insertCodeBlock,
  insertFoldout,
  insertTable,
  setHeading,
  type NoteHeadingLevel,
  type NoteInlineFormats,
} from './commands.js';
import {
  imageFilesOf,
  noteImageUpload,
  startImageUploads,
  type UploadImage,
} from './image-upload.js';
import { noteBlameGutter, noteBlameTracker } from './blame-gutter.js';
import {
  indentList,
  indentListKey,
  outdentList,
  outdentListKey,
  setTaskChecked,
  toggleTaskKey,
  toggleBulletList,
  toggleOrderedList,
  toggleTaskList,
} from './list-commands.js';
import { noteCheckboxInput } from './checkbox-input.js';
import { notesEditorMessages } from './messages.js';
import { NOTE_FORMAT_SHORTCUTS, codeMirrorKey } from './shortcuts.js';

export type ThemeMode = 'light' | 'dark';

/**
 * The formatting shortcuts, mirroring Google Docs (the docs package's
 * `shortcuts-catalog.ts`) so a key a writer already knows does the same thing
 * here. Each runs the same command as its toolbar button. The keys come from
 * the help sheet's catalog (`NOTE_FORMAT_SHORTCUTS`), so the two cannot drift.
 *
 * `macOnly` binds them under `mac` alone, which CodeMirror reads only on a Mac.
 * That is the vim keymap's variant: there `Mod` is Ctrl off the Mac, and
 * Ctrl-B / Ctrl-I / Ctrl-K are vim's own page-up, jump-forward and digraph
 * keys, which a vim user expects to keep. On a Mac `Mod` is Cmd, which vim
 * never uses.
 */
function formattingBindings(macOnly: boolean): KeyBinding[] {
  const run =
    (command: (view: EditorView) => void) =>
    (view: EditorView): boolean => {
      command(view);
      return true;
    };
  const commands: Record<
    (typeof NOTE_FORMAT_SHORTCUTS)[number]['id'],
    (view: EditorView) => void
  > = {
    bold: toggleBold,
    italic: toggleItalic,
    strikethrough: toggleStrikethrough,
    inlineCode: toggleInlineCode,
    link: toggleLink,
    quote: toggleQuote,
    codeBlock: insertCodeBlock,
    numberedList: toggleOrderedList,
    bulletedList: toggleBulletList,
    checklist: toggleTaskList,
    normalText: (view) => setHeading(view, 0),
    heading1: (view) => setHeading(view, 1),
    heading2: (view) => setHeading(view, 2),
    heading3: (view) => setHeading(view, 3),
    heading4: (view) => setHeading(view, 4),
    heading5: (view) => setHeading(view, 5),
    heading6: (view) => setHeading(view, 6),
  };
  const bindings = NOTE_FORMAT_SHORTCUTS.map(
    ({ combo, id }) => [codeMirrorKey(combo), commands[id]] as const,
  );
  return bindings.map(([key, command]) =>
    macOnly ? { mac: key, run: run(command) } : { key, run: run(command) },
  );
}

/**
 * The list keys, which act only on list lines and otherwise fall through:
 * Tab / Shift-Tab and Mod-] / Mod-[ nest and lift list items the way the
 * toolbar's Indent / Outdent do (a plain indent does not nest an ordered
 * item), and Mod-Enter checks a task (elsewhere it stays CodeMirror's insert
 * blank line).
 *
 * Tab is bound in both keymaps (vim binds no Tab). The Mod chords follow
 * `formattingBindings`' `macOnly`: off the Mac vim owns Ctrl-[ (Escape).
 */
function listKeyBindings(macOnly: boolean): KeyBinding[] {
  const mod = (key: string, run: (view: EditorView) => boolean): KeyBinding =>
    macOnly ? { mac: key, run } : { key, run };
  return [
    { key: 'Tab', run: indentListKey, shift: outdentListKey },
    mod('Mod-]', indentListKey),
    mod('Mod-[', outdentListKey),
    mod('Mod-Enter', toggleTaskKey),
  ];
}

/**
 * Restore the caret/selection returned by `store.undo()/redo()`. The reverted
 * text has already been applied by the remote subscription without a selection
 * (a peer edit carries none), so this puts the caret back where it belonged.
 * Endpoints are clamped to the current document — a peer may have shortened it
 * since the selection was recorded. A `null` selection leaves the caret as-is.
 */
function applyRestoredSelection(
  view: EditorView,
  sel: NoteSelection | null,
): void {
  if (!sel) return;
  const len = view.state.doc.length;
  const anchor = Math.min(Math.max(0, sel.anchor), len);
  const head = Math.min(Math.max(0, sel.head), len);
  view.dispatch({
    selection: EditorSelection.range(anchor, head),
    scrollIntoView: true,
  });
}

/**
 * Route vim's `u` / `<C-r>` to the note store's Yorkie-native history.
 *
 * CodeMirror's own history extension is disabled (see `buildExtensions`), and
 * `@replit/codemirror-vim` implements those keys by calling
 * `CodeMirror.commands.undo/redo`, which delegate to `@codemirror/commands`'
 * `undo(view)` — a no-op without the history extension. The vim action reads
 * `CodeMirror.commands` at call time, so replacing the entry here is enough.
 * The store is resolved from the view's own facet, so editors that are not
 * notes (none today) fall through to the original command.
 */
const defaultVimHistory = {
  undo: CodeMirror.commands.undo,
  redo: CodeMirror.commands.redo,
};
let vimHistoryRouted = false;
function routeVimHistoryToStore(): void {
  if (vimHistoryRouted) return;
  vimHistoryRouted = true;
  const route =
    (kind: 'undo' | 'redo') =>
    (cm: CodeMirror): void => {
      const store: NoteStore | undefined = cm.cm6.state.facet(noteStoreFacet);
      // A read-only mount has nothing local to revert (and no write
      // permission), so it falls through with the rest.
      if (store && cm.cm6.state.facet(EditorView.editable)) {
        applyRestoredSelection(cm.cm6, store[kind]());
        return;
      }
      defaultVimHistory[kind](cm);
    };
  CodeMirror.commands.undo = route('undo');
  CodeMirror.commands.redo = route('redo');
}

/**
 * Pane layout mode (mirrors CodePair's editor modes):
 * - `edit` — editor only
 * - `both` — editor + preview split
 * - `view` — preview only (reading mode)
 */
export type NoteViewMode = 'edit' | 'both' | 'view';

/** Editor keybinding mode (mirrors CodePair's CodeKeyType). */
export type NoteKeymap = 'default' | 'vim';

/** Public API returned by initialize(). */
export interface NoteEditorAPI {
  /** Current markdown text. */
  getText(): string;
  /** Switch the editor color theme. */
  setTheme(mode: ThemeMode): void;
  /** Switch the pane layout: editor only / split / preview only. */
  setViewMode(mode: NoteViewMode): void;
  /** Current pane layout mode. */
  getViewMode(): NoteViewMode;
  /** Switch the editor keybinding mode (default / vim). */
  setKeymap(mode: NoteKeymap): void;
  /** Current editor keybinding mode. */
  getKeymap(): NoteKeymap;
  /**
   * Show or hide the blame gutter (who last edited each line), to the left of
   * the line numbers. Off unless switched on: while off the editor carries no
   * extra gutter at all, so the layout is byte-for-byte what it was before the
   * feature existed.
   */
  setShowAuthors(show: boolean): void;
  /** Whether the blame gutter is currently shown. */
  getShowAuthors(): boolean;
  /**
   * Show or hide the participants' cursors drawn over the rendered preview.
   * On unless switched off — a note shown in reading mode is usually being
   * presented, and who is pointing where is the point of showing it — with
   * the switch there for a clean, markerless read.
   */
  setShowCursors(show: boolean): void;
  /** Whether the preview's participant cursors are shown. */
  getShowCursors(): boolean;
  /**
   * Scale the note's text: the source font (14px × `zoom`; on a coarse
   * pointer 16px × `zoom`, never under 16px while editable) and the rendered
   * preview's type together, so either pane, or both, reads at the level the
   * host's zoom control shows. A font size rather than a transform, so text
   * re-wraps to the pane. Ignores anything but a finite positive number;
   * clamping to a range is the host's business.
   */
  setZoom(zoom: number): void;
  /** The current text zoom (1 = 100%). */
  getZoom(): number;
  /**
   * Scroll the preview to the block a peer's caret sits in ("follow the
   * presenter"). False when the preview is not on screen, or that peer has no
   * position in it.
   */
  followPeer(clientID: string): boolean;
  /** Whether `followPeer` would scroll anywhere for this peer. */
  canFollowPeer(clientID: string): boolean;
  /** Toggle `**bold**` around the selection. */
  toggleBold(): void;
  /** Toggle `*italic*` around the selection. */
  toggleItalic(): void;
  /** Toggle `~~strikethrough~~` around the selection. */
  toggleStrikethrough(): void;
  /** Toggle `` `inline code` `` around the selection. */
  toggleInlineCode(): void;
  /** Wrap the selection as a `[text](url)` link, or unwrap the link at cursor. */
  toggleLink(): void;
  /**
   * Set the selected lines to heading `level` (1–6), or back to a plain line
   * with 0. Not a toggle — re-applying the current level changes nothing.
   */
  setHeading(level: NoteHeadingLevel): void;
  /** Prefix the selected lines with `> `, or strip it when all are quoted. */
  toggleQuote(): void;
  /** Fence the selection as a ``` code block, or open an empty fence. */
  insertCodeBlock(): void;
  /**
   * Insert a `<details>`/`<summary>` foldout skeleton at the cursor, caret
   * inside the summary. Not a toggle — foldouts nest.
   */
  insertFoldout(): void;
  /** Insert a `rows`×`cols` markdown table skeleton at the cursor. */
  insertTable(rows: number, cols: number): void;
  /**
   * Toggle `- ` bullets over every line the selection covers. All four list
   * commands below apply to the whole selected block, and toggling a kind that
   * is already on every line turns those lines back into plain paragraphs.
   */
  toggleBulletList(): void;
  /** Toggle `1. ` numbering over every line the selection covers. */
  toggleOrderedList(): void;
  /** Toggle `- [ ] ` checkboxes over every line the selection covers. */
  toggleTaskList(): void;
  /** Nest the selected list lines one level deeper. */
  indentList(): void;
  /** Move the selected list lines one level out. */
  outdentList(): void;
  /**
   * Upload the image files and insert each as `![alt](url)` at the cursor.
   * Non-image files are ignored. A no-op unless the editor was mounted with an
   * `uploadImage` option (read-only mounts never have one).
   */
  insertImageFiles(files: ArrayLike<File>): void;
  /** Whether image upload is available on this editor. */
  canInsertImage(): boolean;
  /**
   * Undo this client's last edit through the store's history. In a
   * collaborative session a peer's concurrent edit is preserved.
   */
  undo(): void;
  /** Redo the last undone local edit. */
  redo(): void;
  /** Whether there is a local edit to undo. */
  canUndo(): boolean;
  /** Whether there is an undone local edit to redo. */
  canRedo(): boolean;
  /** Inline markdown formats active at the current selection. */
  getActiveFormats(): NoteInlineFormats;
  /**
   * Register a callback fired whenever the selection or document changes, with
   * the inline formats now active (drives toolbar toggle highlighting). Only
   * one callback is kept; call with `null` to clear.
   */
  onSelectionChange(cb: ((formats: NoteInlineFormats) => void) | null): void;
  /**
   * Switch from the preview to the source, at the place being read, with the
   * caret there and the editor focused. Focus is taken synchronously: iOS
   * raises its keyboard only from inside the tap's own handler. A no-op on a
   * read-only mount.
   */
  startEditing(): void;
  /** Focus the editor. */
  focus(): void;
  /** Tear down the editor and its listeners. */
  dispose(): void;
}

/**
 * Mount a collaborative markdown editor into `container`.
 *
 * Left pane: CodeMirror markdown source, synced to `store` (local edits →
 * store.editText; remote changes → CM transactions). Right pane: live
 * markdown preview re-rendered from the editor content as it changes
 * (so both local and remote edits reflect), shortly after rather than on every
 * change when the note is large, and not at all while hidden.
 */
export interface NoteEditorOptions {
  /**
   * Upload an image file and resolve with the URL to reference it by, or
   * `null` if the host handled the failure itself. Omit to disable image
   * insertion entirely (paste, drop, and `insertImageFiles` all become no-ops).
   */
  uploadImage?: UploadImage;
  /**
   * Mount with the blame gutter shown. Defaults to `false` — the feature is
   * opt-in, and while off neither of its extensions is installed, so nothing
   * about the *editor* differs from before it existed. It does not gate the
   * attribution: whether an edit records who made it is the store's business
   * (`YorkieNoteStore.editText` records it either way), so this decides what a
   * reader sees and nothing about what a writer leaves behind.
   */
  showAuthors?: boolean;
  /**
   * Draw the participants' cursors over the rendered preview. Defaults to
   * true: the preview is what gets put on screen when a note is presented,
   * and the markers are what let the audience see where anyone is.
   */
  showCursors?: boolean;
  /** Text zoom to mount at (see `setZoom`). Defaults to 1. */
  zoom?: number;
}

/** A task's checkbox and the space after it; the first match is the task's. */
const TASK_BOX_RE = /\[[ x]\]\s*/i;

/** Whether the primary pointer is a finger. */
const isCoarsePointer = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(pointer: coarse)').matches;

/** How far below its pane's top edge a line kept in place is put. */
const PLACE_MARGIN_PX = 16;

/** A zoom `setZoom` accepts. */
const isZoom = (z: number | undefined): z is number =>
  typeof z === 'number' && Number.isFinite(z) && z > 0;

export function initialize(
  container: HTMLElement,
  noteStore: NoteStore,
  theme: ThemeMode = 'light',
  readOnly = false,
  viewMode: NoteViewMode = 'both',
  options: NoteEditorOptions = {},
): NoteEditorAPI {
  routeVimHistoryToStore();
  // A read-only mount is guarded at the STORE first, not only at the view. The
  // view-level gates below (`EditorState.readOnly`, the `changeFilter`) only
  // see CodeMirror transactions, and the store's own mutators are reachable
  // without one — `runHistory()` is the proof, it needed a hand-written
  // `readOnly` check of its own. Everything past this line talks to the
  // guarded handle, so a write path added later is inert on a viewer mount by
  // construction. Mirrors `readOnlyDocStore` in the docs package.
  const store = readOnly ? readOnlyNoteStore(noteStore) : noteStore;
  const uploadImage = readOnly ? undefined : options.uploadImage;
  container.style.display = 'flex';
  container.style.alignItems = 'stretch';
  container.style.height = '100%';

  const editorEl = document.createElement('div');
  editorEl.dataset.role = 'note-editor';
  editorEl.style.flex = '1 1 50%';
  // The CodeMirror `.cm-scroller` owns scrolling (see the theme below); keep
  // this wrapper clipped so there is no double scrollbar.
  editorEl.style.overflow = 'hidden';
  editorEl.style.minWidth = '0';

  // Preview checkboxes write straight back into the source line, so ticking a
  // task in the preview is an ordinary document edit (synced, undoable). A
  // read-only mount passes no callback, leaving the checkboxes disabled.
  const preview = new NotePreview({
    theme,
    onToggleTask: readOnly
      ? undefined
      : (line, checked) => {
          const current = currentLineOf(line);
          // Catch up before writing. The line may have survived without being
          // a task any more (a fence opened above it), which only a render
          // can tell; and if the task is gone, this is the click's answer.
          scheduler.flush();
          if (current === null || !preview.hasTaskAt(current - 1)) return;
          setTaskChecked(view, current, checked);
          scheduler.flush();
        },
  });
  preview.el.style.flex = '1 1 50%';
  preview.el.style.overflow = 'auto';
  // Vertical padding matters: `prose` zeroes the first child's margin-top
  // (.note-preview > :first-child), so a first-line heading would otherwise
  // sit flush against the top edge.
  preview.el.style.padding = '16px 20px';
  // Reading mode (`view`) centres the text in a ~75-character column; see
  // `applyViewMode`.
  preview.el.style.minWidth = '0';

  // Draggable divider between the editor and preview (split mode only), so the
  // user can adjust the two panes' widths — the native equivalent of CodePair's
  // react-resizable-layout splitter.
  const divider = document.createElement('div');
  divider.dataset.role = 'note-divider';
  divider.style.flex = '0 0 auto';
  // The painted hairline is the middle pixel of 25px, so the rest is pure hit
  // area. Its leading 12px carry the source pane's work surface, so the tint
  // runs up to the hairline instead of stopping short of it. It used to
  // be 7px, which is a fingernail on a phone — and combined with the missing
  // `touch-action` below made the split read as fixed there. `box-sizing` is
  // stated rather than inherited because the host app's CSS reset decides it
  // otherwise (Tailwind's preflight sets `border-box` on everything), and that
  // is what turns these numbers into a hairline instead of a 7px band.
  divider.style.boxSizing = 'border-box';
  divider.style.width = '25px';
  divider.style.cursor = 'col-resize';
  divider.style.alignSelf = 'stretch';
  divider.style.background = `linear-gradient(to right, ${NOTE_SOURCE_SURFACE} 12px, var(--border, rgba(0,0,0,0.08)) 12px 13px, transparent 13px)`;
  divider.style.userSelect = 'none';
  // Without this the browser claims a horizontal drag on the divider as a pan
  // /scroll gesture, so `pointermove` never reaches the resize handler on
  // touch — the pane widths could not be adjusted with a finger at all.
  divider.style.touchAction = 'none';
  divider.setAttribute('role', 'separator');
  divider.setAttribute('aria-orientation', 'vertical');

  container.appendChild(editorEl);
  container.appendChild(divider);
  container.appendChild(preview.el);

  const themeExt = (mode: ThemeMode) => noteEditorTheme(mode);

  // Participant cursors over the rendered preview — the same peers, names and
  // colors the editor pane draws through `noteRemoteSelections`, so a note
  // being presented in `view` mode still shows who is where.
  const cursors = new PreviewCursors(preview.el);
  let showCursors = options.showCursors ?? true;
  cursors.setEnabled(showCursors);

  let currentViewMode: NoteViewMode = viewMode;

  /**
   * The document the preview shows and the changes made since. The preview can
   * trail the editor, and its `data-source-line` values are lines of THIS
   * document, so anything passing between the two maps through the changes.
   */
  let rendered: { doc: Text; changes: ChangeDesc };

  /**
   * The current line (1-based) of the task rendered from `line` (0-based), or
   * null when it is gone or no longer has a line of its own.
   *
   * Followed by what is left of the task's own text, not by mapping its line
   * start: a position at the start of a replaced range maps to the start of
   * the replacement, which may be a line pasted before the task. The checkbox
   * is not followed either, since indenting or ticking rewrites it and Enter
   * right after it leaves it behind on an empty item.
   */
  const currentLineOf = (line: number): number | null => {
    const { doc, changes } = rendered;
    if (line >= doc.lines) return null;
    const first = doc.line(line + 1);
    const box = TASK_BOX_RE.exec(first.text);
    if (!box) return null;
    // The box can have its line to itself, with the text on the next one.
    const wrapped = box.index + box[0].length === first.length;
    if (wrapped && line + 2 > doc.lines) return null;
    const { from, to, text } = wrapped ? doc.line(line + 2) : first;
    const start =
      from + (wrapped ? text.search(/[^\s>]|$/) : box.index + box[0].length);
    let pos: number | null = null;
    changes.iterGaps((posA, posB, length) => {
      const kept = Math.max(posA, start);
      if (pos === null && kept < Math.min(posA + length, to)) {
        pos = posB + (kept - posA);
      }
    });
    if (pos === null) return null;
    let current = view.state.doc.lineAt(pos);
    if (wrapped) {
      if (current.number === 1) return null;
      current = view.state.doc.line(current.number - 1);
      // The line above the text must still be a box and nothing else.
      const now = TASK_BOX_RE.exec(current.text);
      if (!now || now.index + now[0].length !== current.length) return null;
    }
    // Joined onto the end of the line above, whose own checkbox is the one a
    // toggle would now find.
    if (line > 0 && changes.mapPos(first.from - 1, -1) > current.from) {
      return null;
    }
    return current.number;
  };

  /**
   * Peer selections in the preview's terms: lines of the rendered document
   * rather than current character offsets. Endpoints are clamped to the local
   * document first, as the editor's own decorations are — a peer's recorded
   * selection can point past the end after a concurrent delete.
   */
  const peerCursors = (): PreviewPeerCursor[] => {
    const toRendered = rendered.changes.invertedDesc;
    const lineOf = (pos: number) =>
      rendered.doc.lineAt(
        toRendered.mapPos(Math.min(Math.max(0, pos), toRendered.length)),
      ).number - 1;
    return store.getPeerSelections().map((peer) => {
      const from = lineOf(Math.min(peer.from, peer.to));
      const to = lineOf(Math.max(peer.from, peer.to));
      return {
        clientID: peer.clientID,
        name: peer.name,
        color: peer.color,
        // The caret is the moving end of the selection, which is where the
        // peer actually is; `from > to` means they are selecting backwards.
        line: peer.from > peer.to ? from : to,
        fromLine: from,
        toLine: to,
      };
    });
  };

  /** Render the preview now, in place of any render still pending. */
  const renderPreview = () => {
    scheduler.cancel();
    const { doc } = view.state;
    preview.render(doc.toString());
    // After the render: should it throw, the preview still shows the old text.
    rendered = { doc, changes: ChangeSet.empty(doc.length) };
    // Blocks were replaced or moved, so the markers are placed again. A caret
    // move takes the other path — `setPeers` alone, no markdown re-render.
    cursors.setPeers(peerCursors());
  };
  const scheduler = new PreviewScheduler(renderPreview);

  /** Bring the preview up to date with a document change, now or shortly. */
  const updatePreview = (changes: ChangeDesc) => {
    // Hidden: `applyViewMode` renders the current text when it is shown, so
    // there is nothing to map to and no reason to collect a session's changes.
    if (currentViewMode === 'edit') return;
    rendered.changes = rendered.changes.composeDesc(changes);
    if (view.state.doc.length <= PREVIEW_SYNC_MAX_CHARS) renderPreview();
    else scheduler.schedule();
  };

  // Notifies the host (toolbar) of the active inline formats as the selection
  // or document changes, so it can highlight the format toggles.
  let selectionCb: ((formats: NoteInlineFormats) => void) | null = null;

  // Editor keybinding mode; `vim()` must sit at the front of the extension
  // list (before the default keymaps) to take precedence.
  let currentKeymap: NoteKeymap = 'default';

  // Compartments so theme / keymap switches reconfigure in place instead of
  // rebuilding the whole EditorState — a full rebuild would drop the editor's
  // view state (selection, scroll, plugin state) on every toggle.
  const themeCompartment = new Compartment();
  const keymapCompartment = new Compartment();
  // The blame gutter is two extensions with opposite ordering constraints (see
  // blame-gutter.ts), so each gets its own compartment and both are
  // reconfigured together.
  const blameGutterCompartment = new Compartment();
  const blameTrackerCompartment = new Compartment();
  let showAuthors = options.showAuthors ?? false;
  // Text zoom: the source font in its own compartment (so a level change
  // keeps the view state, as a theme switch does) and the preview's type
  // through `--note-zoom`, which the host stylesheet multiplies into the
  // preview's font size.
  const zoomCompartment = new Compartment();
  let zoom = isZoom(options.zoom) ? options.zoom : 1;
  const fontOptions = { coarse: isCoarsePointer(), editable: !readOnly };
  // Beside the source the preview is set at the source's size, so it takes the
  // same step up and the same floor on a coarse pointer. Alone it has a size
  // of its own (`note-preview-reading`).
  const applyPreviewZoom = () => {
    const scale =
      fontOptions.coarse && currentViewMode !== 'view'
        ? noteFontSizePx(zoom, fontOptions) / NOTE_FONT_SIZE_PX
        : zoom;
    preview.el.style.setProperty('--note-zoom', String(scale));
  };

  // Undo/redo live in the store (Yorkie `doc.history`), not in CodeMirror, so
  // that undo reverts only this client's ops and leaves a peer's concurrent
  // edit intact. The reverted text arrives back through the store's remote
  // subscription, which `noteSync` applies. Refresh the toolbar afterwards:
  // the store's depth changed, and the resulting transaction may land before
  // the pop is visible, so we don't rely on the docChanged listener alone.
  const runHistory = (kind: 'undo' | 'redo') => {
    // Undo/redo write to the store *directly*, not through a CodeMirror
    // transaction, so the read-only change filter below never sees them. A
    // read-only mount has no write permission and nothing local to revert, so
    // refuse here — this is the one API method whose write bypasses the view.
    // `store` is `readOnlyNoteStore`-guarded on such a mount anyway (its
    // `undo`/`redo` return null); this keeps the refusal local and explicit.
    if (readOnly) return;
    // The store applies the reverted text synchronously through the remote
    // subscription (noteSync) before returning; the returned selection is the
    // caret to restore, which that text transaction did not carry.
    const restored = store[kind]();
    applyRestoredSelection(view, restored);
    selectionCb?.(computeActiveFormats(view.state));
  };
  // Mirrors @codemirror/commands' historyKeymap, minus the selection-undo
  // entries (Yorkie has no selection history). Read-only mounts get no
  // binding at all — the document is not writable, so there is nothing local
  // to revert.
  const historyKeymap: Extension = readOnly
    ? []
    : keymap.of([
        {
          key: 'Mod-z',
          run: () => {
            runHistory('undo');
            return true;
          },
        },
        {
          key: 'Mod-y',
          mac: 'Mod-Shift-z',
          run: () => {
            runHistory('redo');
            return true;
          },
        },
        {
          key: 'Mod-Shift-z',
          run: () => {
            runHistory('redo');
            return true;
          },
        },
      ]);

  const keymapExt = (): Extension => {
    // CodeMirror deliberately leaves Tab out of the default keymap (so keyboard
    // users can tab out of the editor). Bind it explicitly for indent/outdent.
    // @replit/codemirror-vim binds no Tab key and lets it fall through (it only
    // preventDefaults keys it actually handles), so indentWithTab drives Tab
    // indent in both modes; `vim()` sits ahead of it so vim still wins for every
    // key it does handle.
    // Formatting keys are ahead of `basicSetup`'s keymaps (`Prec.high`), which
    // bind `Mod-i` to "select parent syntax". The list keys ride along, so on a
    // list line Tab nests the item before `indentWithTab` sees it. A read-only
    // mount gets none: every one of them is a write.
    const formatting = (macOnly: boolean): Extension =>
      readOnly
        ? []
        : Prec.high(
            keymap.of([
              ...formattingBindings(macOnly),
              ...listKeyBindings(macOnly),
            ]),
          );
    if (currentKeymap === 'vim') {
      return [vim(), formatting(true), keymap.of([indentWithTab])];
    }
    return [
      formatting(false),
      keymap.of([indentWithTab]),
      // Escape releases the Tab-indent focus trap (WCAG 2.1.2): with Tab bound
      // to indent it no longer moves focus out, so give keyboard users an
      // explicit exit. Low precedence so autocomplete / tooltip Escape handlers
      // still win first; only blurs when nothing else consumes Escape. (Vim owns
      // Escape itself, so this is default-mode only; there the exit is
      // CodeMirror's "Tab moves focus" toggle — Ctrl-M, Shift-Alt-M on a Mac —
      // which vim leaves unbound. Both are in the shortcut sheet.)
      Prec.low(
        keymap.of([
          {
            key: 'Escape',
            run: (v) => {
              v.contentDOM.blur();
              return true;
            },
          },
        ]),
      ),
    ];
  };

  const buildExtensions = (mode: ThemeMode): Extension[] => [
    keymapCompartment.of(keymapExt()),
    // After the keymap compartment so vim keeps its own history keys (`u`,
    // `<C-r>`), which route to the store via `routeVimHistoryToStore`.
    historyKeymap,
    // Before `basicSetup` (which brings the line numbers) so the blame gutter
    // renders to their left; empty while the feature is off.
    blameGutterCompartment.of(showAuthors ? noteBlameGutter : []),
    // CodeMirror's history is off: it can only restore a local snapshot, which
    // in a collaborative session overwrites whatever a peer typed in the
    // meantime. Yorkie's reverse-op undo is used instead.
    basicSetup({
      highlightSelectionMatches: false,
      history: false,
      historyKeymap: false,
      defaultKeymap: false,
    }),
    // `defaultKeymap`, minus `Mod-/` (toggle comment): Mod+/ is the shortcut
    // sheet on every surface (Google parity), so it must reach the host
    // unhandled. Markdown's "comment" is an HTML comment nobody reaches for by
    // key. Bound after `basicSetup`'s keymap so its bracket-pair Backspace
    // still runs before plain Backspace.
    keymap.of(defaultKeymap.filter((b) => b.key !== 'Mod-/')),
    // GFM, as the preview renders it: without it the source parses task
    // boxes as link references and has no strikethrough or table syntax.
    // `noteMarkdownTags` gives the block marks the theme colours their own
    // highlight tags; `codeLanguages` parses a fence's body in the language
    // its info string names, loaded lazily on first use.
    markdown({
      base: markdownLanguage,
      extensions: noteMarkdownTags,
      codeLanguages: noteCodeLanguage,
    }),
    // Only where it can be acted on: a viewer cannot start writing.
    readOnly ? [] : placeholder(notesEditorMessages().placeholder),
    // `[ ]` at the start of a line becomes a task item as the user types.
    noteCheckboxInput,
    themeCompartment.of(themeExt(mode)),
    zoomCompartment.of(noteEditorFontSize(zoom, fontOptions)),
    EditorView.lineWrapping,
    // `EditorView.editable` only drops `contenteditable`, so it stops typing
    // and nothing else: a command, a toolbar call, or any other programmatic
    // `view.dispatch` still produces a document change, and `noteSync` forwards
    // any non-remote change straight to `store.editText()` — a CRDT write. On a
    // viewer-role share link the webhook does refuse that write (enforcing is
    // the default — `isYorkieAuthEnforced`), but a refused `PushPull` wedges
    // the viewer's own sync, so the write must not be attempted in the first
    // place; and a deployment in shadow mode for a rollout would let it
    // through outright.
    //
    // So a read-only mount is enforced twice more, at the state:
    // `EditorState.readOnly` is the facet every CodeMirror command consults
    // (`@codemirror/commands`, autocomplete, the vim keymap) and is what makes
    // them decline rather than mutate...
    EditorState.readOnly.of(readOnly),
    // ...and the change filter is the chokepoint the store hangs off, the
    // engine's equivalent of the docs package's read-only store wrapper. A
    // change that never becomes a transaction never reaches `noteSync`, so
    // every local write path — the exported `NoteEditorAPI` formatting
    // commands, paste, drop, an image upload, a preview checkbox — is inert on
    // a viewer mount by construction rather than by each caller remembering to
    // check. Remote changes carry `Transaction.remote` and must still apply:
    // they are peers' edits arriving from the CRDT, which is exactly what a
    // viewer is here to read.
    readOnly
      ? EditorState.changeFilter.of((tr) =>
          Boolean(tr.annotation(Transaction.remote)),
        )
      : [],
    EditorView.editable.of(!readOnly),
    // Fill the wrapper's full height (so an empty note starts full-height, not
    // collapsed to one line) and let the internal scroller handle overflow.
    EditorView.theme({
      '&': { width: '100%', height: '100%' },
      '.cm-scroller': { overflow: 'auto' },
    }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) updatePreview(u.changes);
      if (u.docChanged || u.selectionSet) {
        selectionCb?.(computeActiveFormats(u.state));
      }
    }),
    // A read-only mount has no write permission, so there is nothing to upload
    // into — the extension is left off entirely rather than guarded per event.
    uploadImage ? noteImageUpload(uploadImage) : [],
    noteStoreFacet.of(store),
    noteSync,
    // After `noteSync` so it reads the store once the current local edit has
    // reached it (see blame-gutter.ts).
    blameTrackerCompartment.of(showAuthors ? noteBlameTracker : []),
    noteRemoteSelectionsTheme,
    noteRemoteSelections,
  ];

  const state = EditorState.create({
    doc: store.getText(),
    extensions: buildExtensions(theme),
  });

  // Nothing is rendered yet; `applyViewMode` below does it if the preview is
  // visible at all.
  rendered = { doc: state.doc, changes: ChangeSet.empty(state.doc.length) };
  const view = new EditorView({ state, parent: editorEl });

  // The preview's markers ride the same presence events the editor's remote
  // selections do. Only the markers move: the rendered markdown is untouched,
  // which is what keeps a peer typing from re-rendering the note on every
  // viewer's screen.
  const unsubPresence = store.subscribePresence(() => {
    // Hidden: showing the preview places the markers as part of its render.
    if (currentViewMode !== 'edit') cursors.setPeers(peerCursors());
  });

  let currentTheme = theme;

  // Toggle which panes are visible for the current layout mode. The preview
  // is not rendered while hidden, so showing it renders the current text here;
  // the editor is re-measured defensively on show.
  let splitRatio = 0.5; // editor's share of the width in split mode
  // The scroll sync's pending echoes (see the scroll sync below). Cleared on
  // every mode change: a pane hidden before its echo fired never fires it,
  // and a stale entry would swallow a genuine scroll to that position later.
  const written = new Map<HTMLElement, number>();
  const applyViewMode = (mode: NoteViewMode) => {
    currentViewMode = mode;
    written.clear();
    const showEditor = mode !== 'view';
    const showPreview = mode !== 'edit';
    const split = showEditor && showPreview;
    // Alone in the pane, the preview is a reading surface: a larger type step
    // (`note-preview-reading`, styled by the host) in a centred column of
    // ~75 characters. Percentage padding resolves against the container's
    // width, which is the preview's own width once it is the only pane, so
    // this is a max-width that keeps the scrollbar at the pane's edge.
    const reading = showPreview && !showEditor;
    applyPreviewZoom();
    // Hiding a focused editor does not reliably put the keyboard away.
    if (!showEditor) view.contentDOM.blur();
    preview.el.classList.toggle('note-preview-reading', reading);
    preview.el.style.paddingInline = reading
      ? 'max(20px, calc((100% - 46rem) / 2))'
      : '20px';
    editorEl.style.display = showEditor ? '' : 'none';
    preview.el.style.display = showPreview ? '' : 'none';
    divider.style.display = split ? '' : 'none';
    if (split) {
      editorEl.style.flex = `1 1 ${(splitRatio * 100).toFixed(3)}%`;
      preview.el.style.flex = `1 1 ${((1 - splitRatio) * 100).toFixed(3)}%`;
    } else {
      editorEl.style.flex = showEditor ? '1 1 100%' : '0 0 0';
      preview.el.style.flex = showPreview ? '1 1 100%' : '0 0 0';
    }
    if (showPreview) renderPreview();
    else scheduler.cancel();
    if (showEditor) view.requestMeasure();
  };
  applyViewMode(viewMode);

  /** The source lines (0-based) at the preview's top and bottom edges. */
  const previewLines = (): { first: number; last: number } => {
    const pane = preview.el.getBoundingClientRect();
    const top = pane.top + PLACE_MARGIN_PX;
    let first: number | null = null;
    let last = 0;
    // A list's items are tagged inside the list, so the deepest block across
    // the top edge, which comes last in document order, is the closest one.
    for (const el of preview.el.querySelectorAll(`[${BLOCK_LINE_ATTR}]`)) {
      const box = el.getBoundingClientRect();
      const line = Number(el.getAttribute(BLOCK_LINE_ATTR));
      if (box.top >= pane.bottom) break;
      if (box.bottom <= top) continue;
      if (first === null || box.top <= top) first = line;
      last = Math.max(last, Number(el.getAttribute(BLOCK_END_LINE_ATTR) ?? line));
    }
    return { first: preview.el.scrollTop > 0 ? (first ?? 0) : 0, last };
  };

  /** Scroll the preview to the block rendered from `line` (0-based). */
  const scrollPreviewTo = (line: number) => {
    let block: Element | null = null;
    for (const el of preview.el.querySelectorAll(`[${BLOCK_LINE_ATTR}]`)) {
      if (Number(el.getAttribute(BLOCK_LINE_ATTR)) > line) break;
      block = el;
    }
    if (!block || line === 0) return;
    preview.el.scrollTop +=
      block.getBoundingClientRect().top -
      preview.el.getBoundingClientRect().top -
      PLACE_MARGIN_PX;
  };

  const sourceLineAt = (line: number) =>
    view.state.doc.line(Math.min(line + 1, view.state.doc.lines));

  const scrollSourceTo = (line: number) => {
    if (line === 0) return;
    view.dispatch({
      effects: EditorView.scrollIntoView(sourceLineAt(line).from, {
        y: 'start',
        yMargin: PLACE_MARGIN_PX,
      }),
    });
  };

  /** Switch layout; one pane replacing the other opens at the same place. */
  const switchViewMode = (mode: NoteViewMode) => {
    const from = currentViewMode;
    if (mode === from) return;
    if (from === 'view' && mode === 'edit') {
      const { first } = previewLines();
      applyViewMode(mode);
      scrollSourceTo(first);
    } else if (from === 'edit' && mode === 'view') {
      const top = view.lineBlockAtHeight(view.scrollDOM.scrollTop).from;
      const line = view.state.doc.lineAt(top).number - 1;
      applyViewMode(mode);
      scrollPreviewTo(line);
    } else {
      applyViewMode(mode);
    }
  };

  // The software keyboard takes the pane's lower half, the line just tapped
  // included.
  let paneHeight = 0;
  const paneObserver =
    fontOptions.coarse && !readOnly && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          const height = editorEl.clientHeight;
          const shrank = height > 0 && height < paneHeight;
          paneHeight = height;
          if (!shrank || !view.hasFocus) return;
          view.dispatch({
            effects: EditorView.scrollIntoView(view.state.selection.main.head, {
              yMargin: PLACE_MARGIN_PX,
            }),
          });
        })
      : null;
  paneObserver?.observe(editorEl);

  // Divider drag: adjust splitRatio from the pointer x within the container.
  // `endDrag` is set while a drag is in flight so dispose() can tear down the
  // window listeners if the editor unmounts mid-drag.
  let endDrag: (() => void) | null = null;
  const onDividerPointerDown = (e: PointerEvent) => {
    if (currentViewMode !== 'both') return;
    e.preventDefault();
    const rect = container.getBoundingClientRect();
    // The divider sits *in* the flow, so the two panes share the container
    // minus its width — and since flex-shrink takes that width from each pane
    // in proportion to its basis, a pane's final width is `ratio * track`
    // exactly. Measuring the ratio against `rect.width` instead would leave
    // the divider trailing the pointer by up to its own width, which mattered
    // little at 7px and is visible at 25px.
    const track = rect.width - divider.offsetWidth;
    // Where inside the divider the pointer landed. Without it the ratio is
    // measured from the pointer rather than from the divider's leading edge,
    // so the very first `pointermove` re-centres the divider on the pointer —
    // a jump of up to the divider's whole width, which the widened 25px hit
    // area made plainly visible. Derived from `splitRatio` rather than read
    // back off `divider.getBoundingClientRect()` so it uses exactly the math
    // that positions the divider below, which makes a grab with no movement a
    // true no-op instead of one sub-pixel flex rounding away from it.
    const grabOffset = e.clientX - (rect.left + splitRatio * track);
    const onMove = (ev: PointerEvent) => {
      const ratio = (ev.clientX - grabOffset - rect.left) / track;
      splitRatio = Math.max(0.15, Math.min(0.85, ratio));
      editorEl.style.flex = `1 1 ${(splitRatio * 100).toFixed(3)}%`;
      preview.el.style.flex = `1 1 ${((1 - splitRatio) * 100).toFixed(3)}%`;
    };
    // `pointercancel` alongside `pointerup`: a touch drag — which the
    // divider's `touch-action: none` enables — is *cancelled* rather than
    // ended when the browser takes the pointer over (a system gesture, the
    // finger leaving the digitizer), and then no `pointerup` ever arrives. The
    // page would keep the `col-resize` cursor and the `user-select` lock, with
    // the move listener still tracking.
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.removeProperty('cursor');
      document.body.style.removeProperty('user-select');
      endDrag = null;
      view.requestMeasure();
    };
    endDrag = onUp;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };
  divider.addEventListener('pointerdown', onDividerPointerDown);

  // Proportional scroll sync between the editor scroller and the preview,
  // active only in split ('both') mode. Mirrors CodePair's react-scroll-sync,
  // which syncs by scroll percentage (not source-line mapping) and is on by
  // default.
  //
  // The echo of our own write is recognized by VALUE, not by time. A
  // programmatic `scrollTop` write reaches the destination's `scroll`
  // listener in the NEXT frame, so a lock released on `requestAnimationFrame`
  // (which runs in the same frame as the write) had already lifted when the
  // echo arrived: the echo then wrote the source back to where it was a frame
  // ago while the user kept scrolling it, and the lock it took swallowed the
  // user's next frame. Every other frame was lost — the source pane jerked
  // back and the preview moved at half rate. Remembering the position we
  // wrote and ignoring a `scroll` that lands exactly there leaves every
  // genuine scroll, in either pane, to drive the other.
  const editorScroller = view.scrollDOM;
  const scrollRatioOf = (el: HTMLElement) => {
    const range = el.scrollHeight - el.clientHeight;
    return range > 0 ? el.scrollTop / range : 0;
  };
  const applyScrollRatio = (el: HTMLElement, ratio: number) => {
    const range = el.scrollHeight - el.clientHeight;
    const before = el.scrollTop;
    el.scrollTop = ratio * range;
    // Read back: the browser snaps to device pixels. A write that changed
    // nothing fires no `scroll`, so there is no echo to wait for.
    if (el.scrollTop !== before) written.set(el, el.scrollTop);
    else written.delete(el);
  };
  const linkScroll = (src: HTMLElement, dst: HTMLElement) => () => {
    if (currentViewMode !== 'both') return;
    const echo = written.get(src);
    written.delete(src);
    if (echo !== undefined && Math.abs(src.scrollTop - echo) < 1) return;
    applyScrollRatio(dst, scrollRatioOf(src));
  };
  const onEditorScroll = linkScroll(editorScroller, preview.el);
  const onPreviewScroll = linkScroll(preview.el, editorScroller);
  editorScroller.addEventListener('scroll', onEditorScroll, { passive: true });
  preview.el.addEventListener('scroll', onPreviewScroll, { passive: true });

  return {
    getText: () => view.state.doc.toString(),
    setTheme: (mode: ThemeMode) => {
      if (mode === currentTheme) return;
      currentTheme = mode;
      // Reconfigure the theme compartment in place; a full state rebuild would
      // reset the view state (see the compartment comment above).
      view.dispatch({
        effects: themeCompartment.reconfigure(themeExt(mode)),
      });
      // Mermaid bakes its palette into the SVG it produces, so the preview
      // needs a repaint to follow the new theme.
      preview.setTheme(mode);
      if (currentViewMode !== 'edit') renderPreview();
    },
    setViewMode: switchViewMode,
    getViewMode: () => currentViewMode,
    setKeymap: (mode: NoteKeymap) => {
      if (mode === currentKeymap) return;
      currentKeymap = mode;
      // Reconfigure the keymap compartment in place so the current selection
      // survives a Default <-> Vim switch.
      view.dispatch({
        effects: keymapCompartment.reconfigure(keymapExt()),
      });
      view.focus();
    },
    getKeymap: () => currentKeymap,
    setShowAuthors: (show: boolean) => {
      if (show === showAuthors) return;
      showAuthors = show;
      view.dispatch({
        effects: [
          blameGutterCompartment.reconfigure(show ? noteBlameGutter : []),
          blameTrackerCompartment.reconfigure(show ? noteBlameTracker : []),
        ],
      });
    },
    getShowAuthors: () => showAuthors,
    setShowCursors: (show: boolean) => {
      if (show === showCursors) return;
      showCursors = show;
      cursors.setEnabled(show);
    },
    getShowCursors: () => showCursors,
    setZoom: (next: number) => {
      if (!isZoom(next) || next === zoom) return;
      zoom = next;
      view.dispatch({
        effects: zoomCompartment.reconfigure(
          noteEditorFontSize(zoom, fontOptions),
        ),
      });
      applyPreviewZoom();
    },
    getZoom: () => zoom,
    followPeer: (clientID: string) => {
      // Nothing to scroll to while the preview is not on screen.
      if (currentViewMode === 'edit') return false;
      // The peer may be in a block a pending render has yet to add.
      scheduler.flush();
      return cursors.scrollToPeer(clientID);
    },
    canFollowPeer: (clientID: string) =>
      currentViewMode !== 'edit' && cursors.canFollow(clientID),
    toggleBold: () => toggleBold(view),
    toggleItalic: () => toggleItalic(view),
    toggleStrikethrough: () => toggleStrikethrough(view),
    toggleInlineCode: () => toggleInlineCode(view),
    toggleLink: () => toggleLink(view),
    setHeading: (level) => setHeading(view, level),
    toggleQuote: () => toggleQuote(view),
    insertCodeBlock: () => insertCodeBlock(view),
    insertFoldout: () => insertFoldout(view),
    insertTable: (rows, cols) => insertTable(view, rows, cols),
    toggleBulletList: () => toggleBulletList(view),
    toggleOrderedList: () => toggleOrderedList(view),
    toggleTaskList: () => toggleTaskList(view),
    indentList: () => indentList(view),
    outdentList: () => outdentList(view),
    insertImageFiles: (files) => {
      if (!uploadImage) return;
      const images = imageFilesOf(files);
      if (images.length === 0) return;
      startImageUploads(
        view,
        images,
        view.state.selection.main.to,
        uploadImage,
      );
      // The file picker took focus; hand it back so the caret is where the
      // image will land and typing continues normally.
      view.focus();
    },
    canInsertImage: () => Boolean(uploadImage),
    undo: () => {
      runHistory('undo');
      view.focus();
    },
    redo: () => {
      runHistory('redo');
      view.focus();
    },
    // A read-only mount refuses `undo`/`redo`, so report nothing to revert
    // rather than offering a host a control that would do nothing.
    canUndo: () => !readOnly && store.canUndo(),
    canRedo: () => !readOnly && store.canRedo(),
    getActiveFormats: () => computeActiveFormats(view.state),
    onSelectionChange: (cb) => {
      selectionCb = cb;
    },
    startEditing: () => {
      if (readOnly) return;
      if (currentViewMode === 'view') {
        const { first, last } = previewLines();
        switchViewMode('edit');
        // Where the caret was left, if that is still in sight; else it goes
        // to the line being read.
        const { head } = view.state.selection.main;
        const caret = view.state.doc.lineAt(head).number - 1;
        if (caret < first || caret > last) {
          view.dispatch({ selection: { anchor: sourceLineAt(first).to } });
        }
      }
      view.focus();
    },
    focus: () => view.focus(),
    dispose: () => {
      paneObserver?.disconnect();
      scheduler.cancel();
      endDrag?.(); // tear down window listeners if a divider drag is in flight
      editorScroller.removeEventListener('scroll', onEditorScroll);
      preview.el.removeEventListener('scroll', onPreviewScroll);
      divider.removeEventListener('pointerdown', onDividerPointerDown);
      unsubPresence();
      cursors.destroy();
      view.destroy();
    },
  };
}
