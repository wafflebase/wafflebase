// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initialize, type EditorAPI } from '../../src/view/editor.js';
import { MemDocStore } from '../../src/store/memory.js';
import {
  createTableBlock, DEFAULT_BLOCK_STYLE, DEFAULT_PAGE_SETUP, normalizeBlockStyle, type Block,
} from '../../src/model/types.js';

const { margins, paperSize } = DEFAULT_PAGE_SETUP;
const at = (blockId: string) => ({ anchor: { blockId, offset: 0 }, focus: { blockId, offset: 0 } });

/** The empty paragraph after a Hangul table that fills the page is in the bottom margin. */
describe('clicking the caret line that hangs below a table', () => {
  let editor: EditorAPI;
  let container: HTMLElement;
  let store: MemDocStore;
  let line: { y: number; height: number };
  const raf = window.requestAnimationFrame;
  const clips: number[] = [];

  beforeEach(() => {
    window.requestAnimationFrame = () => 0;
    const ctx = new Proxy({}, {
      get: (_t, prop) => (prop === 'measureText'
        ? (text: string) => ({ width: text.length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 })
        : (...args: number[]) => { if (prop === 'rect') clips.push(args[1] + args[3]); }),
      set: () => true,
    });
    (HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => ctx;
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    HTMLElement.prototype.getBoundingClientRect = () =>
      ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 5000, width: 1000, height: 5000, toJSON: () => ({}) }) as DOMRect;

    const table = createTableBlock(1, 1);
    table.tableData!.cellLayout = 'hwp';
    table.tableData!.rowHeights = [paperSize.height - margins.top - margins.bottom];
    const text = (id: string): Block =>
      ({ id, type: 'paragraph', inlines: [{ text: '', style: {} }], style: normalizeBlockStyle(DEFAULT_BLOCK_STYLE) });
    table.tableData!.rows[0].cells[0].blocks = [text('cell')];
    store = new MemDocStore();
    store.setDocument({ blocks: [table, text('after')] });
    container = document.createElement('div');
    document.body.appendChild(container);
    editor = initialize(container, store);
    editor._setSelectionForTest(at('after'));
    line = editor.getCursorScreenRect()!;
    editor._setSelectionForTest(at('cell'));
  });

  afterEach(() => {
    editor.dispose();
    document.body.innerHTML = '';
    window.requestAnimationFrame = raf;
  });

  const press = (clientY: number, times = 1) => {
    for (let i = 0; i < times; i++) {
      container.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true, cancelable: true, button: 0, clientX: 300, clientY,
      }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    }
  };

  it('puts the caret there', () => {
    press(line.y + line.height / 2);
    expect(editor._getCursorForTest().blockId).toBe('after');
    expect(store.getDocument().footer).toBeUndefined();
  });

  it('is inside the painted area', () => {
    clips.length = 0;
    editor._setSelectionForTest(at('after'));
    editor.render();
    expect(Math.max(...clips)).toBeGreaterThanOrEqual(line.y + line.height);
  });

  it('leaves the rest of the margin to the footer', () => {
    press(line.y + 50);
    expect(editor._getCursorForTest().blockId).toBe('cell');
    press(line.y + line.height / 2, 2);
    expect(store.getDocument().footer?.blocks).toHaveLength(1);
  });
});
