// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BLOCK_STYLE, type Block } from '../../src/model/types.js';
import { MemDocStore } from '../../src/store/memory.js';
import { initialize, type EditorAPI } from '../../src/view/editor.js';

const WIDTH = 6;

const line = (id: string, text: string): Block => ({
  id, type: 'paragraph', inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE },
});

let editor: EditorAPI | undefined;
afterEach(() => editor?.dispose());

/** An editor in a window of 600 px, and the boxes its last paint outlined. */
function open() {
  let boxes: number[][] = [];
  const context = new Proxy({}, {
    get: (_target, name) => {
      if (name === 'measureText') return (text: string) => ({ width: text.length * WIDTH, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
      if (name === 'strokeRect') return (...box: number[]) => boxes.push(box);
      if (name === 'font') return '12px sans-serif';
      return name === 'canvas' ? null : () => ({ addColorStop: () => {} });
    },
    set: () => true,
  });
  HTMLCanvasElement.prototype.getContext = (() => context) as never;
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as never;
  const parent = document.createElement('div');
  const container = document.createElement('div');
  parent.append(container);
  document.body.append(parent);
  for (const element of [parent, container]) {
    element.getBoundingClientRect = () => ({ left: 0, top: 0, right: 600, bottom: 500, x: 0, y: 0, width: 600, height: 500 }) as DOMRect;
  }
  const scrollTo = vi.fn();
  container.scrollTo = scrollTo as never;
  const store = new MemDocStore();
  store.setDocument({ blocks: [line('a', 'Name      (seal)'), line('b', '')] });
  const opened = editor = initialize(container, store);
  const mark = (...ranges: Parameters<EditorAPI['setFieldMarks']>[0]) => {
    boxes = [];
    opened.setFieldMarks(ranges);
    return boxes;
  };
  return { editor: opened, container, scrollTo, mark };
}

describe('setFieldMarks', () => {
  it('boxes a blank, and an empty one as well', () => {
    const { mark } = open();
    const [blank, empty] = mark({ blockId: 'a', start: 4, end: 10 }, { blockId: 'b', start: 0, end: 0 });
    expect(blank[2]).toBe(6 * WIDTH);
    expect(empty[2]).toBe(24);
    expect(empty[1]).toBeGreaterThan(blank[1]);
    expect(blank[0]).toBe(empty[0] + 4 * WIDTH);
  });

  it('takes the boxes away, and has none for a paragraph that is gone', () => {
    const { mark } = open();
    expect(mark({ blockId: 'gone', start: 0, end: 3 })).toEqual([]);
    expect(mark()).toEqual([]);
  });
});

describe('scrollToPosition', () => {
  it('goes sideways only to what is out of sight', () => {
    const { editor, container, scrollTo } = open();
    editor.scrollToPosition({ blockId: 'a', offset: 4 });
    expect(scrollTo.mock.lastCall![0]).not.toHaveProperty('left');
    Object.defineProperty(container, 'scrollLeft', { value: 400, writable: true });
    editor.scrollToPosition({ blockId: 'a', offset: 4 });
    expect(scrollTo.mock.lastCall![0].left).toBe(0);
  });
});
