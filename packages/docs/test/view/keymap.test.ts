// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { matchDocsKeyCommand } from '../../src/view/keymap';
import { MemDocStore } from '../../src/store/memory.js';
import { initialize, type EditorAPI } from '../../src/view/editor.js';
import { normalizeBlockStyle } from '../../src/model/types.js';
import type { Block } from '../../src/model/types.js';
import { MOD } from './_mod-keys';

/** A keydown as a real browser reports it. */
function ev(init: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: '',
    code: '',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...init,
  } as KeyboardEvent;
}

const cmd = (init: Partial<KeyboardEvent>, mac: boolean) =>
  matchDocsKeyCommand(ev(init), mac)?.command ?? null;

describe('docs keymap', () => {
  it('fires the list chords from the shifted digit a browser reports', () => {
    // Shift+7 is `&`, Shift+8 is `*` — `e.key` alone never matched.
    expect(cmd({ key: '&', code: 'Digit7', ctrlKey: true, shiftKey: true }, false)).toBe('orderedList');
    expect(cmd({ key: '*', code: 'Digit8', metaKey: true, shiftKey: true }, true)).toBe('unorderedList');
  });

  it('fires heading and paste-format chords from Mac Option glyphs', () => {
    expect(cmd({ key: '¡', code: 'Digit1', metaKey: true, altKey: true }, true)).toBe('heading1');
    expect(cmd({ key: 'º', code: 'Digit0', metaKey: true, altKey: true }, true)).toBe('paragraph');
    expect(cmd({ key: '√', code: 'KeyV', metaKey: true, altKey: true }, true)).toBe('pasteFormat');
    expect(cmd({ key: 'ç', code: 'KeyC', metaKey: true, altKey: true }, true)).toBe('copyFormat');
  });

  it('requires the exact modifiers', () => {
    expect(cmd({ key: 'f', code: 'KeyF', ctrlKey: true, shiftKey: true }, false)).toBeNull();
    expect(cmd({ key: 'B', code: 'KeyB', ctrlKey: true, shiftKey: true }, false)).toBeNull();
    // Ctrl is not Mod on a Mac.
    expect(cmd({ key: 'b', code: 'KeyB', ctrlKey: true }, true)).toBeNull();
    expect(cmd({ key: 'b', code: 'KeyB', metaKey: true }, false)).toBeNull();
  });

  it('keeps Mod+Shift+C free (copy formatting is Mod+Alt+C)', () => {
    expect(cmd({ key: 'C', code: 'KeyC', ctrlKey: true, shiftKey: true }, false)).toBeNull();
    expect(cmd({ key: 'c', code: 'KeyC', ctrlKey: true, altKey: true }, false)).toBe('copyFormat');
  });

  it('binds find & replace per platform', () => {
    expect(cmd({ key: 'h', code: 'KeyH', metaKey: true, shiftKey: true }, true)).toBe('findReplace');
    expect(cmd({ key: 'h', code: 'KeyH', metaKey: true }, true)).toBeNull();
    expect(cmd({ key: 'h', code: 'KeyH', ctrlKey: true }, false)).toBe('findReplace');
  });

  it('binds find next / previous to Mod+G / Mod+Shift+G, view-only too', () => {
    expect(cmd({ key: 'g', code: 'KeyG', metaKey: true }, true)).toBe('findNext');
    expect(cmd({ key: 'G', code: 'KeyG', metaKey: true, shiftKey: true }, true)).toBe('findPrevious');
    expect(cmd({ key: 'g', code: 'KeyG', ctrlKey: true }, false)).toBe('findNext');
    expect(cmd({ key: 'G', code: 'KeyG', ctrlKey: true, shiftKey: true }, false)).toBe('findPrevious');
    expect(matchDocsKeyCommand(ev({ key: 'g', code: 'KeyG', ctrlKey: true }), false)?.readOnly).toBe(true);
  });

  it('allows the find & replace chord in view-only (it opens find there)', () => {
    expect(matchDocsKeyCommand(ev({ key: 'h', code: 'KeyH', ctrlKey: true }), false)?.readOnly).toBe(true);
  });

  it('adds Alt+Shift+5 strikethrough off the Mac only', () => {
    expect(cmd({ key: '%', code: 'Digit5', altKey: true, shiftKey: true }, false)).toBe('strikethrough');
    expect(cmd({ key: '∞', code: 'Digit5', altKey: true, shiftKey: true }, true)).toBeNull();
  });

  it('tells superscript from font size up', () => {
    expect(cmd({ key: '.', code: 'Period', ctrlKey: true }, false)).toBe('superscript');
    expect(cmd({ key: '>', code: 'Period', ctrlKey: true, shiftKey: true }, false)).toBe('fontSizeUp');
    expect(cmd({ key: '<', code: 'Comma', metaKey: true, shiftKey: true }, true)).toBe('fontSizeDown');
  });

  it('adds Pages\' ⌃⌘- subscript on a Mac, where the desktop app claims ⌘,', () => {
    expect(cmd({ key: ',', code: 'Comma', metaKey: true }, true)).toBe('subscript');
    expect(cmd({ key: '-', code: 'Minus', metaKey: true, ctrlKey: true }, true)).toBe('subscript');
    // ⌘- alone is still zoom out (the frontend zoom kit), not subscript.
    expect(cmd({ key: '-', code: 'Minus', metaKey: true }, true)).toBeNull();
    expect(cmd({ key: ',', code: 'Comma', ctrlKey: true }, false)).toBe('subscript');
    expect(cmd({ key: '-', code: 'Minus', ctrlKey: true, metaKey: true }, false)).toBeNull();
  });

  it('splits Enter into page break and soft break', () => {
    expect(cmd({ key: 'Enter', code: 'Enter', ctrlKey: true }, false)).toBe('pageBreak');
    expect(cmd({ key: 'Enter', code: 'Enter', shiftKey: true }, false)).toBe('softBreak');
    expect(cmd({ key: 'Enter', code: 'Enter' }, false)).toBeNull();
  });
});

describe('TextEditor chords', () => {
  let originalGetContext: typeof HTMLCanvasElement.prototype.getContext;
  let originalResizeObserver: unknown;
  const editors: EditorAPI[] = [];

  beforeEach(() => {
    originalGetContext = HTMLCanvasElement.prototype.getContext;
    originalResizeObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    const fakeCtx = new Proxy({}, {
      get(_t, prop) {
        if (prop === 'measureText') {
          return (text: string) => ({
            width: text.length * 6,
            actualBoundingBoxAscent: 8,
            actualBoundingBoxDescent: 2,
          });
        }
        if (prop === 'canvas') return null;
        if (prop === 'font') return '12px sans-serif';
        return () => {};
      },
      set: () => true,
    });
    (HTMLCanvasElement.prototype as unknown as { getContext: (k: string) => unknown })
      .getContext = (k: string) => (k === '2d' ? fakeCtx : null);
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
  });

  afterEach(() => {
    for (const editor of editors.splice(0)) editor.dispose();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = originalResizeObserver;
    document.body.innerHTML = '';
  });

  function setup() {
    const store = new MemDocStore();
    store.setDocument({
      blocks: [{
        id: 'b1', type: 'paragraph', inlines: [{ text: 'hello', style: {} }],
        style: normalizeBlockStyle({}),
      }] as Block[],
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const editor = initialize(container, store);
    editors.push(editor);
    editor._setSelectionForTest({
      anchor: { blockId: 'b1', offset: 5 },
      focus: { blockId: 'b1', offset: 5 },
    });
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    const press = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      textarea.dispatchEvent(event);
      return event;
    };
    return { editor, store, press };
  }

  it('adds a footnote, and does not open Find, on Mod+Alt+F', () => {
    const { editor, press } = setup();
    const onFind = vi.fn();
    editor.onFindRequest(onFind);
    press({ key: 'f', code: 'KeyF', ...MOD, altKey: true });
    expect(onFind).not.toHaveBeenCalled();
    expect(editor.getEditContext()).toBe('footnote');
    press({ key: 'f', code: 'KeyF', ...MOD });
    expect(onFind).toHaveBeenCalledTimes(1);
  });

  it('asks the host to step find matches on Mod+G / Mod+Shift+G', () => {
    const { editor, press } = setup();
    const onStep = vi.fn();
    editor.onFindStepRequest(onStep);
    expect(press({ key: 'g', code: 'KeyG', ...MOD }).defaultPrevented).toBe(true);
    expect(press({ key: 'G', code: 'KeyG', ...MOD, shiftKey: true }).defaultPrevented).toBe(true);
    expect(onStep.mock.calls).toEqual([[1], [-1]]);
  });

  it('opens find, not browser history, on Mod+H in view-only', () => {
    const store = new MemDocStore();
    store.setDocument({
      blocks: [{
        id: 'b1', type: 'paragraph', inlines: [{ text: 'hello', style: {} }],
        style: normalizeBlockStyle({}),
      }] as Block[],
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const editor = initialize(container, store, undefined, true);
    editors.push(editor);
    const onFind = vi.fn();
    const onReplace = vi.fn();
    editor.onFindRequest(onFind);
    editor.onFindReplaceRequest(onReplace);
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    const event = new KeyboardEvent('keydown', {
      key: 'h', code: 'KeyH', ...MOD, ...(MOD.metaKey ? { shiftKey: true } : {}),
      bubbles: true, cancelable: true,
    });
    textarea.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(onFind).toHaveBeenCalledTimes(1);
    expect(onReplace).not.toHaveBeenCalled();
  });

  it('does not bold on Mod+Shift+B', () => {
    const { store, press } = setup();
    press({ key: 'a', code: 'KeyA', ...MOD });
    press({ key: 'B', code: 'KeyB', ...MOD, shiftKey: true });
    expect(store.getDocument().blocks[0].inlines[0].style.bold).toBeFalsy();
    press({ key: 'b', code: 'KeyB', ...MOD });
    expect(store.getDocument().blocks[0].inlines[0].style.bold).toBe(true);
  });

  it('inserts a soft line break on Shift+Enter, without splitting the block', () => {
    const { store, press } = setup();
    press({ key: 'Enter', code: 'Enter', shiftKey: true });
    const blocks = store.getDocument().blocks;
    expect(blocks).toHaveLength(1);
    expect(blocks[0].inlines.map((i) => i.text).join('')).toBe('hello\n');
  });

  it('asks the host to step the font size on Mod+Shift+. / Mod+Shift+,', () => {
    const { editor, press } = setup();
    // Unwired, the chord is left alone.
    expect(press({ key: '>', code: 'Period', ...MOD, shiftKey: true }).defaultPrevented).toBe(false);
    const step = vi.fn();
    editor.onFontSizeStepRequest(step);
    press({ key: '>', code: 'Period', ...MOD, shiftKey: true });
    press({ key: '<', code: 'Comma', ...MOD, shiftKey: true });
    expect(step.mock.calls).toEqual([[1], [-1]]);
  });

  it('leaves the keydown that starts an IME composition alone', () => {
    const { editor, press } = setup();
    const onFind = vi.fn();
    editor.onFindRequest(onFind);
    press({ key: 'f', code: 'KeyF', ...MOD, keyCode: 229 } as KeyboardEventInit);
    expect(onFind).not.toHaveBeenCalled();
  });
});
