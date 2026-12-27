// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { bodyPageSetup } from '../../src/view/header-footer-layout.js';
import { initialize, type EditorAPI } from '../../src/view/editor.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { pageMargins, paginateLayout, resolveClickTarget } from '../../src/view/pagination.js';
import { Theme } from '../../src/view/theme.js';
import { MemDocStore } from '../../src/store/memory.js';
import { serializeText } from '../../src/serialize/text.js';
import { DEFAULT_PAGE_SETUP, normalizeBlockStyle, type Block, type Document } from '../../src/model/types.js';
import { stubMeasurer } from './_stub-measurer.js';

const PAGE = DEFAULT_PAGE_SETUP.paperSize.height + Theme.pageGap;

const para = (id: string, text = id): Block =>
  ({ id, type: 'paragraph', inlines: [{ text, style: {} }], style: normalizeBlockStyle({ marginTop: 0, marginBottom: 0 }) });
const paras = (name: string, count: number): Block[] => Array.from({ length: count }, (_, i) => para(`${name}${i}`));
const region = (name: string, count = 1) => ({ marginFromEdge: 48, blocks: paras(name, count) });

describe('pagination with a header per kind of page', () => {
  const paginate = (doc: Document) => {
    const measurer = stubMeasurer(8);
    const { layout } = computeLayout(doc.blocks, measurer, 624, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS);
    return paginateLayout(layout, bodyPageSetup(doc, DEFAULT_PAGE_SETUP, measurer, DOCS_LAYOUT_OPTIONS));
  };
  const tops = (doc: Document) => paginate(doc).pages.map((page) => page.lines[0].y);
  const blocks = paras('b', 200);

  it('pushes the body down only on the page that shows a tall header', () => {
    const [first, second, third] = tops({ blocks, header: region('h'), firstHeader: region('f', 10) });
    expect(first).toBeGreaterThan(200);
    expect([second, third]).toEqual([96, 96]);

    const even = tops({ blocks, header: region('h'), evenHeader: region('e', 10) });
    expect([even[0], even[2]]).toEqual([96, 96]);
    expect(even[1]).toBeGreaterThan(200);
  });

  it('leaves an empty first page out of the push of the others', () => {
    const [first, second] = tops({ blocks, header: region('h', 10), firstHeader: { marginFromEdge: 48, blocks: [] } });
    expect(first).toBe(96);
    expect(second).toBeGreaterThan(200);
  });

  it('fills each page to its own footer', () => {
    const { pages } = paginate({ blocks, firstFooter: region('f', 10) });
    expect(pages[0].lines.length).toBeLessThan(pages[1].lines.length);
    const paginated = paginate({ blocks, firstFooter: region('f', 10) });
    expect(pageMargins(paginated, 0).bottom).toBeGreaterThan(200);
    expect(pageMargins(paginated, 1).bottom).toBe(96);
  });

  it('moves a row that only the next page can hold', () => {
    const table = { ...para('t'), type: 'table' as const, inlines: [], tableData: {
      columnWidths: [1],
      rows: [{ cantSplit: true, cells: [{ blocks: paras('c', 40), style: {} }] }],
    } } as unknown as Block;
    const { pages } = paginate({ blocks: [para('a'), table], firstHeader: region('f', 10) });
    expect(pages.map((page) => page.lines.map((line) => line.blockIndex))).toEqual([[0], [1]]);
  });

  it('tells a click in the header by the margins of its page', () => {
    const paginated = paginate({ blocks, header: region('h'), firstHeader: region('f', 10) });
    const at = (page: number) => resolveClickTarget(paginated, 400, Theme.pageGap + page * PAGE + 150, 816, true, true);
    expect([at(0), at(1)]).toEqual(['header', 'body']);
  });
});

describe('serializing', () => {
  it('writes every header before the body and every footer after it', () => {
    const doc = { blocks: [para('body')], header: region('h'), footer: region('f'), firstHeader: region('x'), evenFooter: region('y') };
    expect(serializeText(doc, { includeHeaderFooter: true })).toBe('h0\nx0\nbody\nf0\ny0');
    expect(serializeText(doc)).toBe('body');
  });
});

describe('editing the header of one kind of page', () => {
  let editor: EditorAPI | undefined;
  let container: HTMLElement;
  let store: MemDocStore;
  let painted: { text: string; y: number }[] = [];
  const raf = window.requestAnimationFrame;

  afterEach(() => {
    editor?.dispose();
    editor = undefined;
    document.body.innerHTML = '';
    window.requestAnimationFrame = raf;
  });

  function open(doc: Document): void {
    window.requestAnimationFrame = () => 0;
    const ctx = new Proxy({}, {
      get: (_t, prop) => {
        if (prop === 'measureText') return (text: string) => ({ width: text.length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
        if (prop === 'fillText') return (text: string, _x: number, y: number) => { painted.push({ text, y }); };
        return () => {};
      },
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
    painted = [];
    store = new MemDocStore();
    store.setDocument(doc);
    container = document.createElement('div');
    document.body.appendChild(container);
    editor = initialize(container, store);
  }

  /** Client y inside the header of `page`: the rulers and the scale are the same on all. */
  let origin = 0;
  const headerY = (page: number) => origin + page * PAGE + 6;

  function start(doc: Document, page: number): void {
    open(doc);
    editor!._setEditContextForTest('header', 0);
    const first = (doc.firstHeader ?? doc.header)!.blocks[0];
    editor!._setSelectionForTest({ anchor: { blockId: first.id, offset: 0 }, focus: { blockId: first.id, offset: 0 } });
    origin = editor!.getCursorScreenRect()!.y;
    editor!._setSelectionForTest(null);
    // Editing another page's header first, so the press has to move it.
    editor!._setEditContextForTest('header', page);
  }

  const press = (page: number, times = 1) => {
    for (let i = 0; i < times; i++) {
      container.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true, cancelable: true, button: 0, clientX: 300, clientY: headerY(page),
      }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    }
  };

  const doc = (): Document => ({ blocks: paras('b', 200), header: region('usual'), firstHeader: region('first'), evenHeader: region('even') });

  it('paints on each page the header it shows', () => {
    open(doc());
    const pageOf = (text: string) => painted.filter((d) => d.text === text).map((d) => Math.floor((d.y - Theme.pageGap) / PAGE));
    expect(new Set(pageOf('first0'))).toEqual(new Set([0]));
    expect(new Set(pageOf('even0')).has(1)).toBe(true);
    expect(pageOf('usual0').every((page) => page >= 2 && page % 2 === 0)).toBe(true);
    expect(pageOf('usual0').length).toBeGreaterThan(0);
  });

  it('puts the caret into the header of the page that was clicked', () => {
    start(doc(), 2);
    press(0);
    expect(editor!._getCursorForTest().blockId).toBe('first0');
    press(1);
    expect(editor!._getCursorForTest().blockId).toBe('even0');
    press(2);
    expect(editor!._getCursorForTest().blockId).toBe('usual0');
    expect(Math.floor(editor!.getCursorScreenRect()!.y / PAGE)).toBe(2);
  });

  it('inserts a page number into the header of that page only', () => {
    start(doc(), 2);
    press(0);
    editor!.insertPageNumber();
    const text = (key: 'header' | 'firstHeader') => store.getDocument()[key]!.blocks[0].inlines.map((i) => i.text).join('');
    expect(text('firstHeader')).toContain('#');
    expect(text('header')).toBe('usual0');
  });

  it('gives an empty first page a header on a double-click, not on a click', () => {
    const empty = { ...doc(), firstHeader: { marginFromEdge: 30, blocks: [] } };
    open(empty);
    editor!._setEditContextForTest('header', 2);
    editor!._setSelectionForTest({ anchor: { blockId: 'usual0', offset: 0 }, focus: { blockId: 'usual0', offset: 0 } });
    origin = editor!.getCursorScreenRect()!.y - 2 * PAGE;
    editor!._setSelectionForTest(null);
    press(0);
    expect(store.getDocument().firstHeader!.blocks).toEqual([]);
    press(0, 2);
    const { firstHeader, header } = store.getDocument();
    expect(firstHeader!.blocks).toHaveLength(1);
    expect(firstHeader!.marginFromEdge).toBe(30);
    expect(editor!._getCursorForTest().blockId).toBe(firstHeader!.blocks[0].id);
    expect(header!.blocks).toHaveLength(1);
  });
});
