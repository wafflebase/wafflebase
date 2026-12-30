// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { createTableBlock, DEFAULT_BLOCK_STYLE, DEFAULT_PAGE_SETUP, type BorderStyle, type TableData } from '../../src/model/types.js';
import { DocCanvas } from '../../src/view/doc-canvas.js';
import { paginateLayout } from '../../src/view/pagination.js';
import { coverPixels, devicePixels, pixelStrokes } from '../../src/view/device-pixels.js';
import { computeLayout } from '../../src/view/layout.js';
import { renderTableBackgrounds, renderTableContent } from '../../src/view/table-renderer.js';
import { stubMeasurer } from './_stub-measurer.js';

const NONE: BorderStyle = { width: 0, color: '#000000', style: 'none' };
const line = (width: number, style: BorderStyle['style'] = 'solid'): BorderStyle => ({ width, color: '#000000', style });

type Stroke = { width: number; at: number[] };

/** Strokes of one 100 × 40 cell, in device pixels under `matrix`. */
function strokes(
  borders: Partial<TableData['rows'][0]['cells'][0]['style']>,
  matrix: { a: number; b: number; c: number; d: number; e: number; f: number } | undefined,
  cellLayout: 'hwp' | 'word' | 'editor' = 'hwp',
): Stroke[] {
  const table = createTableBlock(1, 1);
  const data = table.tableData!;
  if (cellLayout !== 'editor') data.cellLayout = cellLayout;
  data.rowHeights = [40];
  data.rows[0].cells[0].style = {
    padding: 0, borderTop: NONE, borderBottom: NONE, borderLeft: NONE, borderRight: NONE, ...borders,
  };
  table.style = { ...DEFAULT_BLOCK_STYLE };
  const { layout } = computeLayout([table], stubMeasurer(7), 100);

  const { a, d, e, f } = matrix ?? { a: 1, d: 1, e: 0, f: 0 };
  const near = (v: number) => Math.round(v * 1000) / 1000 + 0;
  const out: Stroke[] = [];
  let from: number[] = [];
  const known: Record<string, unknown> = {
    lineWidth: 1,
    measureText: () => ({ width: 10 }),
    moveTo: (x: number, y: number) => { from = [near(x * a + e), near(y * d + f)]; },
    lineTo: (x: number, y: number) => {
      out.push({ width: near((known.lineWidth as number) * a), at: [...from, near(x * a + e), near(y * d + f)] });
    },
    ...(matrix && { getTransform: () => matrix }),
  };
  const ctx = new Proxy(known, { get: (target, key: string) => (key in target ? target[key] : () => {}) });
  renderTableContent(ctx as unknown as CanvasRenderingContext2D, data, layout.blocks[0].layoutTable!, 0, 0);
  return out;
}

const at = (scale: number, e = 0, f = 0) => ({ a: scale, b: 0, c: 0, d: scale, e, f });

describe('borders of a Hangul table on the device pixels', () => {
  it('draws a hairline as one whole pixel', () => {
    // 0.45 px over a pixel boundary would be two rows of a faint gray.
    expect(strokes({ borderTop: line(0.45) }, at(1, 0, 10.3))).toEqual([{ width: 1, at: [0, 10.5, 101, 10.5] }]);
    expect(strokes({ borderLeft: line(0.45) }, at(1, 7.6, 0))).toEqual([{ width: 1, at: [7.5, 0, 7.5, 41] }]);
    expect(strokes({ borderTop: line(0.45) }, at(2, 0, 10.3))).toEqual([{ width: 1, at: [0, 10.5, 201, 10.5] }]);
  });

  it('rounds a wide line to whole pixels and keeps it on its edge', () => {
    expect(strokes({ borderTop: line(2.65) }, at(1, 0, 10))).toEqual([{ width: 3, at: [0, 10.5, 101, 10.5] }]);
    expect(strokes({ borderTop: line(1.89) }, at(1, 0, 10))).toEqual([{ width: 2, at: [0, 10, 101, 10] }]);
  });

  it('keeps the two lines of a double border apart', () => {
    // Snapped one by one, they would touch at some of these places.
    for (let f = 10; f < 11; f += 0.1) {
      const [first, second] = strokes({ borderTop: line(0.63, 'double') }, at(0.9, 0, f));
      expect([first.width, second.width]).toEqual([1, 1]);
      expect(second.at[1] - first.at[1]).toBe(2);
    }
  });

  it('gives a slanted line its least width, and both strokes of a double one', () => {
    const px = { scale: 1, x: 0, y: 0 };
    expect(pixelStrokes(px, 0.4, undefined, [0, 0, 30, 40])).toEqual({ width: 1, lines: [[0, 0, 30, 40]] });
    const { width, lines } = pixelStrokes(px, 1, 4, [0, 0, 30, 40]);
    expect(width).toBe(1);
    // 5 px between their middles, square to the line.
    expect(lines.map((l) => l.map((v) => Math.round(v * 100) / 100))).toEqual([[2, -1.5, 32, 38.5], [-2, 1.5, 28, 41.5]]);
  });

  it('knows no pixels of a stretched or mirrored canvas', () => {
    const of = (a: number, d: number) =>
      devicePixels({ getTransform: () => ({ a, b: 0, c: 0, d, e: 0, f: 0 }) } as unknown as CanvasRenderingContext2D);
    expect([of(2, 2)?.scale, of(2, 1), of(-1, -1), of(0, 0)]).toEqual([2, undefined, undefined, undefined]);
  });

  it('leaves a turned canvas, one without a matrix, and other tables alone', () => {
    const plain = [{ width: 0.45, at: [0, 0, 100, 0] }];
    expect(strokes({ borderTop: line(0.45) }, undefined)).toEqual(plain);
    expect(strokes({ borderTop: line(0.45) }, { ...at(1), b: 0.5, c: -0.5 })).toEqual(plain);
    expect(strokes({ borderTop: line(0.45) }, at(1), 'word')).toEqual(plain);
    expect(strokes({ borderTop: line(0.45) }, at(1), 'editor')).toEqual(plain);
  });
});

describe('fills of a Hangul table on the device pixels', () => {
  /** Device pixels the fills of two 50 px wide cells start and end at. */
  const fills = (cellLayout: 'hwp' | 'word'): number[][] => {
    const table = createTableBlock(1, 2);
    const data = table.tableData!;
    data.cellLayout = cellLayout;
    data.rowHeights = [40];
    for (const cell of data.rows[0].cells) cell.style = { padding: 0, backgroundColor: '#bbbbbb' };
    table.style = { ...DEFAULT_BLOCK_STYLE };
    const { layout } = computeLayout([table], stubMeasurer(7), 100);
    const out: number[][] = [];
    const known: Record<string, unknown> = {
      getTransform: () => at(0.9, 0.2, 0.3),
      fillRect: (x: number, y: number, w: number, h: number) => {
        out.push([x * 0.9 + 0.2, y * 0.9 + 0.3, (x + w) * 0.9 + 0.2, (y + h) * 0.9 + 0.3]
          .map((v) => Math.round(v * 1000) / 1000 + 0));
      },
    };
    const ctx = new Proxy(known, { get: (target, key: string) => (key in target ? target[key] : () => {}) });
    renderTableBackgrounds(ctx as unknown as CanvasRenderingContext2D, data, layout.blocks[0].layoutTable!, 0, 0);
    return out;
  };

  it('meet on a pixel boundary, so that no pale seam shows', () => {
    expect(fills('hwp')).toEqual([[0, 0, 45, 36], [45, 0, 90, 36]]);
    expect(fills('word')).toEqual([[0.2, 0.3, 45.2, 36.3], [45.2, 0.3, 90.2, 36.3]]);
  });
});

describe('the clip around a Hangul table on the device pixels', () => {
  it('covers every pixel the box touches and the one of a line on its lower edge', () => {
    const pixels = (scale: number, y: number, top: number, height: number) => {
      const [, from, , h] = coverPixels({ scale, x: 0, y }, 5, top, 50, height);
      return [from * scale + y, (from + h) * scale + y].map((v) => Math.round(v * 1000) / 1000);
    };
    expect(pixels(1, 0, 10, 20)).toEqual([10, 31]);
    expect(pixels(1, 0.4, 10, 20)).toEqual([10, 31]);
    expect(pixels(2, 0.5, 10.3, 20)).toEqual([21, 62]);
    // Sideways it is the box itself.
    const [x, , width] = coverPixels({ scale: 2, x: 0.5, y: 0 }, 5, 10, 50, 20);
    expect([x, width]).toEqual([5, 50]);
  });

  /** Clips in force while the second 20 px of a 60 px row are painted, `y` and height. */
  const clips = (cellLayout: 'hwp' | 'word') => {
    const table = createTableBlock(1, 1);
    const data = table.tableData!;
    data.cellLayout = cellLayout;
    data.rowHeights = [60];
    table.style = { ...DEFAULT_BLOCK_STYLE };
    const { layout } = computeLayout([table], stubMeasurer(7), 100);
    const out: number[][] = [];
    const saved: (number[] | undefined)[] = [];
    let path: number[] = [];
    let clip: number[] | undefined;
    const known: Record<string, unknown> = {
      measureText: () => ({ width: 10 }),
      getTransform: () => at(1, 0, 0.3),
      save: () => saved.push(clip),
      restore: () => { clip = saved.pop(); },
      rect: (_x: number, y: number, _w: number, h: number) => { path = [y, y + h]; },
      // A clip only ever cuts more off the one before it.
      clip: () => {
        clip = clip ? [Math.max(clip[0], path[0]), Math.min(clip[1], path[1])] : path;
        out.push([clip[0], clip[1] - clip[0]].map((v) => Math.round(v * 1000) / 1000));
      },
    };
    const ctx = new Proxy(known, { get: (target, key: string) => (key in target ? target[key] : () => {}) });
    renderTableContent(
      ctx as unknown as CanvasRenderingContext2D, data, layout.blocks[0].layoutTable!, 0, 0, 0, 1, 0,
      undefined, undefined, undefined, undefined, 20, 20,
    );
    return out;
  };

  it('is widened for the borders of a split row, not for its text', () => {
    // 20.3 to 40.3 px on the canvas: rows 20 to 40, one more than the text gets.
    expect(clips('hwp')).toEqual([[20, 20], [19.7, 21]]);
    expect(clips('word')).toEqual([[20, 20]]);
  });

  it('leaves the box of a split row closed at both cuts in Hangul', () => {
    /** Heights of the level lines drawn for the second 20 px of a 60 px row. */
    const levels = (cellLayout: 'hwp' | 'word') => {
      const table = createTableBlock(1, 1);
      const data = table.tableData!;
      data.cellLayout = cellLayout;
      data.rowHeights = [60];
      table.style = { ...DEFAULT_BLOCK_STYLE };
      const { layout } = computeLayout([table], stubMeasurer(7), 100);
      const out: number[] = [];
      let from: number[] = [];
      const known: Record<string, unknown> = {
        measureText: () => ({ width: 10 }), getTransform: () => at(1),
        moveTo: (...point: number[]) => { from = point; },
        lineTo: (x: number, y: number) => { if (y === from[1] && x !== from[0]) out.push(Math.floor(y)); },
      };
      renderTableContent(
        new Proxy(known, { get: (target, key: string) => (key in target ? target[key] : () => {}) }) as unknown as CanvasRenderingContext2D,
        data, layout.blocks[0].layoutTable!, 0, 0, 0, 1, 0, undefined, undefined, undefined, undefined, 20, 20,
        undefined, undefined, { top: 20, bottom: 40 },
      );
      return out;
    };
    expect(levels('hwp')).toEqual([20, 40]);
    expect(levels('word')).toEqual([0, 60]);
  });

  it('is widened for the content of a page only when such a table is on it', () => {
    const heights = (cellLayout: 'hwp' | 'word') => {
      const table = createTableBlock(1, 1);
      table.tableData!.cellLayout = cellLayout;
      const { layout } = computeLayout([table], stubMeasurer(7), 600);
      const out: number[] = [];
      const known: Record<string, unknown> = {
        measureText: () => ({ width: 10 }),
        getTransform: () => at(1, 0, 0.3),
        rect: (_x: number, _y: number, _w: number, h: number) => out.push(Math.round(h * 1000) / 1000),
      };
      const canvas = document.createElement('canvas');
      (canvas as unknown as { getContext: () => unknown }).getContext = () =>
        new Proxy(known, { get: (target, key: string) => (key in target ? target[key] : () => {}) });
      new DocCanvas(canvas).render(
        paginateLayout(layout, DEFAULT_PAGE_SETUP), 0, 1000, 5000,
        undefined, undefined, true, undefined, undefined, layout,
      );
      return Math.max(...out);
    };
    expect(heights('hwp')).toBe(heights('word') + 1);
  });
});

it('draws the top rule of a last row that a page cuts at its top', () => {
  // Two rows of 40; the second starts 6 px down in the 34 px that are left.
  const table = createTableBlock(2, 1);
  const data = table.tableData!;
  data.cellLayout = 'hwp';
  data.rowHeights = [40, 40];
  for (const { cells } of data.rows) {
    cells[0].style = { padding: 0, borderTop: NONE, borderBottom: NONE, borderLeft: NONE, borderRight: NONE };
  }
  data.rows[1].cells[0].style!.borderTop = line(1);
  const { layout } = computeLayout([table], stubMeasurer(7), 100);
  const tops: number[] = [];
  let from = 0;
  const known: Record<string, unknown> = {
    measureText: () => ({ width: 10 }),
    moveTo: (_x: number, y: number) => { from = y; },
    lineTo: (_x: number, y: number) => { if (y === from) tops.push(y); },
    getTransform: () => at(1),
  };
  const ctx = new Proxy(known, { get: (target, key: string) => (key in target ? target[key] : () => {}) });
  renderTableContent(
    ctx as unknown as CanvasRenderingContext2D, data, layout.blocks[0].layoutTable!, 0, -6,
    1, 2, 1, undefined, undefined, undefined, undefined, 6, 34, undefined, [], { top: 0, bottom: 80 },
  );
  // 46 of the table is 40 on the page.
  expect(tops).toEqual([40.5]);
});
