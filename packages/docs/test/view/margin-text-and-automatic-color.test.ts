// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument } from 'pdf-lib';
import { PdfPainter } from '../../src/export/pdf-painter.js';
import { paintTablePageRange } from '../../src/export/pdf-table-painter.js';
import {
  createTableBlock, DEFAULT_BLOCK_STYLE, DEFAULT_PAGE_SETUP, generateBlockId,
  type Block, type InlineStyle,
} from '../../src/model/types.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { paginateLayout, paginatedPixelToPosition } from '../../src/view/pagination.js';
import { DocCanvas } from '../../src/view/doc-canvas.js';
import { setThemeMode, Theme } from '../../src/view/theme.js';
import { stubMeasurer } from './_stub-measurer.js';

const WIDTH = 816;
const { left, right, top } = DEFAULT_PAGE_SETUP.margins;
const measurer = stubMeasurer(7);

const para = (text: string, inline: InlineStyle = {}, style: Partial<Block['style']> = {}): Block => ({
  id: generateBlockId(), type: 'paragraph', inlines: [{ text, style: inline }],
  style: { ...DEFAULT_BLOCK_STYLE, ...style },
});

const lay = (blocks: Block[]) => computeLayout(
  blocks, measurer, WIDTH - left - right,
  undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS,
).layout;

type Rect = { x: number; y: number; w: number; h: number };
type Drawn = { text: string; x: number; y: number; color: string; clips: Rect[] };

/** Every text painted, with its color and the clips it is under. */
function paint(body: Block[], header?: Block[]): Drawn[] {
  const drawn: Drawn[] = [];
  const state: Record<string, unknown> = {};
  let clips: Rect[] = [];
  const saved: Rect[][] = [];
  let rect: Rect | undefined;
  const calls: Record<string, (...args: never[]) => unknown> = {
    save: () => { saved.push(clips); },
    restore: () => { clips = saved.pop() ?? []; },
    rect: (x: number, y: number, w: number, h: number) => { rect = { x, y, w, h }; },
    clip: () => { clips = [...clips, rect!]; },
    fillText: (text: string, x: number, y: number) => {
      drawn.push({ text, x, y, color: String(state.fillStyle), clips });
    },
    measureText: (text: string) => ({ width: text.length * 7 }),
  };
  const ctx = new Proxy(state, { get: (t, p) => calls[p as string] ?? t[p as string] ?? (() => {}) });
  const canvas = document.createElement('canvas');
  canvas.getContext = (() => ctx) as unknown as typeof canvas.getContext;
  const layout = lay(body);
  new DocCanvas(canvas, false, measurer).render(
    paginateLayout(layout, DEFAULT_PAGE_SETUP), 0, WIDTH, 1e6, undefined, undefined, true,
    undefined, undefined, layout, undefined, undefined, 1,
    (side) => (header && side === 'header' ? { layout: lay(header), marginFromEdge: 48 } : undefined),
  );
  return drawn;
}

const find = (drawn: Drawn[], text: string) => drawn.find((d) => d.text.trim() === text)!;
const shown = (d: Drawn) => d.clips.every((c) => d.x >= c.x && d.x < c.x + c.w);

function tableWith(cell: Block[], fill?: string): Block {
  const table = createTableBlock(1, 1);
  const target = table.tableData!.rows[0].cells[0];
  target.blocks = cell;
  target.style = { ...target.style, backgroundColor: fill };
  return table;
}

afterEach(() => setThemeMode('light'));

describe('text left of the margin', () => {
  it('is not cut off in the body or a header', () => {
    const hang = para('out', {}, { textIndent: -30 });
    const d = find(paint([hang]), 'out');
    expect(d.x).toBe(left - 30);
    expect(shown(d)).toBe(true);
    expect(shown(find(paint([para('b')], [para('head', {}, { marginLeft: -20 })]), 'head'))).toBe(true);
  });

  it('is not cut off in a table, nor where a row splits over pages', () => {
    const lines = Array.from({ length: 60 }, (_, i) => para(`n${i}`, {}, { marginLeft: -20 }));
    const drawn = paint([tableWith(lines)]);
    const last = find(drawn, 'n59');
    expect(last.x).toBeLessThan(left);
    expect(last.clips).toHaveLength(2);
    expect(shown(last)).toBe(true);
    // The fragment still hides the rest of its row.
    expect(last.clips[1].h).toBeLessThan(DEFAULT_PAGE_SETUP.paperSize.height);
  });

  it('is not cut off by the clip of a split row in a PDF', async () => {
    const table = tableWith([para('n', {}, { marginLeft: -20 })]);
    const page = (await PDFDocument.create()).addPage([612, 792]);
    const ops = vi.spyOn(page, 'pushOperators');
    const layoutBlock = lay([table]).blocks[0];
    const pl = {
      blockIndex: 0, lineIndex: 0, line: layoutBlock.lines[0], x: left, y: top, pageIndex: 0,
      rowSplitOffset: 0, rowSplitHeight: 20,
    };
    paintTablePageRange(
      page, { pageIndex: 0, lines: [pl], width: WIDTH, height: 1056 }, pl, 0, layoutBlock, 792, () => {},
    );
    expect(ops.mock.calls.flat().map(String)).toContain('0 705 612 15 re');
  });

  it('leaves the spaces a line ends with cut at the right margin', () => {
    const edge = WIDTH - right;
    const [clip] = find(paint([para('b')]), 'b').clips;
    expect(clip.x + clip.w).toBe(edge);
    const [wide] = find(paint([tableWith([para('b')])]), 'b').clips;
    expect(wide.x + wide.w).toBeGreaterThan(edge);
  });

  it('shows nothing past the paper', () => {
    const [clip] = find(paint([para('b', {}, { marginRight: -500 })]), 'b').clips;
    expect(clip.x + clip.w).toBe(WIDTH);
  });

  it('is where a click lands', () => {
    const block = para('outdented', {}, { textIndent: -30 });
    const layout = lay([block]);
    const paginated = paginateLayout(layout, DEFAULT_PAGE_SETUP);
    const y = Theme.pageGap + top + 5;
    const hit = paginatedPixelToPosition(paginated, layout, left - 30 + 14, y, WIDTH);
    expect(hit).toMatchObject({ blockId: block.id, offset: 2 });
  });
});

describe('automatic text color', () => {
  it('is white on a dark cell or run fill, the nearest one deciding', () => {
    const table = tableWith([
      para('auto'), para('black', { color: '#000000' }), para('lit', { backgroundColor: '#ffffff' }),
      tableWith([para('nested')]),
      { ...para('item'), type: 'list-item', listKind: 'ordered', listLevel: 0 },
    ], '#000000');
    const drawn = paint([table, para('shaded', { backgroundColor: '#000000' }), para('plain')], [table]);
    for (const text of ['auto', 'nested', 'item', '1.', 'shaded']) {
      expect(find(drawn, text).color, text).toBe('#ffffff');
    }
    expect(find(drawn, 'black').color).toBe('#000000');
    for (const text of ['lit', 'plain']) expect(find(drawn, text).color).toBe(Theme.defaultColor);
  });

  it('is black on a light fill of the dark page', () => {
    setThemeMode('dark');
    const drawn = paint([tableWith([para('cell')], '#eeeeee'), para('plain'), para('mark', { backgroundColor: '#ffff00' })]);
    expect(find(drawn, 'cell').color).toBe('#000000');
    expect(find(drawn, 'mark').color).toBe('#000000');
    expect(find(drawn, 'plain').color).toBe(Theme.defaultColor);
  });

  it('is the same in a PDF', async () => {
    const blocks = [
      tableWith([para('auto'), para('black', { color: '#000000' }), tableWith([para('nested')])], '#000000'),
      para('shaded', { backgroundColor: '#000000' }), para('plain'),
      tableWith([para('veiled', { backgroundColor: 'rgba(255, 255, 255, 0.25)' })], '#000000'),
    ];
    const pdf = await PDFDocument.create();
    pdf.registerFontkit(fontkit);
    const fonts = await PdfPainter.embedAllFonts(pdf, {} as never, {
      needsKR: false, needsKRSerif: false, needsLatinSerif: false,
      needsBold: false, needsItalic: false, customFamilies: new Map(),
    });
    const layout = lay(blocks);
    const { pages } = paginateLayout(layout, DEFAULT_PAGE_SETUP);
    const page = pdf.addPage([612, 792]);
    const color: Record<string, unknown> = {};
    const rects = vi.spyOn(page, 'drawRectangle');
    vi.spyOn(page, 'drawText').mockImplementation((t, o) => { color[t] = Object.values(o!.color!).slice(1).join(); });
    PdfPainter.paintPage(page, pages[0], DEFAULT_PAGE_SETUP, fonts, {
      doc: { blocks }, imageMap: new Map(), layoutBlocks: layout.blocks, pages,
    });
    const [white, black] = ['1,1,1', '0,0,0'];
    expect(color).toEqual({ auto: white, black, nested: white, shaded: white, plain: black, veiled: white });
    expect(rects.mock.calls.map(([o]) => o!.opacity).filter((o) => o !== undefined)).toEqual([0.25]);
  });
});

describe('the number of an empty item on a collapsed line', () => {
  const item = (text: string, style: Partial<Block['style']>): Block => ({
    ...para(text, {}, style), type: 'list-item', listKind: 'ordered', listLevel: 0,
  });

  it('is not painted over its neighbours, but still counts', () => {
    const collapsed = { lineHeightPt: 0.05 };
    const blocks = [item('a', {}), item('b', collapsed), item('', collapsed), item('', {}), item('c', {})];
    const numbers = paint([...blocks, tableWith(blocks)]).map((d) => d.text).filter((t) => /^\d/.test(t));
    expect(numbers).toEqual(['1.', '2.', '4.', '5.', '1.', '2.', '4.', '5.']);
  });
});
