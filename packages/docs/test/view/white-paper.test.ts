// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemDocStore } from '../../src/store/memory.js';
import { initialize, type EditorAPI } from '../../src/view/editor.js';
import { getTheme, getThemeMode, setThemeMode, withWhitePaper } from '../../src/view/theme.js';
import {
  createTableBlock, DEFAULT_BLOCK_STYLE, generateBlockId, type Block, type BlockStyle, type InlineStyle,
} from '../../src/model/types.js';

const DARK_PAGE = '#2b2b2b';
const DARK_CANVAS = '#1e1e1e';

let fills: string[] = [];
/** The colors multiplied over what was painted before. */
let tints: string[] = [];
let texts: Map<string, string>;
const editors: EditorAPI[] = [];

/** A context that records the colors of the rectangles and texts painted. */
function recordCanvas(): void {
  const state: Record<string, unknown> = {};
  const saved: Record<string, unknown>[] = [];
  const calls: Record<string, (...args: never[]) => unknown> = {
    fillRect: () => {
      fills.push(String(state.fillStyle));
      if (state.globalCompositeOperation === 'multiply') tints.push(String(state.fillStyle));
    },
    save: () => { saved.push({ ...state }); },
    restore: () => {
      for (const key of Object.keys(state)) delete state[key];
      Object.assign(state, saved.pop());
    },
    fillText: (text: string) => { texts.set(text.trim(), String(state.fillStyle)); },
    measureText: (text: string) => ({ width: text.length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
  };
  const ctx = new Proxy(state, { get: (t, p) => calls[p as string] ?? t[p as string] ?? (() => {}) });
  HTMLCanvasElement.prototype.getContext = (() => ctx) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

const para = (text: string, style: Partial<BlockStyle> = {}, inline: InlineStyle = {}): Block => ({
  id: generateBlockId(), type: 'paragraph', inlines: [{ text, style: inline }],
  style: { ...DEFAULT_BLOCK_STYLE, ...style },
});

function open(blocks: Block[]): { editor: EditorAPI; store: MemDocStore } {
  const store = new MemDocStore();
  store.setDocument({ blocks });
  const container = document.createElement('div');
  Object.defineProperty(container, 'getBoundingClientRect', {
    value: () => ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800 }),
  });
  document.body.appendChild(container);
  const editor = initialize(container, store, 'dark');
  editors.push(editor);
  fills = [];
  tints = [];
  texts = new Map();
  editor.render();
  return { editor, store };
}

beforeEach(() => {
  fills = [];
  texts = new Map();
  recordCanvas();
});

afterEach(() => {
  for (const editor of editors.splice(0)) editor.dispose();
  document.body.innerHTML = '';
  setThemeMode('light');
});

describe('the page of a Hangul document in dark mode', () => {
  it('is white, in a dark canvas, with the text of a light page', () => {
    const heading: Block = { ...para('head'), type: 'heading', headingLevel: 3 };
    open([para('form', { hangulWidths: true }, { color: '#000000' }), para('typed'), heading]);
    expect(fills).toContain('#ffffff');
    expect(fills).toContain(DARK_CANVAS);
    expect(fills).not.toContain(DARK_PAGE);
    expect(texts.get('form')).toBe('#000000');
    expect(texts.get('head')).toBe('#434343');
    const typed = texts.get('typed');
    setThemeMode('light');
    expect(typed).toBe(getTheme().defaultColor);
  });

  it('is toned down once per page, which a light page is not', () => {
    const { editor } = open([para('form', { hangulWidths: true })]);
    expect(tints).toEqual(['#dddad4']);
    tints = [];
    editor.setTheme('light');
    editor.render();
    expect(fills).toContain('#ffffff');
    expect(tints).toEqual([]);
  });

  it('is white where only a table cell is from Hangul', () => {
    const table = createTableBlock(1, 1);
    table.tableData!.rows[0].cells[0].blocks = [para('cell', { hangulWidths: false })];
    open([para('before'), table]);
    expect(fills).toContain('#ffffff');
    expect(fills).not.toContain(DARK_PAGE);
  });

  it('does not change the theme other editors paint with', () => {
    open([para('form', { hangulWidths: true })]);
    expect(getThemeMode()).toBe('dark');
    expect(getTheme().pageBackground).toBe(DARK_PAGE);
  });
});

it('leaves the page of any other document dark', () => {
  open([para('plain')]);
  expect(fills).toContain(DARK_PAGE);
  expect(tints).toEqual([]);
  expect(texts.get('plain')).toBe(getTheme().defaultColor);
});

it('puts the theme back when painting throws', () => {
  setThemeMode('dark');
  expect(() => withWhitePaper(() => { throw new Error('paint'); })).toThrow('paint');
  expect(getTheme().pageBackground).toBe(DARK_PAGE);
});
