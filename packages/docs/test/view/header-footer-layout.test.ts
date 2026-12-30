// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bodyPageSetup, layoutForPage, pushBodyMargins } from '../../src/view/header-footer-layout.js';
import { DocCanvas } from '../../src/view/doc-canvas.js';
import { initialize } from '../../src/view/editor.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { paginateLayout, resolveClickTarget } from '../../src/view/pagination.js';
import { Ruler } from '../../src/view/ruler/index.js';
import { MemDocStore } from '../../src/store/memory.js';
import { createTableBlock, DEFAULT_CELL_STYLE, DEFAULT_PAGE_SETUP, normalizeBlockStyle, type Block, type Inline } from '../../src/model/types.js';
import { stubMeasurer } from './_stub-measurer.js';

const CHAR = 8;
const measurer = stubMeasurer(CHAR);
const PAGE_HEIGHT = DEFAULT_PAGE_SETUP.paperSize.height;

const para = (id: string, inlines: Inline[], alignment: 'left' | 'center' | 'right' = 'left'): Block =>
  ({ id, type: 'paragraph', inlines, style: normalizeBlockStyle({ alignment }) });
const paras = (name: string, count: number): Block[] =>
  Array.from({ length: count }, (_, i) => para(`${name}${i}`, [{ text: name, style: {} }]));
const numbered = (alignment?: 'left' | 'center' | 'right') => para('n', [
  { text: '--', style: {} }, { text: '#', style: { pageNumber: true } }, { text: '--', style: {} },
], alignment);
const lay = (blocks: Block[], width = 624) => computeLayout(blocks, measurer, width, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS).layout;

describe('pushBodyMargins', () => {
  const at = { marginFromEdge: 48 };

  it('changes nothing when header and footer fit, or there are none', () => {
    const fits = pushBodyMargins(DEFAULT_PAGE_SETUP, at, { totalHeight: 48 }, at, { totalHeight: 10 });
    expect(fits).toBe(DEFAULT_PAGE_SETUP);
    expect(pushBodyMargins(DEFAULT_PAGE_SETUP, undefined, null, undefined, null)).toBe(DEFAULT_PAGE_SETUP);
    const doc = { header: { ...at, blocks: paras('h', 1) }, footer: { ...at, blocks: [numbered()] } };
    expect(bodyPageSetup(doc, DEFAULT_PAGE_SETUP, measurer, DOCS_LAYOUT_OPTIONS)).toMatchObject(DEFAULT_PAGE_SETUP);
    const { footer: _, ...headerOnly } = doc;
    expect(bodyPageSetup(headerOnly, DEFAULT_PAGE_SETUP, measurer, DOCS_LAYOUT_OPTIONS)).toBe(DEFAULT_PAGE_SETUP);
  });

  it('says how far up each page its footer reaches', () => {
    const footer = { ...at, blocks: paras('f', 2) };
    const setup = bodyPageSetup(
      { footer, firstFooter: { ...at, blocks: [] } }, DEFAULT_PAGE_SETUP, measurer, DOCS_LAYOUT_OPTIONS);
    expect(setup.footerAt!(0, 96)).toBe(0);
    expect(setup.footerAt!(1, 96)).toBeCloseTo(48 + lay(footer.blocks).totalHeight);
  });

  it('starts the body where the header ends, and ends it where the footer starts', () => {
    const setup = pushBodyMargins(DEFAULT_PAGE_SETUP, at, { totalHeight: 100 }, { marginFromEdge: 96 }, { totalHeight: 30 });
    expect(setup.margins).toEqual({ ...DEFAULT_PAGE_SETUP.margins, top: 148, bottom: 126 });
    expect(DEFAULT_PAGE_SETUP.margins.top).toBe(96);
    expect(paginateLayout(lay(paras('b', 1)), setup).pages[0].lines[0].y).toBe(148);
  });

  it('lets a header of Hangul run into the body, which keeps its place', () => {
    const tall = paras('h', 9);
    const setup = (style: Partial<Block['style']>) => bodyPageSetup(
      { header: { ...at, blocks: tall.map((b) => ({ ...b, style: { ...b.style, ...style } })) } }, DEFAULT_PAGE_SETUP, measurer, DOCS_LAYOUT_OPTIONS);
    expect(setup({ hangulWidths: true }).margins.top).toBeGreaterThan(96);
    expect(setup({ hangulWidths: true, spacingOverflow: true }).margins.top).toBe(96);
  });

  it('knows a header of Hangul that is only a table by the text in it', () => {
    const top = (style: Partial<Block['style']>) => {
      const table = createTableBlock(1, 1);
      table.tableData!.rows[0].cells[0].blocks = paras('h', 9).map((b) => ({ ...b, style: { ...b.style, ...style } }));
      return bodyPageSetup({ header: { ...at, blocks: [table] } }, DEFAULT_PAGE_SETUP, measurer, DOCS_LAYOUT_OPTIONS).margins.top;
    };
    expect(top({})).toBeGreaterThan(96);
    expect(top({ hangulWidths: true, spacingOverflow: true })).toBe(96);
  });

  it('takes no click for a header the reflowed view does not show', () => {
    const clicked = (options?: { continuous: boolean }) => resolveClickTarget(
      paginateLayout(lay(paras('b', 1)), DEFAULT_PAGE_SETUP, options), 400, 60, 816, true, true,
    );
    expect(clicked()).toBe('header');
    expect(clicked({ continuous: true })).toBe('body');
  });

  it('always leaves the body a quarter of the page', () => {
    for (const [top, bottom] of [[1e9, 0], [0, Infinity], [1e9, 1e9], [900, 100]]) {
      const { margins } = pushBodyMargins(DEFAULT_PAGE_SETUP, at, { totalHeight: top }, at, { totalHeight: bottom });
      expect(PAGE_HEIGHT - margins.top - margins.bottom).toBeGreaterThanOrEqual(PAGE_HEIGHT / 4 - 1e-6);
      expect(paginateLayout(lay(paras('b', 100)), { ...DEFAULT_PAGE_SETUP, margins }).pages.length).toBeLessThan(20);
    }
    expect(pushBodyMargins(DEFAULT_PAGE_SETUP, { marginFromEdge: NaN }, { totalHeight: 10 }, undefined, null)).toBe(DEFAULT_PAGE_SETUP);
  });

  it('never takes space authored margins already gave up', () => {
    const setup = { ...DEFAULT_PAGE_SETUP, margins: { top: 500, bottom: 500, left: 0, right: 0 } };
    expect(pushBodyMargins(setup, at, { totalHeight: 900 }, undefined, null).margins).toEqual(setup.margins);
  });
});

describe('layoutForPage', () => {
  it('keeps the drawn right edge of a right-to-left line', () => {
    const line = numbered('left');
    line.style.rtl = true;
    const end = (page: number) => Math.max(...layoutForPage(lay([line]), page, measurer).blocks[0].lines[0].runs.map((r) => r.x + r.width));
    expect(end(100)).toBeCloseTo(end(1));
  });

  const xs = (blocks: Block[], page: number) => layoutForPage(lay(blocks), page, measurer).blocks[0].lines[0].runs.map((r) => r.x);

  it('gives a page number its width and moves the text after it', () => {
    expect(xs([numbered()], 5)).toEqual([0, 2 * CHAR, 3 * CHAR]);
    expect(xs([numbered()], 123)).toEqual([0, 2 * CHAR, 5 * CHAR]);
    const run = layoutForPage(lay([numbered()]), 123, measurer).blocks[0].lines[0].runs[1];
    // One character to the caret, as wide as the number.
    expect([run.text, run.width, run.charOffsets]).toEqual(['#', 3 * CHAR, [3 * CHAR]]);
  });

  it('keeps centred and right-aligned lines in place', () => {
    const start = (n: number) => 624 - n * CHAR;
    expect(xs([numbered('right')], 123)).toEqual([start(7), start(5), start(2)]);
    expect(xs([numbered('center')], 123)).toEqual([start(7) / 2, start(7) / 2 + 2 * CHAR, start(7) / 2 + 5 * CHAR]);
  });

  it('reaches table cells, and leaves the shared layout alone', () => {
    const table: Block = {
      ...para('t', []), type: 'table',
      tableData: { columnWidths: [1], rows: [{ cells: [{ blocks: [...paras('x', 1), numbered('right')], style: { ...DEFAULT_CELL_STYLE } }] }] },
    };
    const layout = lay([table]);
    const cellRuns = (l: typeof layout) => l.blocks[0].layoutTable!.cells[0][0].lines[1].runs.map((r) => r.x);
    const before = cellRuns(layout);
    const after = cellRuns(layoutForPage(layout, 12, measurer));
    expect(after).toEqual([before[0] - CHAR, before[1] - CHAR, before[2]]);
    expect(cellRuns(layout)).toEqual(before);
  });

  it('returns a layout without page numbers as it is', () => {
    const layout = lay(paras('h', 2));
    expect(layoutForPage(layout, 12, measurer)).toBe(layout);
  });
});

/** A 2D context that reports the calls named in `on`. */
function fakeContext(on: Record<string, (...args: never[]) => void> = {}): CanvasRenderingContext2D {
  return new Proxy({}, {
    get(_t, prop) {
      if (prop === 'measureText') return (text: string) => ({ width: text.length * CHAR, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
      if (prop === 'canvas') return null;
      if (prop === 'font') return '12px sans-serif';
      return on[prop as string] ?? (() => {});
    },
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
}

describe('painting headers and footers', () => {
  function paint(header: Block[], bodyLines: number, marginFromEdge = 48) {
    const texts: { text: string; x: number; y: number }[] = [];
    const clips: { y: number; height: number }[] = [];
    let last = { y: 0, height: 0 };
    const ctx = fakeContext({
      fillText: (text: string, x: number, y: number) => { texts.push({ text, x, y }); },
      rect: (_x: number, y: number, _w: number, height: number) => { last = { y, height }; },
      clip: () => { clips.push(last); },
    });
    const canvas = document.createElement('canvas');
    canvas.getContext = (() => ctx) as unknown as typeof canvas.getContext;
    const body = lay(paras('body', bodyLines));
    const headerLayout = lay(header);
    const setup = pushBodyMargins(DEFAULT_PAGE_SETUP, { marginFromEdge }, headerLayout, undefined, null);
    new DocCanvas(canvas, false, measurer).render(
      paginateLayout(body, setup), 0, 816, 1e6, undefined, undefined, true, undefined, undefined, body,
      undefined, undefined, 1, (side) => (side === 'header' ? { layout: headerLayout, marginFromEdge } : undefined),
    );
    return { texts, clips };
  }

  it('draws text after a two-digit page number clear of it', () => {
    const { texts } = paint([numbered()], 400);
    const at = texts.findIndex((t) => t.text === '10');
    expect(texts[at + 1].text).toBe('--');
    expect(texts[at + 1].x).toBe(texts[at].x + 2 * CHAR);
  });

  it('shows a tall header whole, above the body', () => {
    const { texts, clips } = paint(paras('h', 6), 1);
    const headerYs = texts.filter((t) => t.text === 'h').map((t) => t.y);
    expect(headerYs).toHaveLength(6);
    expect(Math.max(...headerYs)).toBeLessThan(texts.find((t) => t.text === 'body')!.y);
    expect(clips[0].height).toBeCloseTo(lay(paras('h', 6)).totalHeight);
  });

  it('never clips to a negative height', () => {
    expect(paint(paras('h', 1), 1, 1000).clips[0].height).toBe(0);
  });
});

describe('page setup under a tall header', () => {
  afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

  it('stores only the margin dragged on the ruler, not the pushed one', () => {
    (HTMLCanvasElement.prototype as unknown as { getContext: () => unknown }).getContext = () => fakeContext();
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    let drag!: Parameters<Ruler['onMarginChange']>[0];
    vi.spyOn(Ruler.prototype, 'onMarginChange').mockImplementation((cb) => { drag = cb; });
    const rendered = vi.spyOn(Ruler.prototype, 'render');
    const store = new MemDocStore();
    store.setDocument({ blocks: paras('b', 1), header: { marginFromEdge: 48, blocks: paras('h', 8) } });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const editor = initialize(container, store);
    editor.setFitHidesRulers(false);
    editor.setPageSetup(DEFAULT_PAGE_SETUP);
    const shown = rendered.mock.calls.at(-1)![0].pageSetup.margins;
    expect(shown.top).toBeGreaterThan(96);
    expect(editor.getPageSetup().margins.top).toBe(96);

    // The pushed top may be from before the header last changed height.
    drag({ ...shown, top: shown.top - 7, left: 120 }, 'left', 96);
    expect(editor.getPageSetup().margins).toEqual({ ...DEFAULT_PAGE_SETUP.margins, left: 120 });
    drag({ ...shown, left: 120, top: shown.top - 10 }, 'top', shown.top);
    expect(editor.getPageSetup().margins.top).toBe(96);
    drag({ ...shown, left: 120, top: shown.top + 10 }, 'top', shown.top);
    expect(editor.getPageSetup().margins.top).toBe(shown.top + 10);
    editor.dispose();
  });
});
