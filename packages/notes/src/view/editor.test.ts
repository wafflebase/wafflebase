import { describe, it, expect, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { MemNoteStore } from '../store/memory.js';
import type { NoteRemoteChange, NotePeerSelection } from '../store/store.js';
import { initialize } from './editor.js';
import type { NoteEditorOptions, NoteViewMode } from './editor.js';
import { NotePreview } from './preview.js';

describe('initialize', () => {
  it('mounts an editor showing the store text and a rendered preview', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore('# Title\n\nhello');
    const api = initialize(container, store, 'light');

    expect(api.getText()).toBe('# Title\n\nhello');
    // CodeMirror content is present
    expect(container.querySelector('.cm-editor')).toBeTruthy();
    // Preview rendered the heading as an <h1>
    const preview = container.querySelector('[data-role="note-preview"]');
    expect(preview?.querySelector('h1')).toBeTruthy();
    expect(preview?.textContent).toContain('Title');

    api.dispose();
    container.remove();
  });

  it('is read-only when requested', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const api = initialize(container, new MemNoteStore('x'), 'light', true);
    expect(container.querySelector('.cm-content')?.getAttribute('contenteditable')).toBe('false');
    api.dispose();
    container.remove();
  });

  it('lets no write reach the store on a read-only mount', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore('hello');
    const editText = vi.spyOn(store, 'editText');
    const undo = vi.spyOn(store, 'undo');
    const api = initialize(container, store, 'light', true, 'edit');

    // `EditorView.editable` only drops contenteditable; every path below is
    // programmatic and would otherwise dispatch a document change that
    // `noteSync` forwards to the CRDT.
    api.toggleBold();
    api.setHeading(2);
    api.toggleTaskList();
    api.insertTable(2, 2);
    api.insertCodeBlock();
    api.undo();
    api.redo();

    expect(api.getText()).toBe('hello');
    expect(store.getText()).toBe('hello');
    expect(editText).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
    expect(api.canUndo()).toBe(false);
    expect(api.canRedo()).toBe(false);

    api.dispose();
    container.remove();
  });

  it('still applies remote changes on a read-only mount', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore('hello');
    let emit: ((change: NoteRemoteChange) => void) | null = null;
    const subscribe = store.subscribeRemote.bind(store);
    vi.spyOn(store, 'subscribeRemote').mockImplementation((listener) => {
      emit = listener;
      return subscribe(listener);
    });
    const api = initialize(container, store, 'light', true, 'edit');

    // A peer's edit arrives through the store's remote subscription; the
    // read-only filter must let it through — that is what the viewer is reading.
    emit!({ type: 'edits', changes: [{ from: 5, to: 5, insert: ' world' }] });

    expect(api.getText()).toBe('hello world');

    api.dispose();
    container.remove();
  });

  it('honors the initial view mode and switches panes', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    // Start in 'view' (preview only) — the read-only share default.
    const api = initialize(container, new MemNoteStore('# Hi'), 'light', false, 'view');
    const editorEl = container.querySelector<HTMLElement>('[data-role="note-editor"]')!;
    const previewEl = container.querySelector<HTMLElement>('[data-role="note-preview"]')!;

    expect(api.getViewMode()).toBe('view');
    expect(editorEl.style.display).toBe('none');
    expect(previewEl.style.display).not.toBe('none');

    api.setViewMode('edit');
    expect(api.getViewMode()).toBe('edit');
    expect(editorEl.style.display).not.toBe('none');
    expect(previewEl.style.display).toBe('none');

    api.setViewMode('both');
    expect(api.getViewMode()).toBe('both');
    expect(editorEl.style.display).not.toBe('none');
    expect(previewEl.style.display).not.toBe('none');

    api.dispose();
    container.remove();
  });

  it('routes undo/redo through the store, not CodeMirror history', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore('hello');
    const api = initialize(container, store, 'light');

    expect(api.canUndo()).toBe(false);
    // Type through CodeMirror so the edit reaches the store the normal way.
    const view = EditorView.findFromDOM(container)!;
    view.dispatch({ changes: { from: 5, insert: '!' }, userEvent: 'input.type' });
    expect(store.getText()).toBe('hello!');
    expect(api.canUndo()).toBe(true);

    api.undo();
    // The store reverted and pushed the result back into the editor.
    expect(store.getText()).toBe('hello');
    expect(api.getText()).toBe('hello');
    expect(api.canUndo()).toBe(false);
    expect(api.canRedo()).toBe(true);

    api.redo();
    expect(api.getText()).toBe('hello!');

    api.dispose();
    container.remove();
  });

  it('restores the caret the store returns after undo/redo', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    // Seed one undo unit directly so the pre/post-edit carets are known without
    // depending on the view holding focus (the live-caret publisher is
    // focus-gated, which jsdom cannot satisfy).
    const store = new MemNoteStore('hello world');
    store.setLocalSelection(3, 3); // pre-edit caret
    store.batch(() => {
      store.editText(3, 3, 'X');
      store.recordSelectionForHistory({ anchor: 4, head: 4 }); // post-edit caret
    });
    const api = initialize(container, store, 'light');
    const view = EditorView.findFromDOM(container)!;
    expect(api.getText()).toBe('helXlo world');

    api.undo();
    // The reverted text arrives as a selection-less remote transaction; the
    // caret lands at 3 only because the store's returned selection is applied.
    expect(api.getText()).toBe('hello world');
    expect(view.state.selection.main.anchor).toBe(3);
    expect(view.state.selection.main.head).toBe(3);

    api.redo();
    expect(api.getText()).toBe('helXlo world');
    expect(view.state.selection.main.head).toBe(4);

    api.dispose();
    container.remove();
  });

  it('does not re-push an undo result into the store', () => {
    // Regression guard for the echo loop: the store's undo arrives as a
    // remote-tagged transaction, which noteSync must not send back as a
    // forward edit (that would strand the undo stack one step behind).
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore('ab');
    const api = initialize(container, store, 'light');
    const view = EditorView.findFromDOM(container)!;

    view.dispatch({ changes: { from: 2, insert: 'c' }, userEvent: 'input.type' });
    api.undo();
    expect(store.getText()).toBe('ab');
    expect(store.canUndo()).toBe(false);
    expect(store.canRedo()).toBe(true);

    api.dispose();
    container.remove();
  });

  it('binds Mod-z / Mod-Shift-z to the store history', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore('hello');
    const api = initialize(container, store, 'light');
    const content = container.querySelector('.cm-content') as HTMLElement;
    const view = EditorView.findFromDOM(container)!;
    view.dispatch({ changes: { from: 5, insert: '!' }, userEvent: 'input.type' });

    // jsdom is not macOS, so CodeMirror resolves `Mod` to Ctrl here. A shifted
    // letter arrives as the uppercase `key`; CodeMirror recovers the base name
    // for the `Ctrl-Shift-z` lookup from `keyCode`, so both must be set.
    const press = (key: string, shift = false) =>
      content.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: shift ? key.toUpperCase() : key,
          keyCode: key.toUpperCase().charCodeAt(0),
          ctrlKey: true,
          shiftKey: shift,
          bubbles: true,
        }),
      );

    press('z');
    expect(store.getText()).toBe('hello');
    press('z', true);
    expect(store.getText()).toBe('hello!');

    api.dispose();
    container.remove();
  });

  it('leaves history unbound on a read-only mount', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore('hello');
    // Seed a unit directly on the store: a read-only view cannot type one.
    store.editText(5, 5, '!');
    const api = initialize(container, store, 'light', true);
    const content = container.querySelector('.cm-content') as HTMLElement;
    content.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }),
    );
    expect(store.getText()).toBe('hello!');

    api.dispose();
    container.remove();
  });

  // jsdom is not macOS, so `Mod` is Ctrl. CodeMirror recovers a shifted or
  // Alt-modified key's base name from `keyCode`, so it is set for every press.
  const pressKey = (
    content: HTMLElement,
    key: string,
    mods: { shift?: boolean; alt?: boolean } = {},
  ) =>
    content.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        keyCode: key.toUpperCase().charCodeAt(0),
        ctrlKey: true,
        shiftKey: mods.shift ?? false,
        altKey: mods.alt ?? false,
        bubbles: true,
        cancelable: true,
      }),
    );

  it('keeps CodeMirror\'s default editing keys but leaves Mod-/ to the host', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore('one\ntwo');
    const api = initialize(container, store, 'light');
    const content = container.querySelector('.cm-content') as HTMLElement;
    const view = EditorView.findFromDOM(container)!;
    view.dispatch({ selection: { anchor: 0 } });

    // `defaultKeymap` is re-registered filtered: Alt-ArrowDown (move line)
    // is one of its bindings and must still work.
    content.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        keyCode: 40,
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(store.getText()).toBe('two\none');

    // Mod-/ (toggle comment) is the one binding dropped: the shortcut sheet.
    const slash = new KeyboardEvent('keydown', {
      key: '/',
      keyCode: 191,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    content.dispatchEvent(slash);
    expect(slash.defaultPrevented).toBe(false);
    expect(store.getText()).toBe('two\none');

    api.dispose();
    container.remove();
  });

  it('binds the Google Docs formatting shortcuts', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore('word');
    const api = initialize(container, store, 'light');
    const content = container.querySelector('.cm-content') as HTMLElement;
    const view = EditorView.findFromDOM(container)!;
    const selectAll = () =>
      view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });

    selectAll();
    pressKey(content, 'b');
    expect(store.getText()).toBe('**word**');
    pressKey(content, 'b');
    // `Mod-i` would otherwise be basicSetup's "select parent syntax".
    pressKey(content, 'i');
    expect(store.getText()).toBe('*word*');
    pressKey(content, 'i');
    pressKey(content, 'X', { shift: true });
    expect(store.getText()).toBe('~~word~~');
    pressKey(content, 'X', { shift: true });

    pressKey(content, '8', { shift: true });
    expect(store.getText()).toBe('- word');
    pressKey(content, '7', { shift: true });
    expect(store.getText()).toBe('1. word');
    pressKey(content, '9', { shift: true });
    expect(store.getText()).toBe('- [ ] word');
    pressKey(content, '9', { shift: true });

    pressKey(content, '2', { alt: true });
    expect(store.getText()).toBe('## word');
    pressKey(content, '0', { alt: true });
    expect(store.getText()).toBe('word');

    selectAll();
    pressKey(content, 'k');
    expect(store.getText()).toBe('[word](url)');

    api.dispose();
    container.remove();
  });

  it('writes a heading set through the API to the store', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore('- item');
    const api = initialize(container, store, 'light');
    api.setHeading(3);
    expect(store.getText()).toBe('- ### item');
    expect(api.getActiveFormats().heading).toBe(3);
    api.setHeading(0);
    expect(store.getText()).toBe('- item');
    api.dispose();
    container.remove();
  });

  it('leaves the formatting shortcuts unbound on a read-only mount', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore('word');
    const api = initialize(container, store, 'light', true);
    const content = container.querySelector('.cm-content') as HTMLElement;
    pressKey(content, 'b');
    pressKey(content, '1', { alt: true });
    expect(store.getText()).toBe('word');
    api.dispose();
    container.remove();
  });

  // Ctrl-B / Ctrl-I are vim's own keys off the Mac, so vim mode binds the
  // formatting shortcuts under `mac` only.
  it('keeps Ctrl formatting keys for vim off the Mac', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore('word');
    const api = initialize(container, store, 'light');
    api.setKeymap('vim');
    const content = container.querySelector('.cm-content') as HTMLElement;
    pressKey(content, '2', { alt: true });
    expect(store.getText()).toBe('word');
    api.dispose();
    container.remove();
  });

  it('shows a placeholder in an empty writable note only', () => {
    const writable = document.createElement('div');
    document.body.appendChild(writable);
    const api = initialize(writable, new MemNoteStore(''), 'light');
    expect(writable.querySelector('.cm-placeholder')?.textContent).toContain(
      'Start writing',
    );
    api.dispose();
    writable.remove();

    const viewer = document.createElement('div');
    document.body.appendChild(viewer);
    const ro = initialize(viewer, new MemNoteStore(''), 'light', true);
    expect(viewer.querySelector('.cm-placeholder')).toBeNull();
    ro.dispose();
    viewer.remove();
  });

  it('turns the preview into a reading column only when it is alone', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const api = initialize(container, new MemNoteStore('# Hi'), 'light');
    const preview = container.querySelector<HTMLElement>(
      '[data-role="note-preview"]',
    )!;
    expect(preview.classList.contains('note-preview-reading')).toBe(false);
    api.setViewMode('view');
    // The centring padding is a `max()` jsdom does not parse; the browser
    // check covers it.
    expect(preview.classList.contains('note-preview-reading')).toBe(true);
    api.setViewMode('both');
    expect(preview.classList.contains('note-preview-reading')).toBe(false);
    expect(preview.style.paddingInline).toBe('20px');
    api.dispose();
    container.remove();
  });

  // A theme switch has to repaint the preview: mermaid bakes its palette into
  // the SVG it emits, so diagrams would otherwise keep the old colours.
  it('repaints the preview on a theme switch while it is visible', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const api = initialize(container, new MemNoteStore('# Hi'), 'light');
    const previewEl = container.querySelector<HTMLElement>(
      '[data-role="note-preview"]',
    )!;

    // A marker only survives if render() did not replace the preview's markup.
    const marker = document.createElement('span');
    marker.dataset.role = 'repaint-marker';
    previewEl.appendChild(marker);

    api.setTheme('dark');
    expect(previewEl.querySelector('[data-role="repaint-marker"]')).toBeNull();
    expect(previewEl.querySelector('h1')).toBeTruthy();

    // Same theme again: no-op, so no repaint.
    previewEl.appendChild(marker);
    api.setTheme('dark');
    expect(previewEl.querySelector('[data-role="repaint-marker"]')).toBeTruthy();

    api.dispose();
    container.remove();
  });

  // The repaint alone is not enough: the preview owns the mermaid palette, and
  // re-rendering without pushing the new one just repaints the old colours.
  it('pushes the new palette into the preview on a theme switch', () => {
    const setTheme = vi.spyOn(NotePreview.prototype, 'setTheme');
    try {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const api = initialize(container, new MemNoteStore('# Hi'), 'light');

      api.setTheme('dark');
      expect(setTheme).toHaveBeenCalledWith('dark');

      // The palette follows the editor back, and an unchanged theme is a no-op.
      api.setTheme('light');
      expect(setTheme).toHaveBeenLastCalledWith('light');
      api.setTheme('light');
      expect(setTheme).toHaveBeenCalledTimes(2);

      api.dispose();
      container.remove();
    } finally {
      setTheme.mockRestore();
    }
  });

  it('skips the theme repaint while the preview is hidden', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    // 'edit' hides the preview; repainting it there is wasted work (and would
    // download the mermaid engine for a pane nobody is looking at).
    const api = initialize(
      container,
      new MemNoteStore('# Hi'),
      'light',
      false,
      'edit',
    );
    const previewEl = container.querySelector<HTMLElement>(
      '[data-role="note-preview"]',
    )!;
    const marker = document.createElement('span');
    marker.dataset.role = 'repaint-marker';
    previewEl.appendChild(marker);

    api.setTheme('dark');
    expect(previewEl.querySelector('[data-role="repaint-marker"]')).toBeTruthy();

    // Switching back into a preview-visible mode repaints it.
    api.setViewMode('both');
    expect(previewEl.querySelector('[data-role="repaint-marker"]')).toBeNull();

    api.dispose();
    container.remove();
  });

  it('ticks a task from the preview and leaves a read-only one alone', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore('# Todo\n\n- [ ] milk\n- [ ] bread');
    const api = initialize(container, store, 'light');

    // Click the text of the second task — the source line it maps to is the
    // one the preview tagged, not the item's position among the checkboxes.
    const items = container.querySelectorAll('li.task-list-item');
    items[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(api.getText()).toBe('# Todo\n\n- [ ] milk\n- [x] bread');
    // The preview re-rendered from the change, so the box now shows ticked.
    expect(
      container.querySelectorAll('input.task-list-item-checkbox')[1],
    ).toHaveProperty('checked', true);

    api.dispose();
    container.remove();

    const roContainer = document.createElement('div');
    document.body.appendChild(roContainer);
    const roStore = new MemNoteStore('- [ ] milk');
    const roApi = initialize(roContainer, roStore, 'light', true);
    roContainer
      .querySelector('li.task-list-item')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(roApi.getText()).toBe('- [ ] milk');

    roApi.dispose();
    roContainer.remove();
  });

  it('switches the keybinding mode (default <-> vim)', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const api = initialize(container, new MemNoteStore('hi'), 'light');

    expect(api.getKeymap()).toBe('default');
    // Switching to vim rebuilds the editor state with the vim() extension
    // (throws here if the extension fails to load) and preserves content.
    api.setKeymap('vim');
    expect(api.getKeymap()).toBe('vim');
    expect(api.getText()).toBe('hi');
    api.setKeymap('default');
    expect(api.getKeymap()).toBe('default');

    api.dispose();
    container.remove();
  });

  it('drags the split divider from where it was grabbed', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    // jsdom lays nothing out, so the two measurements the drag handler takes
    // have to be supplied: the container's box and the divider's own width.
    container.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 1000, height: 600 }) as DOMRect;
    const api = initialize(container, new MemNoteStore('hi'), 'light', false, 'both');
    const editorEl = container.querySelector<HTMLElement>('[data-role="note-editor"]')!;
    const divider = container.querySelector<HTMLElement>('[data-role="note-divider"]')!;
    Object.defineProperty(divider, 'offsetWidth', { value: 25, configurable: true });

    // The panes share the container minus the divider, so the track is 975 and
    // the divider's leading edge starts at 0.5 * 975 = 487.5.
    expect(editorEl.style.flex).toBe('1 1 50.000%');

    // Grab 20px into the 25px divider and do not move: the split must not
    // shift. Before the grab offset was recorded, the first pointermove
    // re-centred the divider on the pointer, jumping the split by up to the
    // divider's own width.
    divider.dispatchEvent(
      new MouseEvent('pointerdown', { clientX: 507.5, bubbles: true }),
    );
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 507.5 }));
    expect(editorEl.style.flex).toBe('1 1 50.000%');

    // Now a real 97.5px drag is exactly one tenth of the track.
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 605 }));
    expect(editorEl.style.flex).toBe('1 1 60.000%');
    window.dispatchEvent(new MouseEvent('pointerup', {}));

    api.dispose();
    container.remove();
  });

  it('ends the divider drag when the pointer is cancelled', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    container.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 1000, height: 600 }) as DOMRect;
    const api = initialize(container, new MemNoteStore('hi'), 'light', false, 'both');
    const editorEl = container.querySelector<HTMLElement>('[data-role="note-editor"]')!;
    const divider = container.querySelector<HTMLElement>('[data-role="note-divider"]')!;
    Object.defineProperty(divider, 'offsetWidth', { value: 25, configurable: true });

    divider.dispatchEvent(
      new MouseEvent('pointerdown', { clientX: 507.5, bubbles: true }),
    );
    expect(document.body.style.cursor).toBe('col-resize');

    // A touch drag — which `touch-action: none` on the divider enables — is
    // cancelled by the browser rather than ended, so no `pointerup` ever
    // arrives. Without handling it the grab cursor and the `user-select` lock
    // stay applied to the whole page and the move listener stays attached.
    window.dispatchEvent(new Event('pointercancel'));
    expect(document.body.style.cursor).toBe('');
    expect(document.body.style.userSelect).toBe('');

    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 605 }));
    expect(editorEl.style.flex).toBe('1 1 50.000%');

    api.dispose();
    container.remove();
  });
});

/**
 * The editor's half of the preview's participant cursors: turning a store's
 * peer selections (character offsets) into the overlay's source lines, the
 * presence subscription that repositions markers without re-rendering the
 * markdown, the view-menu toggle, and the "follow the presenter" gate that
 * `UserPresence`'s clickable avatar depends on.
 */
describe('preview participant cursors', () => {
  // Lines 0..4; "First para." starts at offset 9, "Second para." at 22.
  const DOC = '# Title\n\nFirst para.\n\nSecond para.';

  function mount(
    peers: NotePeerSelection[],
    viewMode: NoteViewMode = 'both',
    options: NoteEditorOptions = {},
  ) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = new MemNoteStore(DOC);
    // `MemNoteStore` has no peers of its own — it is the single-client store —
    // so the collaborative store's two presence methods are stood in for here.
    let current = peers;
    let emit: (() => void) | null = null;
    vi.spyOn(store, 'getPeerSelections').mockImplementation(() => current);
    vi.spyOn(store, 'subscribePresence').mockImplementation((listener) => {
      emit = listener;
      return () => {
        emit = null;
      };
    });
    const api = initialize(container, store, 'light', false, viewMode, options);
    const preview = container.querySelector<HTMLElement>(
      '[data-role="note-preview"]',
    )!;
    return {
      api,
      container,
      preview,
      overlay: () =>
        preview.querySelector('[data-role="note-preview-cursors"]'),
      bars: () =>
        Array.from(
          preview.querySelectorAll<HTMLElement>('.note-preview-cursor-bar'),
        ),
      /** A peer moved: the store republishes and notifies, as Yorkie does. */
      setPeers: (next: NotePeerSelection[]) => {
        current = next;
        emit?.();
      },
      isSubscribed: () => emit !== null,
    };
  }

  function peer(over: Partial<NotePeerSelection> = {}): NotePeerSelection {
    return {
      clientID: 'c1',
      name: 'Alice',
      color: '#3c8cdd',
      from: 0,
      to: 0,
      ...over,
    };
  }

  it("maps a peer's character offsets to the block their caret is in", () => {
    const m = mount([peer({ from: 25, to: 25 })]);
    // Offset 25 is inside "Second para." — source line 4.
    expect(m.bars().map((b) => b.dataset.cursorLine)).toEqual(['4']);
    m.api.dispose();
    m.container.remove();
  });

  it('clamps a peer whose recorded offsets are past the document end', () => {
    // A real race: the peer recorded a selection, then text was deleted here.
    // An unclamped `lineAt` would throw and take the whole overlay with it.
    const m = mount([peer({ from: 9_999, to: 10_002 })]);
    expect(m.bars().map((b) => b.dataset.cursorLine)).toEqual(['4']);
    m.api.dispose();
    m.container.remove();
  });

  it('puts the marker at the head of a backwards selection', () => {
    // Anchored in "Second para.", dragged back into "First para.": the caret
    // is the moving end, at the *lower* offset, so the marker belongs on the
    // first paragraph even though the selection starts below it.
    const m = mount([peer({ from: 25, to: 10 })]);
    expect(m.bars().map((b) => b.dataset.cursorLine)).toEqual(['2']);
    // And the tint covers every block the selection spans.
    expect(
      m.overlay()?.querySelectorAll('.note-preview-cursor-tint'),
    ).toHaveLength(2);
    m.api.dispose();
    m.container.remove();
  });

  it('repositions markers on presence without re-rendering the markdown', () => {
    const m = mount([peer({ from: 10, to: 10 })]);
    expect(m.bars().map((b) => b.dataset.cursorLine)).toEqual(['2']);
    const heading = m.preview.querySelector('h1');

    m.setPeers([peer({ from: 25, to: 25 })]);
    expect(m.bars().map((b) => b.dataset.cursorLine)).toEqual(['4']);
    // The same element instance: a peer moving their caret must not rebuild
    // the rendered note on every other viewer's screen.
    expect(m.preview.querySelector('h1')).toBe(heading);

    m.api.dispose();
    m.container.remove();
  });

  it('keeps the markers after an edit re-renders the markdown', () => {
    const m = mount([peer({ from: 25, to: 25 })]);
    const heading = m.preview.querySelector('h1');
    expect(m.bars().map((b) => b.dataset.cursorLine)).toEqual(['4']);

    const view = EditorView.findFromDOM(m.container)!;
    view.dispatch({ changes: { from: 7, insert: '!' }, userEvent: 'input.type' });
    // The edit took the render path: the markdown was rebuilt, which detaches
    // the overlay with the old children, and the markers came back with it.
    expect(m.preview.querySelector('h1')).not.toBe(heading);
    expect(m.bars().map((b) => b.dataset.cursorLine)).toEqual(['4']);

    m.api.dispose();
    m.container.remove();
  });

  it('drops the presence subscription and the overlay on dispose', () => {
    const m = mount([peer({ from: 10, to: 10 })]);
    expect(m.isSubscribed()).toBe(true);
    m.api.dispose();
    expect(m.isSubscribed()).toBe(false);
    expect(m.overlay()).toBeNull();
    m.container.remove();
  });

  it('hides and restores the markers from the view menu', () => {
    const m = mount([peer({ from: 10, to: 10 })]);
    expect(m.api.getShowCursors()).toBe(true);
    expect(m.bars()).toHaveLength(1);

    m.api.setShowCursors(false);
    expect(m.api.getShowCursors()).toBe(false);
    expect(m.overlay()).toBeNull();

    // Still hidden when a peer moves while the toggle is off.
    m.setPeers([peer({ from: 25, to: 25 })]);
    expect(m.overlay()).toBeNull();

    m.api.setShowCursors(true);
    expect(m.bars().map((b) => b.dataset.cursorLine)).toEqual(['4']);

    m.api.dispose();
    m.container.remove();
  });

  it('starts with the markers off when the host asks for that', () => {
    const m = mount([peer({ from: 10, to: 10 })], 'both', {
      showCursors: false,
    });
    expect(m.api.getShowCursors()).toBe(false);
    expect(m.overlay()).toBeNull();
    m.api.dispose();
    m.container.remove();
  });

  it('follows a peer only while the preview is on screen', () => {
    const m = mount([peer({ from: 25, to: 25 })], 'edit');
    const scrolled: number[] = [];
    m.preview.scrollTo = ((opts: ScrollToOptions) => {
      scrolled.push(opts.top ?? 0);
    }) as typeof m.preview.scrollTo;

    // `edit` hides the preview, so the affordance is withheld rather than
    // scrolling something nobody can see — this is the gate the avatar's
    // clickability is read from.
    expect(m.api.canFollowPeer('c1')).toBe(false);
    expect(m.api.followPeer('c1')).toBe(false);
    expect(scrolled).toHaveLength(0);

    m.api.setViewMode('view');
    expect(m.api.canFollowPeer('c1')).toBe(true);
    expect(m.api.followPeer('c1')).toBe(true);
    expect(scrolled).toHaveLength(1);

    // A peer who is not here at all is never followable.
    expect(m.api.canFollowPeer('nobody')).toBe(false);
    expect(m.api.followPeer('nobody')).toBe(false);
    expect(scrolled).toHaveLength(1);

    m.api.dispose();
    m.container.remove();
  });
});
