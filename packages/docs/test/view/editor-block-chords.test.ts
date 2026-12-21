// @vitest-environment jsdom
import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import { MemDocStore } from '../../src/store/memory.js';
import { initialize, type EditorAPI } from '../../src/view/editor.js';
import { normalizeBlockStyle } from '../../src/model/types.js';
import type { Block, HeadingLevel } from '../../src/model/types.js';
import { MOD } from './_mod-keys';

/**
 * The align, list and heading chords act on every block in the selection,
 * as the toolbar controls do, and cost one undo unit. They used to write
 * only the caret block, so Mod+Shift+E over three paragraphs centered one.
 */

function installCanvasShim(): void {
  const ctxHandler: ProxyHandler<object> = {
    get(_t, prop) {
      if (prop === 'measureText') {
        return (text: string) => ({
          width: typeof text === 'string' ? text.length * 6 : 0,
          actualBoundingBoxAscent: 8,
          actualBoundingBoxDescent: 2,
        });
      }
      if (prop === 'getImageData') {
        return (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(Math.max(0, w) * Math.max(0, h) * 4),
          width: w,
          height: h,
        });
      }
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient' ||
          prop === 'createPattern') {
        return () => ({ addColorStop: () => {} });
      }
      if (prop === 'canvas') return null;
      if (prop === 'font') return '12px sans-serif';
      return () => {};
    },
    set() {
      return true;
    },
  };
  const fakeCtx = new Proxy({}, ctxHandler) as unknown as CanvasRenderingContext2D;
  (HTMLCanvasElement.prototype as unknown as {
    getContext: (kind: string) => unknown;
  }).getContext = (kind: string) => (kind === '2d' ? fakeCtx : null);
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
}

/** Reports the batch depth of every block-level write. */
class TracingStore extends MemDocStore {
  depth = 0;
  writeDepths: Array<number> = [];

  batch(fn: () => void): void {
    this.depth++;
    try {
      super.batch(fn);
    } finally {
      this.depth--;
    }
  }

  setBlockType(
    blockId: string,
    type: Parameters<MemDocStore['setBlockType']>[1],
    opts?: Parameters<MemDocStore['setBlockType']>[2],
  ): void {
    this.writeDepths.push(this.depth);
    super.setBlockType(blockId, type, opts);
  }

  applyBlockStyle(
    blockId: string,
    style: Parameters<MemDocStore['applyBlockStyle']>[1],
  ): void {
    this.writeDepths.push(this.depth);
    super.applyBlockStyle(blockId, style);
  }
}

function paragraph(id: string, text: string): Block {
  return {
    id,
    type: 'paragraph',
    inlines: [{ text, style: {} }],
    style: normalizeBlockStyle({}),
  };
}

function heading(id: string, text: string, headingLevel: HeadingLevel): Block {
  return { ...paragraph(id, text), type: 'heading', headingLevel };
}

function setup(blocks: Block[]): {
  editor: EditorAPI;
  container: HTMLElement;
  store: TracingStore;
} {
  const store = new TracingStore();
  store.setDocument({ blocks });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const editor = initialize(container, store);
  const last = blocks[blocks.length - 1];
  editor._setSelectionForTest({
    anchor: { blockId: blocks[0].id, offset: 0 },
    focus: { blockId: last.id, offset: 1 },
  });
  store.writeDepths.length = 0;
  return { editor, container, store };
}

function press(
  container: HTMLElement,
  init: KeyboardEventInit,
): void {
  const textarea = container.querySelector('textarea');
  if (!textarea) throw new Error('textarea not mounted');
  textarea.dispatchEvent(
    new KeyboardEvent('keydown', { ...MOD, bubbles: true, cancelable: true, ...init }),
  );
}

const types = (store: TracingStore) =>
  store.getDocument().blocks.map((b) =>
    b.type === 'heading' ? `h${b.headingLevel}` : b.type === 'list-item' ? `${b.listKind}` : b.type,
  );

describe('block chords act on the whole selection', () => {
  beforeEach(() => {
    installCanvasShim();
    document.body.innerHTML = '';
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('Mod+Shift+E centers every selected block in one undo unit', () => {
    const { editor, container, store } = setup([
      paragraph('a', 'one'),
      paragraph('b', 'two'),
      paragraph('c', 'three'),
    ]);
    press(container, { key: 'E', code: 'KeyE', shiftKey: true });
    expect(store.getDocument().blocks.map((b) => b.style.alignment)).toEqual([
      'center',
      'center',
      'center',
    ]);
    expect(store.writeDepths.length).toBe(3);
    expect(store.writeDepths.every((d) => d > 0)).toBe(true);

    editor.undo();
    expect(store.getDocument().blocks.map((b) => b.style.alignment)).toEqual([
      'left',
      'left',
      'left',
    ]);
    expect(store.canUndo()).toBe(false);
    editor.dispose();
  });

  test('Mod+Shift+8 bullets every selected block', () => {
    const { editor, container, store } = setup([paragraph('a', 'one'), paragraph('b', 'two')]);
    press(container, { key: '*', code: 'Digit8', shiftKey: true });
    expect(types(store)).toEqual(['unordered', 'unordered']);
    expect(store.writeDepths.every((d) => d > 0)).toBe(true);
    editor.undo();
    expect(types(store)).toEqual(['paragraph', 'paragraph']);
    editor.dispose();
  });

  test('Mod+Alt+2 makes every selected block a Heading 2', () => {
    const { editor, container, store } = setup([paragraph('a', 'one'), heading('b', 'two', 1)]);
    press(container, { key: '2', code: 'Digit2', altKey: true });
    expect(types(store)).toEqual(['h2', 'h2']);
    expect(store.writeDepths.every((d) => d > 0)).toBe(true);
    editor.undo();
    expect(types(store)).toEqual(['paragraph', 'h1']);
    expect(store.canUndo()).toBe(false);
    editor.dispose();
  });

  test('Mod+Alt+2 toggles off only when every selected block is a Heading 2', () => {
    const mixed = setup([heading('a', 'one', 2), paragraph('b', 'two')]);
    press(mixed.container, { key: '2', code: 'Digit2', altKey: true });
    expect(types(mixed.store)).toEqual(['h2', 'h2']);
    mixed.editor.dispose();

    const all = setup([heading('a', 'one', 2), heading('b', 'two', 2)]);
    press(all.container, { key: '2', code: 'Digit2', altKey: true });
    expect(types(all.store)).toEqual(['paragraph', 'paragraph']);
    all.editor.dispose();
  });

  test('Mod+Alt+0 makes every selected block a paragraph', () => {
    const { editor, container, store } = setup([heading('a', 'one', 1), heading('b', 'two', 3)]);
    press(container, { key: '0', code: 'Digit0', altKey: true });
    expect(types(store)).toEqual(['paragraph', 'paragraph']);
    editor.dispose();
  });

  test('a horizontal rule inside the selection stays a rule', () => {
    const hr: Block = {
      id: 'hr',
      type: 'horizontal-rule',
      inlines: [],
      style: normalizeBlockStyle({}),
    };
    const { editor, container, store } = setup([paragraph('a', 'one'), hr, paragraph('c', 'two')]);
    press(container, { key: '1', code: 'Digit1', altKey: true });
    expect(types(store)).toEqual(['h1', 'horizontal-rule', 'h1']);
    press(container, { key: '*', code: 'Digit8', shiftKey: true });
    expect(types(store)).toEqual(['unordered', 'horizontal-rule', 'unordered']);
    editor.dispose();
  });

  test('toolbar setBlockType applies to every selected block in one undo unit', () => {
    const { editor, store } = setup([paragraph('a', 'one'), paragraph('b', 'two')]);
    editor.setBlockType('heading', { headingLevel: 3 });
    expect(types(store)).toEqual(['h3', 'h3']);
    expect(store.writeDepths.every((d) => d > 0)).toBe(true);
    editor.undo();
    expect(types(store)).toEqual(['paragraph', 'paragraph']);
    expect(store.canUndo()).toBe(false);
    editor.dispose();
  });
});

describe('superscript and subscript are exclusive', () => {
  beforeEach(() => {
    installCanvasShim();
    document.body.innerHTML = '';
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  const scripted = (id: string, style: { superscript?: boolean; subscript?: boolean }): Block => ({
    id,
    type: 'paragraph',
    inlines: [{ text: 'abc', style }],
    style: normalizeBlockStyle({}),
  });

  const styleOf = (store: TracingStore) => {
    const s = store.getDocument().blocks[0].inlines[0].style;
    return { superscript: !!s.superscript, subscript: !!s.subscript };
  };

  test('Mod+. on subscript text turns subscript off', () => {
    const { editor, container, store } = setup([scripted('a', { subscript: true })]);
    editor._setSelectionForTest({
      anchor: { blockId: 'a', offset: 0 },
      focus: { blockId: 'a', offset: 3 },
    });
    press(container, { key: '.', code: 'Period' });
    expect(styleOf(store)).toEqual({ superscript: true, subscript: false });
    editor.dispose();
  });

  test('Mod+, on superscript text turns superscript off', () => {
    const { editor, container, store } = setup([scripted('a', { superscript: true })]);
    editor._setSelectionForTest({
      anchor: { blockId: 'a', offset: 0 },
      focus: { blockId: 'a', offset: 3 },
    });
    press(container, { key: ',', code: 'Comma' });
    expect(styleOf(store)).toEqual({ superscript: false, subscript: true });
    editor.dispose();
  });

  test('Mod+. at a subscript caret types superscript only', () => {
    const { editor, container, store } = setup([scripted('a', { subscript: true })]);
    editor._setSelectionForTest({
      anchor: { blockId: 'a', offset: 3 },
      focus: { blockId: 'a', offset: 3 },
    });
    press(container, { key: '.', code: 'Period' });
    // The toolbar reads the pending style before anything is typed.
    const shown = editor.getSelectionStyle();
    expect(!!shown.superscript).toBe(true);
    expect(!!shown.subscript).toBe(false);
    const ta = container.querySelector('textarea')!;
    ta.value = 'x';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    const runs = store.getDocument().blocks[0].inlines;
    const typed = runs.find((r) => r.text.includes('x'))!;
    expect(!!typed.style.superscript).toBe(true);
    expect(!!typed.style.subscript).toBe(false);
    editor.dispose();
  });
});
