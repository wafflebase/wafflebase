import { defaultKeymap } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { MemNoteStore } from '../store/memory.js';
import { initialize } from './editor.js';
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
  it('lists every CodeMirror built-in it advertises as still bound', () => {
    for (const mac of [true, false]) {
      const bound = new Set(
        defaultKeymap.flatMap((b) =>
          [mac ? (b.mac ?? b.key) : b.key].filter(Boolean).map((k) => canonical(k!)),
        ),
      );
      for (const combo of noteBuiltinShortcutKeys(mac)) {
        expect(bound, `${combo} (mac=${mac})`).toContain(
          canonical(codeMirrorKey(combo)),
        );
      }
    }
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
