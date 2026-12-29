// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { createTableBlock, DEFAULT_BLOCK_STYLE, type BorderStyle, type TableData } from '../../src/model/types.js';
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
