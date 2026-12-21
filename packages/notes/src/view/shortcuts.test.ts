import { EditorState } from '@codemirror/state';
import { EditorView, keymap as keymapFacet } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { MemNoteStore } from '../store/memory.js';
import { initialize } from './editor.js';
import { indentList, outdentList } from './list-commands.js';
import {
  NOTE_FORMAT_SHORTCUTS,
  codeMirrorKey,
  noteBuiltinShortcutKeys,
  noteShortcuts,
  tabFocusCombo,
} from './shortcuts.js';

/** A CodeMirror key with its modifiers sorted, so `Shift-Alt-m` = `Alt-Shift-m`. */
const canonical = (key: string) => {
  const parts = key.split('-');
  const last = parts.pop()!;
  return [...parts.sort(), last].join('-');
};

function mount(keymap: 'default' | 'vim' = 'default', text = 'hello') {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const store = new MemNoteStore(text);
  const api = initialize(container, store, 'light');
  if (keymap === 'vim') api.setKeymap('vim');
  const content = () => container.querySelector('.cm-content') as HTMLElement;
  const press = (init: KeyboardEventInit & { keyCode?: number }) => {
    const e = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    if (init.keyCode !== undefined) {
      Object.defineProperty(e, 'keyCode', { value: init.keyCode });
    }
    content().dispatchEvent(e);
    return e;
  };
  return {
    store,
    press,
    view: () => EditorView.findFromDOM(container)!,
    dispose: () => {
      api.dispose();
      container.remove();
    },
  };
}

describe('note shortcut catalog', () => {
  // Read from the mounted editor's own keymap facet, so this covers every
  // keymap it really binds: `defaultKeymap` (minus Mod-/) and `basicSetup`'s
  // `searchKeymap` (Mod-D, Mod-F, Mod-G, Mod-Alt-G).
  it('lists every CodeMirror built-in it advertises as still bound', () => {
    const { view, dispose } = mount();
    const bindings = view().state.facet(keymapFacet).flat();
    dispose();
    for (const mac of [true, false]) {
      const bound = new Set(
        bindings.flatMap((b) =>
          [mac ? (b.mac ?? b.key) : b.key]
            .filter(Boolean)
            .flatMap((k) => (b.shift ? [k!, `Shift-${k}`] : [k!]))
            .map(canonical),
        ),
      );
      for (const combo of noteBuiltinShortcutKeys(mac)) {
        expect(bound, `${combo} (mac=${mac})`).toContain(
          canonical(codeMirrorKey(combo)),
        );
      }
    }
  });

  it('verifies the find rows against the search keymap', () => {
    const builtins = noteBuiltinShortcutKeys(false);
    for (const combo of ['Mod+D', 'Mod+F', 'Mod+G', 'Shift+Mod+G', 'Mod+Alt+G']) {
      expect(builtins).toContain(combo);
    }
  });

  it('lists only what a read-only mount binds', () => {
    const sheet = noteShortcuts('default', false, true);
    const categories = new Set(sheet.map((e) => e.category));
    expect([...categories].sort()).toEqual(['Find', 'Focus', 'Help', 'View']);
    const keys = sheet.flatMap((e) => e.keys);
    expect(keys).not.toContain('Mod+B');
    expect(keys).not.toContain('Mod+Z');
    expect(keys).toContain('Mod+/');
  });

  it('lists the zoom keys under View', () => {
    const view = noteShortcuts('default', false).filter((e) => e.category === 'View');
    expect(view.flatMap((e) => e.keys)).toEqual(['Mod+=', 'Mod+-', 'Mod+0']);
    expect(view.map((e) => e.description)).toEqual(['Zoom in', 'Zoom out', 'Reset zoom']);
  });

  it('lists the task toggle and the list indent keys', () => {
    const keys = noteShortcuts('default', false).flatMap((e) => e.keys);
    expect(keys).toContain('Mod+Enter');
    expect(keys).toContain('Mod+]');
    expect(keys).toContain('Mod+[');
    // Vim takes Ctrl-[ as Escape off the Mac.
    const vimKeys = noteShortcuts('vim', false).flatMap((e) => e.keys);
    expect(vimKeys).toContain('Tab');
    expect(vimKeys).not.toContain('Mod+[');
  });

  it('shows every formatting key the editor binds', () => {
    const keys = noteShortcuts('default', false).flatMap((e) => e.keys);
    for (const { combo, id } of NOTE_FORMAT_SHORTCUTS) {
      if (/^heading[1-6]$/.test(id)) continue;
      expect(keys).toContain(combo);
    }
    expect(keys).toContain('Mod+Alt+1–6');
    expect(keys).toContain('Mod+/');
  });

  it("drops vim's keys from a vim sheet off the Mac", () => {
    const keys = noteShortcuts('vim', false).flatMap((e) => e.keys);
    expect(keys).not.toContain('Mod+B');
    expect(keys).not.toContain('Mod+F');
    expect(keys).not.toContain('Esc');
    expect(keys).toContain(tabFocusCombo(false));
    expect(keys).toContain('Mod+/');
    // On a Mac Mod is Cmd, which vim never uses.
    expect(noteShortcuts('vim', true).flatMap((e) => e.keys)).toContain('Mod+B');
  });
});

describe('note editor keys', () => {
  // Mod+/ is the shortcut sheet (Google parity), so the editor must not
  // consume it as CodeMirror's toggle-comment.
  it('leaves Mod+/ to the host', () => {
    const { store, press, dispose } = mount();
    const e = press({ key: '/', code: 'Slash', keyCode: 191, ctrlKey: true });
    expect(e.defaultPrevented).toBe(false);
    expect(store.getText()).toBe('hello');
    dispose();
  });

  // WCAG 2.1.2: Tab indents, and vim owns Escape, so vim mode needs another
  // way out. CodeMirror's tab-focus toggle is not a vim key.
  it('lets Tab leave the editor in vim mode after the tab-focus toggle', () => {
    const { store, press, dispose } = mount('vim');
    press({ key: 'Tab', keyCode: 9 });
    const indented = store.getText();
    expect(indented).not.toBe('hello');

    press({ key: 'm', keyCode: 77, ctrlKey: true });
    const e = press({ key: 'Tab', keyCode: 9 });
    expect(e.defaultPrevented).toBe(false);
    expect(store.getText()).toBe(indented);
    dispose();
  });

  it('keeps the format keymap bound from the catalog', () => {
    const { store, press, view, dispose } = mount('default', 'word');
    view().dispatch({ selection: { anchor: 0, head: 4 } });
    press({ key: 'b', keyCode: 66, ctrlKey: true });
    expect(store.getText()).toBe('**word**');
    dispose();
  });
});

describe('note editor keys beyond the catalog basics', () => {
  /** The text `command` leaves `doc` with, the caret at `pos`. */
  const after = (
    doc: string,
    pos: number,
    command: (view: EditorView) => void,
  ) => {
    const view = new EditorView({
      state: EditorState.create({ doc, selection: { anchor: pos } }),
    });
    command(view);
    const text = view.state.doc.toString();
    view.destroy();
    return text;
  };

  it('italicizes bold text on Mod+I', () => {
    const { store, press, view, dispose } = mount('default', '**word**');
    view().dispatch({ selection: { anchor: 2, head: 6 } });
    press({ key: 'i', keyCode: 73, ctrlKey: true });
    expect(store.getText()).toBe('***word***');
    dispose();
  });

  it('toggles inline code on Mod+E', () => {
    const { store, press, view, dispose } = mount('default', 'word');
    view().dispatch({ selection: { anchor: 0, head: 4 } });
    press({ key: 'e', keyCode: 69, ctrlKey: true });
    expect(store.getText()).toBe('`word`');
    dispose();
  });

  it('toggles a blockquote on Mod+Shift+.', () => {
    const { store, press, dispose } = mount('default', 'word');
    press({ key: '>', code: 'Period', keyCode: 190, ctrlKey: true, shiftKey: true });
    expect(store.getText()).toBe('> word');
    dispose();
  });

  it('inserts a code block on Mod+Alt+C', () => {
    const { store, press, view, dispose } = mount('default', 'word');
    view().dispatch({ selection: { anchor: 0, head: 4 } });
    press({ key: 'c', code: 'KeyC', keyCode: 67, ctrlKey: true, altKey: true });
    expect(store.getText()).toBe('```\nword\n```\n');
    dispose();
  });

  it('nests a numbered list item on Tab and lifts it on Shift+Tab', () => {
    const doc = '1. one\n2. two';
    const nested = after(doc, doc.length, indentList);
    expect(nested).not.toBe(doc);
    const { store, press, view, dispose } = mount('default', doc);
    view().dispatch({ selection: { anchor: doc.length } });
    press({ key: 'Tab', keyCode: 9 });
    expect(store.getText()).toBe(nested);
    press({ key: 'Tab', keyCode: 9, shiftKey: true });
    expect(store.getText()).toBe(after(nested, nested.length, outdentList));
    expect(store.getText()).toBe(doc);
    dispose();
  });

  it('nests a list item on Mod+] and lifts it on Mod+[', () => {
    const doc = '- one\n- two';
    const { store, press, view, dispose } = mount('default', doc);
    view().dispatch({ selection: { anchor: doc.length } });
    press({ key: ']', code: 'BracketRight', keyCode: 221, ctrlKey: true });
    expect(store.getText()).toBe(after(doc, doc.length, indentList));
    press({ key: '[', code: 'BracketLeft', keyCode: 219, ctrlKey: true });
    expect(store.getText()).toBe(doc);
    dispose();
  });

  it('still indents a plain line on Tab', () => {
    const { store, press, dispose } = mount('default', 'hello');
    press({ key: 'Tab', keyCode: 9 });
    expect(store.getText()).not.toBe('hello');
    expect(store.getText().trim()).toBe('hello');
    dispose();
  });

  it('checks and unchecks a task on Mod+Enter', () => {
    const { store, press, view, dispose } = mount('default', '- [ ] task');
    view().dispatch({ selection: { anchor: 8 } });
    press({ key: 'Enter', keyCode: 13, ctrlKey: true });
    expect(store.getText()).toBe('- [x] task');
    press({ key: 'Enter', keyCode: 13, ctrlKey: true });
    expect(store.getText()).toBe('- [ ] task');
    dispose();
  });

  it('keeps Mod+Enter as insert blank line off a task line', () => {
    const { store, press, view, dispose } = mount('default', 'plain');
    view().dispatch({ selection: { anchor: 2 } });
    press({ key: 'Enter', keyCode: 13, ctrlKey: true });
    expect(store.getText()).toBe('plain\n');
    dispose();
  });
});
