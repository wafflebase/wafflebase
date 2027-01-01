import { describe, it, expect } from 'vitest';
import { defaultCharShape } from '../../../src/import/hwp/ir.js';
import type { HwpControl, HwpDocument, HwpInline, HwpObjectPosition, HwpParaShape, HwpTable, HwpParagraph } from '../../../src/import/hwp/ir.js';
import { deriveColumnWidths, mapBorder, mapBorderKind } from '../../../src/import/hwp/map-table.js';
import { MAX_TABLE_NESTING_DEPTH } from '../../../src/model/table-nesting.js';
import type { Block } from '../../../src/model/types.js';
import { computeLayout } from '../../../src/view/layout.js';
import { stubMeasurer } from '../../view/_stub-measurer.js';
import {
  makeDoc,
  section,
  para,
  text,
  control,
  cell,
  run,
  blockText,
  charShape,
  paraShape,
  bin,
  PNG_BYTES,
} from './map-fixtures.js';

function table(cells: HwpTable['cells'], extra: Partial<HwpTable> = {}): HwpTable {
  return { kind: 'table', rowCount: 0, colCount: 0, cells, placement: 'inline', ...extra };
}

async function mapOne(t: HwpTable, overrides = {}) {
  const ir = makeDoc({ sections: [section([para([control(t)])])], ...overrides });
  const { doc, report } = await run(ir);
  return { block: doc.blocks[0], report };
}

describe('table grid', () => {
  it('builds covered placeholders for column and row spans', async () => {
    // 3×3: A spans 2 cols, B spans 2 rows.
    const { block } = await mapOne(
      table(
        [
          cell(0, 0, 'A', { colSpan: 2, width: 14400 }),
          cell(0, 2, 'B', { rowSpan: 2 }),
          cell(1, 0, 'C'),
          cell(1, 1, 'D'),
          cell(2, 0, 'E'),
          cell(2, 1, 'F'),
          cell(2, 2, 'G'),
        ],
        { rowCount: 3, colCount: 3 },
      ),
    );
    const rows = block.tableData!.rows;
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r.cells).toHaveLength(3);
    expect(rows[0].cells[0].colSpan).toBe(2);
    expect(rows[0].cells[1].colSpan).toBe(0);
    expect(rows[0].cells[2].rowSpan).toBe(2);
    expect(rows[1].cells[2].colSpan).toBe(0);
    expect(blockText(rows[1].cells[1].blocks[0])).toBe('D');
    expect(rows[2].cells.map((c) => c.colSpan)).toEqual([undefined, undefined, undefined]);
  });

  it('derives column widths from single-span cells, then spans', () => {
    const t = table([
      cell(0, 0, 'a', { colSpan: 3, width: 30000 }),
      cell(1, 0, 'b', { width: 10000 }),
      cell(1, 1, 'c', { colSpan: 2, width: 20000 }),
      cell(2, 2, 'd', { width: 5000 }),
    ]);
    expect(deriveColumnWidths(t, 3)).toEqual([10000, 15000, 5000]);
  });

  it('solves boundaries that only spanning cells reach', () => {
    // Row 0 breaks at 3000 and 9000, row 1 at 5000: the two middle columns
    // are never a cell of their own.
    const t = table([
      cell(0, 0, 'a', { width: 3000 }),
      cell(0, 1, 'b', { colSpan: 2, width: 6000 }),
      cell(0, 3, 'c', { width: 1000 }),
      cell(1, 0, 'd', { colSpan: 2, width: 5000 }),
      cell(1, 2, 'e', { colSpan: 2, width: 5000 }),
    ]);
    expect(deriveColumnWidths(t, 4)).toEqual([3000, 2000, 4000, 1000]);
  });

  it('follows most rows where the widths disagree', () => {
    const t = table([
      cell(0, 0, 'a', { width: 3000 }),
      cell(0, 1, 'b', { width: 4000 }),
      cell(1, 0, 'c', { width: 3000 }),
      cell(1, 1, 'd', { width: 7000 }),
      cell(2, 0, 'e', { colSpan: 2, width: 10000 }),
    ]);
    expect(deriveColumnWidths(t, 2)).toEqual([3000, 7000]);
  });

  it('stretches every row to the widest one', () => {
    // Most rows end at 9000; Hangul draws them all to the edge of the table.
    const t = table([
      cell(0, 0, 'a', { colSpan: 2, width: 9000 }),
      cell(1, 0, 'b', { width: 3000 }),
      cell(1, 1, 'c', { width: 6000 }),
      cell(2, 0, 'd', { colSpan: 2, width: 9600 }),
    ]);
    expect(deriveColumnWidths(t, 2)).toEqual([3000, 6600]);
  });

  it('splits a boundary no cell reaches evenly', () => {
    const t = table([cell(0, 0, 'a', { colSpan: 2, width: 6000 }), cell(0, 2, 'b', { width: 1000 })]);
    expect(deriveColumnWidths(t, 3)).toEqual([3000, 3000, 1000]);
  });

  it('keeps every column wider than nothing', () => {
    const t = table([
      cell(0, 0, 'a', { width: 5000 }),
      cell(0, 1, 'b', { colSpan: 2, width: 5000 }),
      cell(1, 0, 'c', { colSpan: 2, width: 4000 }),
      cell(1, 2, 'd', { width: 6000 }),
    ]);
    for (const w of deriveColumnWidths(t, 3)) expect(w).toBeGreaterThan(0);
  });

  it('normalizes column widths to fractions and keeps row heights', async () => {
    const { block } = await mapOne(
      table([cell(0, 0, 'a', { width: 7200, height: 3600 }), cell(0, 1, 'b', { width: 21600, height: 1800 })], {
        rowCount: 1,
        colCount: 2,
      }),
    );
    // 96 px and 288 px of the default 624 px text width.
    expect(block.tableData!.columnWidths.map((w) => Math.round(w * 624))).toEqual([96, 288]);
    expect(block.tableData!.rowHeights).toEqual([48]);
  });

  it('fills the text when no width can be made out', async () => {
    // The first column has no width, so nothing says where the second starts.
    const { block } = await mapOne(table([cell(0, 0, 'a', { width: 0 }), cell(0, 1, 'b', { colSpan: 1, width: 0 }),
      cell(1, 0, 'c', { width: 0 }), cell(1, 1, 'd', { colSpan: 1, width: 7200 }), cell(0, 2, 'e', { width: 0 })]));
    const { columnWidths } = block.tableData!;
    expect(columnWidths.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  });

  it('keeps the sum of unequal cell margins', async () => {
    const { block } = await mapOne(table([cell(0, 0, 'x', { padding: [510, 142, 283, 141] })]));
    const { style } = block.tableData!.rows[0].cells[0];
    expect(style.padding! * 2).toBeCloseTo((510 + 142) / 75, 1);
    expect(style.paddingY! * 2).toBeCloseTo((283 + 141) / 75, 1);
  });

  it('maps border fills, vertical align and padding', async () => {
    const { block } = await mapOne(
      table([cell(0, 0, 'x', { borderFillId: 0, verticalAlign: 'middle', padding: [510, 510, 141, 141] })], {
        rowCount: 1,
        colCount: 1,
      }),
      {
        borderFills: [
          {
            left: { type: 'solid', widthMm: 0.12, color: '#000000' },
            right: { type: 'none', widthMm: 0.1 },
            top: { type: 'double', widthMm: 0.5, color: '#ff0000' },
            bottom: { type: 'solid', widthMm: 0.4 },
            fillColor: '#eeeeee',
          },
        ],
      },
    );
    const style = block.tableData!.rows[0].cells[0].style;
    expect(style.backgroundColor).toBe('#eeeeee');
    expect(style.borderLeft).toEqual({ width: 0.45, color: '#000000', style: 'solid' });
    expect(style.borderRight?.style).toBe('none');
    // 0.5 mm double ≈ 1.89 px stack → 0.63 px per line.
    expect(style.borderTop).toEqual({ width: 0.63, color: '#ff0000', style: 'double' });
    expect(style.verticalAlign).toBe('middle');
    // 510 HU beside the text; above and below only 141, so rows keep
    // Hangul's height.
    expect(style.padding).toBe(6.8);
    expect(style.paddingY).toBe(1.88);
  });

  it('maps diagonals to the cell style and counts center lines', async () => {
    const none = { type: 'none', widthMm: 0.1 } as const;
    const sides = { left: none, right: none, top: none, bottom: none };
    const line = { type: 'solid', widthMm: 0.3, color: '#b2b2b2' } as const;
    const { block, report } = await mapOne(
      table([
        { ...cell(0, 0, 'a'), borderFillId: 0 },
        { ...cell(0, 1, 'b'), borderFillId: 1 },
        { ...cell(0, 2, 'c'), borderFillId: 2 },
      ]),
      { borderFills: [
        { ...sides, diagonal: { line, slash: true, backSlash: false } },
        { ...sides, diagonal: { line, slash: true, backSlash: true } },
        { ...sides, centerLine: true },
      ] },
    );
    const [a, b, c] = block.tableData!.rows[0].cells.map(({ style }) => style);
    const drawn = { width: 1.13, color: '#b2b2b2', style: 'solid' };
    expect(a.borderDiagonalUp).toEqual(drawn);
    expect(a).not.toHaveProperty('borderDiagonalDown');
    expect(b).toMatchObject({ borderDiagonalUp: drawn, borderDiagonalDown: drawn });
    expect(c).not.toHaveProperty('borderDiagonalUp');
    expect(c).not.toHaveProperty('borderDiagonalDown');
    expect(report.cellCenterLinesDropped).toBe(1);
  });

  it('fills holes left by a malformed file with plain cells', async () => {
    const { block } = await mapOne(table([cell(0, 0, 'a')], { rowCount: 2, colCount: 2 }));
    const rows = block.tableData!.rows;
    expect(rows[1].cells[1].colSpan).toBeUndefined();
    expect(rows[1].cells[1].blocks).toHaveLength(1);
  });

  it('mapBorder treats zero width as 1px', () => {
    expect(mapBorder({ type: 'solid', widthMm: 0 })?.width).toBe(1);
  });

  it('maps HWP line types to the closest border kind', () => {
    expect(mapBorderKind('dot')).toBe('dotted');
    expect(mapBorderKind('circle')).toBe('dotted');
    expect(mapBorderKind('dash')).toBe('dashed');
    expect(mapBorderKind('longDash')).toBe('dashed');
    expect(mapBorderKind('dashDot')).toBe('dashed');
    expect(mapBorderKind('dashDotDot')).toBe('dashed');
    expect(mapBorderKind('double')).toBe('double');
    expect(mapBorderKind('thinThickThin')).toBe('double');
    expect(mapBorderKind('wave')).toBe('solid');
    expect(mapBorderKind('none')).toBe('none');
  });

  it('keeps the colour and kind of a dotted hairline', () => {
    expect(mapBorder({ type: 'dot', widthMm: 0.12, color: '#808080' })).toEqual({
      width: 0.45,
      color: '#808080',
      style: 'dotted',
    });
  });

  it('splits a double border width across its two lines', () => {
    // 1.5 mm ≈ 5.67 px total → ~1.89 px per line.
    expect(mapBorder({ type: 'double', widthMm: 1.5 })).toMatchObject({
      style: 'double',
      width: 1.89,
    });
  });
});

describe('nested tables', () => {
  function nest(depth: number): HwpControl {
    let inner: HwpParagraph[] = [para([text('deep')])];
    for (let i = 0; i < depth; i++) {
      const t = table([{ ...cell(0, 0, ''), paragraphs: inner }], { rowCount: 1, colCount: 1 });
      inner = [para([control(t)])];
    }
    return (inner[0].inlines[0] as { kind: 'control'; control: HwpControl }).control;
  }

  function depthOf(block: Block): number {
    let d = 0;
    let b: Block | undefined = block;
    while (b?.type === 'table') {
      d++;
      b = b.tableData!.rows[0].cells[0].blocks[0];
    }
    return d;
  }

  it('keeps nesting within the cap', async () => {
    const ir = makeDoc({ sections: [section([para([control(nest(3))])])] });
    const { doc, report } = await run(ir);
    expect(depthOf(doc.blocks[0])).toBe(3);
    expect(report.nestedTablesFlattened).toBe(0);
  });

  it('flattens tables past MAX_TABLE_NESTING_DEPTH into paragraphs', async () => {
    const ir = makeDoc({ sections: [section([para([control(nest(MAX_TABLE_NESTING_DEPTH + 2))])])] });
    const { doc, report } = await run(ir);
    expect(depthOf(doc.blocks[0])).toBe(MAX_TABLE_NESTING_DEPTH);
    expect(report.nestedTablesFlattened).toBe(2);
    let b: Block = doc.blocks[0];
    while (b.type === 'table') b = b.tableData!.rows[0].cells[0].blocks[0];
    expect(blockText(b)).toBe('deep');
  });
});

describe('table width and place', () => {
  // Fixtures have no page definition: the text is 624 px (46800 HU) wide.
  const TEXT = 46800;
  const at = (over: Partial<HwpObjectPosition>): HwpObjectPosition => ({
    horzRelTo: 'column', horzAlign: 'left', horzOffset: 0, vertRelTo: 'para', vertAlign: 'top', vertOffset: 0, ...over,
  });
  const sum = (block: Block) => block.tableData!.columnWidths.reduce((a, b) => a + b, 0);
  const small = (extra: Partial<HwpTable> = {}) => table([cell(0, 0, 'x', { width: 7500 })], extra);
  async function place(t: HwpTable, shape: Parameters<typeof paraShape>[0] = {}) {
    const { block } = await mapOne(t, { paraShapes: [paraShape(shape)] });
    return { width: Math.round(sum(block) * 624), left: Math.round(block.style.marginLeft) };
  }

  it('places a treat-as-char table by its paragraph', async () => {
    expect(await place(small())).toEqual({ width: 100, left: 0 });
    expect(await place(small(), { align: 'center' })).toEqual({ width: 100, left: 262 });
    expect(await place(small(), { align: 'right', marginRight: 1500 })).toEqual({ width: 100, left: 504 });
    expect(await place(small(), { marginLeft: 1500, indent: -750 })).toEqual({ width: 100, left: 20 });
  });

  it('leaves the first-line indent to the text a table comes after', async () => {
    const inlines = [text('1. words'), control(small({ height: 3000 }))];
    const { doc } = await run(
      makeDoc({ paraShapes: [paraShape({ marginLeft: 1500, indent: -750 })], sections: [section([para(inlines)])] }),
    );
    expect(Math.round(doc.blocks[1].style.marginLeft)).toBe(30);
    const spaces = [text('  '), control(small())];
    const { doc: first } = await run(
      makeDoc({ paraShapes: [paraShape({ marginLeft: 1500, indent: 750 })], sections: [section([para(spaces)])] }),
    );
    const block = first.blocks.find((b) => b.type === 'table')!;
    // On the first line, after two spaces of half an em.
    expect(Math.round(block.style.marginLeft)).toBe(43);
  });

  it('is pushed by the spaces before it on its line', async () => {
    const left = async (inlines: HwpInline[], align: HwpParaShape['align'] = 'left', rest: Partial<HwpDocument> = {}) => {
      const { doc } = await run(makeDoc({ ...rest, paraShapes: [paraShape({ align })], sections: [section([para(inlines)])] }));
      return Math.round(doc.blocks.find((b) => b.type === 'table')!.style.marginLeft);
    };
    // Ten spaces of a 10 pt face are 66.7 px.
    const spaces = text(' '.repeat(10));
    expect(await left([control(small())])).toBe(0);
    expect(await left([spaces, control(small())])).toBe(67);
    expect(await left([control(small()), spaces])).toBe(0);
    // 글꼴에 어울리는 빈칸 takes the font's own: 0.333 em in 바탕.
    const batang = Array.from({ length: 7 }, () => [{ name: '바탕' }]) as HwpDocument['fontFaces'];
    const charShapes = [{ ...defaultCharShape(), useFontSpace: true }];
    expect(await left([spaces, control(small())], 'left', { charShapes, fontFaces: batang })).toBe(44);
    // Fixed-width ones are half as wide, and leave no line of their own either.
    const fixed = text('\u2007'.repeat(10));
    expect(await left([fixed, control(small())])).toBe(33);
    const { doc } = await run(makeDoc({ sections: [section([para([fixed, control(small())]), para([text('end')])])] }));
    expect(doc.blocks.map((b) => b.type)).toEqual(['table', 'paragraph']);
    // Centred with the table they push it half as far; the right edge stays.
    expect(await left([spaces, control(small())], 'center') - await left([control(small())], 'center')).toBe(33);
    expect(await left([spaces, control(small())], 'right')).toBe(await left([control(small())], 'right'));
    // A floating table is not on the line.
    expect(await left([spaces, control(small({ placement: 'floating', position: at({}) }))])).toBe(0);
  });

  it('keeps the paragraphs of a one-line cell on one line', async () => {
    const table = small();
    table.cells[0].oneLine = true;
    const { doc } = await run(makeDoc({ sections: [section([para([control(table)])])] }));
    const cells = doc.blocks.find((b) => b.type === 'table')!.tableData!.rows.flatMap((r) => r.cells);
    expect(cells[0].blocks.every((b) => b.style.oneLine)).toBe(true);
  });

  it('keeps the outer margins clear', async () => {
    const outerMargin: HwpTable['outerMargin'] = [300, 150, 0, 0];
    expect(await place(small({ outerMargin }))).toEqual({ width: 100, left: 4 });
    expect(await place(small({ outerMargin }), { align: 'center' })).toEqual({ width: 100, left: 263 });
    expect(await place(small({ outerMargin }), { align: 'right' })).toEqual({ width: 100, left: 522 });
    const floating = small({ outerMargin, placement: 'floating', position: at({ horzOffset: 750 }) });
    expect(await place(floating)).toEqual({ width: 100, left: 14 });
  });

  it('places a floating table by its own position', async () => {
    const floating = (over: Partial<HwpObjectPosition>) => small({ placement: 'floating', position: at(over) });
    expect(await place(floating({ horzOffset: 15000 }), { align: 'right' })).toEqual({ width: 100, left: 200 });
    expect(await place(floating({ horzAlign: 'right', horzOffset: 750 }))).toEqual({ width: 100, left: 514 });
    expect(await place(floating({ horzAlign: 'center' }))).toEqual({ width: 100, left: 262 });
    expect(await place(floating({ horzRelTo: 'para' }), { marginLeft: 1500 })).toEqual({ width: 100, left: 20 });
    // The default left page margin is 96 px.
    expect(await place(floating({ horzRelTo: 'paper', horzOffset: 9000 }))).toEqual({ width: 100, left: 24 });
    expect(await place(floating({ horzOffset: 90000 }))).toEqual({ width: 100, left: 524 });
  });

  it('lets a table wider than the text run into the right margin, not past the paper', async () => {
    const wide = (width: number) => table([cell(0, 0, 'a', { width: TEXT }), cell(0, 1, 'b', { width })]);
    for (const align of ['left', 'center'] as const) {
      expect(await place(wide(3000), { align })).toEqual({ width: 664, left: 0 });
      expect(await place(wide(TEXT), { align })).toEqual({ width: 720, left: 0 });
    }
  });

  it('fits a table wider than its cell into it', async () => {
    const inner = para([control(table([cell(0, 0, 'x', { width: TEXT })]))]);
    const outer = table([
      cell(0, 0, '', { width: TEXT / 2, padding: [0, 0, 0, 0], paragraphs: [inner] }), cell(0, 1, 'b', { width: TEXT / 2 })]);
    const { block } = await mapOne(outer);
    expect(sum(block.tableData!.rows[0].cells[0].blocks[0])).toBeCloseTo(1);
  });

  it('fills the text with a table that records no widths', async () => {
    expect(await place(table([cell(0, 0, 'a', { width: 0 }), cell(0, 1, 'b', { width: 0 })]))).toEqual({ width: 624, left: 0 });
  });

  it('measures a nested table against the inside of its cell', async () => {
    const inner = para([control(small({ placement: 'floating', position: at({ horzOffset: 15000 }) }))]);
    const outer = table([
      cell(0, 0, '', { width: TEXT / 2, padding: [750, 750, 0, 0], paragraphs: [inner] }),
      cell(0, 1, 'b', { width: TEXT / 2 }),
    ]);
    const { block } = await mapOne(outer);
    const nested = block.tableData!.rows[0].cells[0].blocks[0];
    // 312 px cell less 10 px on each side.
    expect(sum(nested) * 292).toBeCloseTo(100, 1);
    // The offset leaves 92 px: the table moves in to stay in the cell.
    expect(nested.style.marginLeft).toBeCloseTo(192, 1);
  });

  it('puts a floating table that hangs below the first line after the text', async () => {
    const order = async (vertOffset: number) => {
      const t = small({ placement: 'floating', position: at({ vertOffset }) });
      const ir = makeDoc({ sections: [section([para([control(t), text('clause')]), para([text('next')])])] });
      const { doc } = await run(ir);
      return doc.blocks.map((b) => (b.type === 'table' ? 'T' : blockText(b)));
    };
    expect(await order(2055)).toEqual(['clause', 'T', 'next']);
    expect(await order(300)).toEqual(['T', 'clause', 'next']);
  });

  it('adds no empty paragraph for a hanging table that stands alone', async () => {
    const t = small({ placement: 'floating', position: at({ vertOffset: 5000 }) });
    const { doc } = await run(makeDoc({ sections: [section([para([control(t)])])] }));
    expect(doc.blocks[0].type).toBe('table');
  });
});

describe('room above and below a table', () => {
  const boxed = (extra: Partial<HwpTable> = {}) => table([cell(0, 0, 'x')], { outerMargin: [0, 0, 150, 300], ...extra });
  const shapes = { paraShapes: [paraShape({ lineSpacing: 160, spacingBefore: 75, spacingAfter: 225 })] };
  const room = ({ style }: Block) => [style.marginTop, style.marginBottom, style.authoredMarginTop, style.authoredMarginBottom];

  it('is its outer margins and the spacing of the paragraph it is a line of', async () => {
    const { block } = await mapOne(boxed(), shapes);
    // 2 + 1 px above; 4 px, 60 % of a 10 pt line and 3 px below.
    expect(room(block)).toEqual([3, 15, true, true]);
  });

  it('is its outer margins only for a floating table, or one in a line of text', async () => {
    const floating = await mapOne(boxed({ placement: 'floating' }), shapes);
    expect(room(floating.block)).toEqual([2, 4, true, true]);
    const { doc } = await run(makeDoc({ sections: [section([para([control(boxed({ height: 3000 })), text('text')])])], ...shapes }));
    expect(room(doc.blocks[0])).toEqual([2, 12, true, true]);
  });

  it('has the spacing of a paragraph of two tables once', async () => {
    const { doc } = await run(makeDoc({ sections: [section([para([control(boxed()), control(boxed())])])], ...shapes }));
    expect(doc.blocks.slice(0, 2).map(room)).toEqual([[3, 12, true, true], [2, 15, true, true]]);
  });

  it('has no line for a break beside the table, which ends the line there', async () => {
    const kinds = async (inlines: HwpInline[]) => {
      const { doc } = await run(makeDoc({
        charShapes: [charShape({ height: 1000 }), charShape({ height: 2000 })],
        sections: [section([para(inlines, { charShapeId: 0, markCharShapeId: 1 }), para([text('end')])])], ...shapes,
      }));
      return doc.blocks.map((b) => (b.type === 'table' ? 'T' : blockText(b) || b.inlines[0].style.fontSize));
    };
    const br: HwpInline = { kind: 'lineBreak' };
    // The mark is alone on the line after it.
    expect(await kinds([control(boxed()), br])).toEqual(['T', 20, 'end']);
    expect(await kinds([control(boxed({ height: 3000 })), br, text('text')])).toEqual(['T', 'text', 'end']);
    expect(await kinds([text('text'), br, control(boxed({ height: 3000 }))])).toEqual(['text', 'T', 'end']);
  });

  it('has no line gap at the end of a cell', async () => {
    const outer = table([{ ...cell(0, 0, ''), paragraphs: [para([control(boxed())]), para([control(boxed())])] }]);
    const { block } = await mapOne(outer, shapes);
    const { blocks } = block.tableData!.rows[0].cells[0];
    expect(blocks.map(room)).toEqual([[3, 15, true, true], [3, 4, true, true]]);
    // Text after the table ends the cell instead.
    const followed = table([{ ...cell(0, 0, ''), paragraphs: [para([control(boxed()), text('text')])] }]);
    const inner = (await mapOne(followed, shapes)).block.tableData!.rows[0].cells[0].blocks;
    expect(inner.map((b) => b.type)).toEqual(['table', 'paragraph']);
    expect(room(inner[0])).toEqual([2, 12, true, true]);
    // So does an equation, which becomes text.
    const equation: HwpControl = { kind: 'equation', script: 'x', placement: 'inline' } as HwpControl;
    const math = table([{ ...cell(0, 0, ''), paragraphs: [para([control(boxed()), control(equation)])] }]);
    expect(room((await mapOne(math, shapes)).block.tableData!.rows[0].cells[0].blocks[0])).toEqual([3, 15, true, true]);
  });

  it('is less than nothing below for a pitch under the text size', async () => {
    const { block } = await mapOne(table([cell(0, 0, 'x')]), { paraShapes: [paraShape({ lineSpacing: 50 })] });
    // Half of a 10 pt line, which the next one comes up over the table.
    expect(room(block)).toEqual([0, -6.67, true, true]);
  });

  it('has the gap of the largest text of the paragraph, its mark included', async () => {
    const ir = makeDoc({
      paraShapes: [paraShape({ lineSpacing: 160 })],
      charShapes: [charShape({ height: 1000 }), charShape({ height: 2000 })],
      sections: [section([para([control(table([cell(0, 0, 'x')]))], { charShapeId: 0, markCharShapeId: 1 })])],
    });
    expect((await run(ir)).doc.blocks[0].style.marginBottom).toBe(16);
  });

  it('has a line for what stands beside a table wider than its line', async () => {
    const blockOf = async (width: number, extra: Partial<HwpTable>, before: HwpInline[] = []) => {
      const t = table([cell(0, 0, 'x', { width })], { width, ...extra });
      return room((await run(makeDoc({ sections: [section([para([...before, control(t)])])], paraShapes: [paraShape({ lineSpacing: 160 })] }))).doc.blocks[0]).slice(0, 2);
    };
    const line = 1.6 * 10 * (96 / 72);
    const wide = 60000;
    expect(await blockOf(wide, {})).toEqual([0, 8]);
    expect((await blockOf(wide, { hiddenBefore: true }))[0]).toBeCloseTo(line, 1);
    expect((await blockOf(wide, { hiddenAfter: true }))[1]).toBeCloseTo(8 + line, 1);
    expect((await blockOf(wide, {}, [text('  ')]))[0]).toBeCloseTo(line, 1);
    expect(await blockOf(7500, { hiddenBefore: true, hiddenAfter: true })).toEqual([0, 8]);
  });
});

describe('caption of a table', () => {
  const captioned = (captionSide: HwpTable['captionSide']) => table([cell(0, 0, 'x')], {
    outerMargin: [0, 0, 150, 300], captionSide, captionGap: 750, caption: [para([text('one')]), para([text('two')])],
  });
  const vertical = async (side: HwpTable['captionSide']) => {
    const ir = makeDoc({ sections: [section([para([control(captioned(side))]), para([text('next')])])], paraShapes: [paraShape({ lineSpacing: 160 })] });
    return (await run(ir)).doc.blocks.map(({ type, style, inlines }) =>
      [type === 'table' ? 'T' : inlines[0].text, style.marginTop, style.marginBottom, style.keepNext === true]);
  };

  // Lines of 10 pt have a gap of 8 px, which the last one of a caption goes without.
  it('stands above it, its gap away, and stays with it', async () => {
    expect(await vertical('top')).toEqual([
      ['one', 2, 0, true], ['two', 0, 2, true], ['T', 0, 12, false], ['next', 0, 0, false],
    ]);
  });

  it('stands below it', async () => {
    expect(await vertical('bottom')).toEqual([
      ['T', 2, 10, false], ['one', 0, 0, false], ['two', 0, 4, false], ['next', 0, 0, false],
    ]);
  });
});

describe('a cell without border and fill of its own', () => {
  it('has no lines, not those of the table nor the editor\'s', async () => {
    const line = { type: 'solid' as const, widthMm: 0.12, color: '#000000' };
    const borderFills = [{ left: line, right: line, top: line, bottom: line, fillColor: '#ffff00' }];
    const { block } = await mapOne(
      table([cell(0, 0, 'a'), cell(0, 1, 'b', { borderFillId: 0 })], { borderFillId: 0 }), { borderFills });
    const [bare, lined] = block.tableData!.rows[0].cells;
    for (const side of ['borderTop', 'borderBottom', 'borderLeft', 'borderRight'] as const) {
      expect(bare.style[side]?.style).toBe('none');
      expect(lined.style[side]?.style).toBe('solid');
    }
    expect(bare.style.backgroundColor).toBeUndefined();
  });
});

describe('spaces beside a table that is a character of its line', () => {
  const blocksOf = async (placement: HwpTable['placement'], before: string, after: string) => {
    const t = control(table([cell(0, 0, 'x')], { placement, height: 3000 }));
    const { doc } = await run(makeDoc({ sections: [section([para([text(before), t, text(after)])])] }));
    return doc.blocks.map((block) => (block.type === 'table' ? 'table' : blockText(block)));
  };

  it('are on that line, not on lines of their own', async () => {
    // The last paragraph is the one kept for the caret.
    expect(await blocksOf('inline', '    ', '  ')).toEqual(['table', '']);
  });

  it('stay with text, and beside a table that floats', async () => {
    expect(await blocksOf('inline', 'a ', '  ')).toEqual(['a ', 'table', '  ']);
    expect(await blocksOf('floating', '  ', '')).toEqual(['  ', 'table', '']);
  });
});

describe('table page breaks', () => {
  const cells = () => [cell(0, 0, 'a'), cell(1, 0, 'b')];

  it('keeps a treat-as-char table together whatever its policy', async () => {
    const { block } = await mapOne(table(cells(), { placement: 'inline', pageBreak: 'split' }));
    expect(block.tableData!.keepTogether).toBe(true);
    expect(block.tableData!.rows.some((r) => r.cantSplit)).toBe(false);
  });

  it('keeps a floating "none" table together', async () => {
    const { block } = await mapOne(table(cells(), { placement: 'floating', pageBreak: 'none' }));
    expect(block.tableData!.keepTogether).toBe(true);
  });

  it('marks every row cantSplit for a floating "cell" table', async () => {
    const { block } = await mapOne(table(cells(), { placement: 'floating', pageBreak: 'cell' }));
    expect(block.tableData!.keepTogether).toBeUndefined();
    expect(block.tableData!.rows.map((r) => r.cantSplit)).toEqual([true, true]);
  });

  it('leaves a floating "split" (or unknown) table splittable', async () => {
    for (const pageBreak of ['split', undefined] as const) {
      const { block } = await mapOne(table(cells(), { placement: 'floating', pageBreak }));
      expect(block.tableData!.keepTogether).toBeUndefined();
      expect(block.tableData!.rows.some((r) => r.cantSplit)).toBe(false);
    }
  });
});

describe('row heights only merged cells know', () => {
  /** A cell `height` high whose text ended at `bottom` in Hangul. */
  const laid = (row: number, col: number, height: number, bottom: number | undefined, rowSpan = 1) => cell(row, col, '', {
    height, rowSpan, padding: [0, 0, 75, 75], paragraphs: [{ ...para([]), laidOutBottom: bottom }],
  });
  const heights = async (cells: HwpTable['cells']) => (await mapOne(table(cells))).block.tableData!.rowHeights;

  it('gives the last row of a merged cell what the others leave of its height', async () => {
    // Row 1 has no height of its own, row 2 less than the merged cell asks for.
    expect(await heights([
      laid(0, 0, 1500, 600), laid(0, 1, 2250, 600, 2),
      laid(1, 0, 1350, 600, 2),
      laid(2, 1, 450, 150),
      laid(3, 0, 750, 600), laid(3, 1, 3000, 600, 2),
      laid(4, 0, 1500, 600),
    ])).toEqual([20, 10, 8, 10, 30]);
  });

  it('counts the rows as high as their content had made them', async () => {
    // 30 px of the 40 are the first row's text and margins.
    expect(await heights([laid(0, 0, 750, 2100), laid(0, 1, 3000, 600, 2), laid(1, 0, 600, 300)])).toEqual([10, 10]);
    expect(await heights([laid(0, 0, 750, 2400), laid(0, 1, 3000, 600, 2), laid(1, 0, 600, 300)])).toEqual([10, 8]);
  });

  it('adds no least height for a row only a merged cell covers', async () => {
    const rowHeights = await heights([cell(0, 0, 'x', { rowSpan: 2, height: 3000 })]);
    expect(rowHeights).toEqual([0.01, 40]);
  });

  it('gives no height to a row that adds none to the merged cells over it', async () => {
    // Rows 1 and 2 of one cell beside rows 2 and 3 of another: the first has all the height.
    const cells = (bottom: number | undefined) => [
      laid(0, 0, 750, 600), laid(0, 1, 750, 600),
      laid(1, 0, 750, 600, 2), laid(1, 1, 750, 600),
      laid(2, 1, 750, bottom, 2), laid(3, 0, 750, 600),
    ];
    const [, , none, last] = (await heights(cells(600)))!;
    expect(none).toBeGreaterThan(0);
    expect(none).toBeLessThan(0.1);
    expect(last).toBe(10);
    const { block } = await mapOne(table(cells(600)));
    const { layout } = computeLayout([block], stubMeasurer(7), 600);
    expect(layout.blocks[0].layoutTable!.rowHeights[2]).toBeLessThan(0.1);
    // Nor where only the cell that starts there is not known.
    expect((await heights(cells(undefined)))![2]).toBeLessThan(0.1);
  });

  it('leaves the rows alone where the file does not say, or their content decides', async () => {
    const second = laid(1, 0, 600, 300);
    expect(await heights([laid(0, 0, 750, undefined), laid(0, 1, 3000, 600, 2), second])).toEqual([10, 8]);
    expect(await heights([laid(0, 0, 750, 300), laid(0, 1, 3000, undefined, 2), second])).toEqual([10, 8]);
    expect(await heights([laid(0, 0, 750, 300), laid(0, 1, 3000, 3000, 2), second])).toEqual([10, 8]);
    // A known cell beside the one that is not does not tell the row's height.
    expect(await heights([
      laid(0, 0, 750, undefined), laid(0, 1, 750, 300), laid(0, 2, 3000, 600, 2), second, laid(1, 1, 600, 300),
    ])).toEqual([10, 8]);
    // Two paragraphs, the second back at the top: a page ended between them.
    const cut = { ...laid(0, 0, 750, 300), paragraphs: [900, 300].map((laidOutBottom) => ({ ...para([]), laidOutBottom })) };
    expect(await heights([cut, laid(0, 1, 3000, 600, 2), second])).toEqual([10, 8]);
  });
});

describe('cell metrics', () => {
  it('marks every imported table for Hangul cell layout', async () => {
    const { block } = await mapOne(table([cell(0, 0, 'a')], { rowCount: 1, colCount: 1 }));
    expect(block.tableData!.cellLayout).toBe('hwp');
  });

  it("sizes an empty spacer cell's line with its own 1 pt char shape", async () => {
    // A 665 HU spacer row whose empty paragraph carries a 1 pt char shape
    // (charShape 1) while its style says 10 pt (charShape 0).
    const spacer = cell(0, 0, '', {
      height: 665,
      paragraphs: [para([], { charShapeId: 1, paraShapeId: 1 })],
    });
    const { block } = await mapOne(table([spacer], { rowCount: 1, colCount: 1 }), {
      charShapes: [charShape({ height: 1000 }), charShape({ height: 100 })],
      paraShapes: [paraShape({}), paraShape({ lineSpacingType: 'percent', lineSpacing: 160 })],
    });
    const p = block.tableData!.rows[0].cells[0].blocks[0];
    expect(p.inlines).toEqual([{ text: '', style: expect.objectContaining({ fontSize: 1 }) }]);
    expect(p.style.marginBottom).toBe(0);
    expect(block.tableData!.rowHeights).toEqual([8.87]);
  });
});

describe('cell zones', () => {
  const none = { type: 'none' as const, widthMm: 0.1, color: '#000000' };
  const thin = { type: 'solid' as const, widthMm: 0.12, color: '#999999' };
  const thick = { type: 'solid' as const, widthMm: 0.4, color: '#bbbbbb' };
  const borderFills = [
    { left: thin, right: thin, top: thin, bottom: thin },
    { left: thick, right: thick, top: thick, bottom: none, fillColor: '#eeeeee' },
  ];
  const at = (row: number, col: number, extra = {}) => cell(row, col, '', { borderFillId: 0, ...extra });
  /** Sides of a cell the zone's thick line is on. */
  const sides = (block: Block, r: number, c: number) => {
    const { style } = block.tableData!.rows[r].cells[c];
    return (['Top', 'Right', 'Bottom', 'Left'] as const).filter((s) => style[`border${s}`]?.color === '#bbbbbb').join();
  };

  it('puts its lines around the zone, on the cells at both sides of them', async () => {
    const cells = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => at(r, c)));
    const zones = [{ startRow: 1, startCol: 1, endRow: 2, endCol: 2, borderFillId: 1 }];
    const { block } = await mapOne(table(cells, { zones }), { borderFills });
    expect([0, 1, 2].map((r) => [0, 1, 2].map((c) => sides(block, r, c)))).toEqual([
      ['', 'Bottom', 'Bottom'],
      ['Right', 'Top,Left', 'Top,Right'],
      ['Right', 'Left', 'Right'],
    ]);
    // A side without a line leaves the cells their own.
    expect(block.tableData!.rows[2].cells[1].style.borderBottom?.color).toBe('#999999');
    const fill = (r: number, c: number) => block.tableData!.rows[r].cells[c].style.backgroundColor;
    expect([fill(1, 1), fill(2, 2), fill(0, 1)]).toEqual(['#eeeeee', '#eeeeee', undefined]);
  });

  it('ends with the merged cell its last address names', async () => {
    const cells = [at(0, 0), at(0, 1), at(1, 0, { colSpan: 2, width: 14400 })];
    const zones = [{ startRow: 0, startCol: 0, endRow: 1, endCol: 0, borderFillId: 1 }];
    const { block } = await mapOne(table(cells, { zones }), { borderFills });
    expect([sides(block, 0, 0), sides(block, 0, 1), sides(block, 1, 0)]).toEqual(['Top,Left', 'Top,Right', 'Right,Left']);
  });

  it('lays a later zone over an earlier one, and both under the fill of a cell', async () => {
    const fills = [...borderFills, { ...borderFills[1], fillColor: '#cccccc' }, { ...borderFills[0], fillColor: '#123456' }];
    const zones = [1, 2].map((borderFillId) => ({ startRow: 0, startCol: 0, endRow: 0, endCol: 1, borderFillId }));
    const { block } = await mapOne(table([at(0, 0), at(0, 1, { borderFillId: 3 })], { zones }), { borderFills: fills });
    expect(block.tableData!.rows[0].cells.map((c) => c.style.backgroundColor)).toEqual(['#cccccc', '#123456']);
  });

  it('keeps the last zones when a table has too many', async () => {
    const zone = (borderFillId: number, col = 0) => ({ startRow: 0, startCol: col, endRow: 0, endCol: col, borderFillId });
    // Of 201, the first is the one to go.
    const zones = [zone(1, 1), ...Array.from({ length: 199 }, () => zone(0)), zone(1)];
    const { block } = await mapOne(table([at(0, 0), at(0, 1)], { zones }), { borderFills });
    expect(block.tableData!.rows[0].cells.map((c) => c.style.backgroundColor)).toEqual(['#eeeeee', undefined]);
  });

  it('ignores a turned range and an unknown border fill', async () => {
    const zones = [
      { startRow: 1, startCol: 1, endRow: 0, endCol: 0, borderFillId: 1 },
      { startRow: 0, startCol: 0, endRow: 0, endCol: 0, borderFillId: 9 },
    ];
    const { block } = await mapOne(table([at(0, 0), at(0, 1)], { zones }), { borderFills });
    expect(sides(block, 0, 0) + sides(block, 0, 1)).toBe('');
  });
});

describe('a floating table further down than the text of its paragraph', () => {
  const at = (vertOffset: number, inPage?: boolean) => ({
    vertRelTo: 'para', horzRelTo: 'para', vertAlign: 'top', horzAlign: 'left', vertOffset, horzOffset: 0, wrap: 'topBottom', inPage,
  }) as HwpTable['position'];
  const blocksOf = async (vertOffset: number, tops?: [own: number, next: number]) => {
    const t = control(table([cell(0, 0, 'x')], { placement: 'floating', position: at(vertOffset) }));
    const laidOut = (i: 0 | 1) => tops && { laidOut: { top: tops[i], count: 1, left: 0, width: 40000 } };
    const { doc } = await run(makeDoc({
      sections: [section([para([text('above'), t], laidOut(0)), para([], laidOut(1)), para([text('below')])])],
    }));
    return doc.blocks.map((block) => (block.type === 'table' ? 'table' : blockText(block)));
  };

  it('leaves the room above it to the empty lines that fit there', async () => {
    expect((await blocksOf(4500)).slice(0, 4)).toEqual(['above', '', 'table', 'below']);
    expect((await blocksOf(2000)).slice(0, 4)).toEqual(['above', 'table', '', 'below']);
  });

  it('goes by the lines of the file where they say the line is below', async () => {
    expect((await blocksOf(4500, [0, 1600]))[2]).toBe('table');
    expect((await blocksOf(4500, [0, 6000]))[1]).toBe('table');
  });

  it('is on the page of its line only when it may leave the text area', async () => {
    const anchorOf = async (patch: Partial<HwpTable>) => (await mapOne(table([cell(0, 0, 'x')], {
      placement: 'floating', pageBreak: 'none', position: at(0, false), ...patch,
    }))).block.tableData!.anchorHeight;
    expect(await anchorOf({})).toBeCloseTo(13.33, 1);
    expect(await anchorOf({ position: at(0, true) })).toBeUndefined();
    expect(await anchorOf({ pageBreak: 'cell' })).toBeUndefined();
    expect(await anchorOf({ placement: 'inline' })).toBeUndefined();
  });
});

describe('spaces beside a drawing that is a character of its line', () => {
  it('are on that line, not on one of their own', async () => {
    const group = control({
      kind: 'shape', shapeType: 'container', width: 9000, height: 3000, placement: 'inline',
      children: [{ kind: 'picture', binDataId: '1', width: 9000, height: 3000, placement: 'inline' }],
    });
    const { doc } = await run(makeDoc({
      binData: new Map([['1', bin(PNG_BYTES)]]), sections: [section([para([text(' '), group, text('  ')])])],
    }), { imageUploader: async () => 'u' });
    expect(doc.blocks[0].inlines.some((i) => i.style.image)).toBe(true);
    expect(doc.blocks.map(blockText).filter((t) => / /.test(t))).toEqual([]);
  });
});

describe('text of a cell in columns', () => {
  const TWO = { count: 2, gap: 750 };
  const line = (t: string, top?: number, extra: Partial<HwpParagraph> = {}) =>
    para([text(t)], { ...(top !== undefined && { laidOut: { top, count: 1, left: 0, width: 5000 }, laidOutBottom: top + 1000 }), ...extra });
  const inCell = async (paragraphs: HwpParagraph[], extra = {}) => {
    const { block, report } = await mapOne(table([cell(0, 0, '', { width: 15000, padding: [0, 0, 0, 0], paragraphs, ...extra })]));
    return { block, report, blocks: block.tableData!.rows[0].cells[0].blocks };
  };
  const texts = (block: Block) => block.tableData!.rows.map((row) => row.cells.map((c) => c.blocks.map(blockText)));

  it('puts what follows a column break in a cell beside it, without lines and with the gap between', async () => {
    const { blocks } = await inCell([line('1', undefined, { columns: TWO }), line('2'), line('3', undefined, { breakBefore: 'column' })]);
    expect(blocks).toHaveLength(1);
    expect(texts(blocks[0])).toEqual([[['1', '2'], ['3']]]);
    const [left, right] = blocks[0].tableData!.rows[0].cells;
    expect(left.style).toMatchObject({ padding: 0, paddingY: 0, borderLeft: { style: 'none' }, borderRight: { style: 'none' } });
    // 7125 + 750 of 15000 HWPUNIT; the text itself is as wide in both.
    expect(blocks[0].tableData!.columnWidths[0]).toBeCloseTo(0.525);
    expect(left.blocks.map((b) => b.style.marginRight)).toEqual([10, 10]);
    expect(right.blocks[0].style.marginRight ?? 0).toBe(0);
  });

  it('starts a column where Hangul laid a paragraph out higher than the one before', async () => {
    const { blocks } = await inCell([line('1', 0, { columns: TWO }), line('2', 1600), line('3', 3200), line('4', 0)]);
    expect(texts(blocks[0])).toEqual([[['1', '2', '3'], ['4']]]);
  });

  it('leaves out a column break that Hangul set further down the same column', async () => {
    // Item 17 of a form starts the second column, and the break is before 18.
    const { blocks } = await inCell([
      line('15', 0, { columns: TWO }), line('16', 1600), line('17', 0), line('18', 1600, { breakBefore: 'column' }), line('19', 3200),
    ]);
    expect(texts(blocks[0])).toEqual([[['15', '16'], ['17', '18', '19']]]);
  });

  it('shares the paragraphs out when the file does not say where the columns start', async () => {
    const { blocks } = await inCell(['1', '2', '3', '4', '5'].map((t, i) => line(t, undefined, i === 0 ? { columns: TWO } : {})));
    expect(texts(blocks[0])).toEqual([[['1', '2', '3'], ['4', '5']]]);
  });

  it('makes no more cells than there is text for, however many columns a file asks for', async () => {
    const columns = { count: 255, gap: 0 };
    const { blocks } = await inCell([line('1', undefined, { columns }), line('2', undefined, { breakBefore: 'column' })]);
    expect(texts(blocks[0])).toEqual([[['1'], ['2'], ['']]]);
    expect(blocks[0].tableData!.columnWidths[0]).toBeCloseTo(1 / 255);
  });

  it('starts the columns over on the next page as a row of their own table', async () => {
    const broken = { breakBefore: 'column' } as const;
    const { blocks } = await inCell([line('1', undefined, { columns: TWO }), line('2', undefined, broken), line('3', undefined, broken)]);
    expect(blocks.map(texts)).toEqual([[[['1'], ['2']]], [[['3'], ['']]]]);
  });

  it('keeps the text before and after the columns across the whole cell', async () => {
    const { blocks } = await inCell([
      line('above'), line('1', undefined, { columns: TWO }), line('2', undefined, { breakBefore: 'column' }), line('below', undefined, { columns: { count: 1, gap: 0 } }), line('end'),
    ]);
    expect(blocks.map((b) => (b.type === 'table' ? texts(b) : blockText(b)))).toEqual(['above', [[['1'], ['2']]], 'below', 'end']);
  });

  it('gives columns of different widths their share', async () => {
    const { blocks } = await inCell([
      line('1', undefined, { columns: { count: 2, gap: 0, sizes: [[8192, 8192], [16384, 0]] } }), line('2', undefined, { breakBefore: 'column' }),
    ]);
    expect(blocks[0].tableData!.columnWidths[0]).toBeCloseTo(0.5);
    expect(blocks[0].tableData!.rows[0].cells[0].blocks[0].style.marginRight).toBe(50);
  });

  it('leaves one paragraph, and one column, as they are', async () => {
    expect((await inCell([line('1', 0, { columns: TWO })])).blocks.map((b) => b.type)).toEqual(['paragraph']);
    expect((await inCell([line('1', 1600, { columns: { count: 1, gap: 0 } }), line('2', 0)])).blocks.map((b) => b.type)).toEqual(['paragraph', 'paragraph']);
  });

  it('only keeps the order where no table fits in the cell', async () => {
    let inner = table([cell(0, 0, '', { paragraphs: [line('1', 0, { columns: TWO }), line('2', 0, { breakBefore: 'column' })] })]);
    for (let i = 1; i < MAX_TABLE_NESTING_DEPTH; i++) inner = table([cell(0, 0, '', { paragraphs: [para([control(inner)])] })]);
    let { block } = await mapOne(inner);
    for (let i = 1; i < MAX_TABLE_NESTING_DEPTH; i++) [block] = block.tableData!.rows[0].cells[0].blocks;
    expect(block.tableData!.rows[0].cells[0].blocks.map(blockText)).toEqual(['1', '2']);
  });
});

describe('a table in a cell with a gap after its text', () => {
  it('keeps its width', async () => {
    const width = async (gapAfter?: number) => {
      const inner = control(table([cell(0, 0, 'x', { width: 7500 })], { width: 7500 }));
      const { block } = await mapOne(table([cell(0, 0, '', { width: 15000, padding: [0, 0, 0, 0], gapAfter, paragraphs: [para([inner])] })]));
      const { columnWidths, rows } = block.tableData!;
      return columnWidths[0] * rows[0].cells[0].blocks.find((b) => b.type === 'table')!.tableData!.columnWidths[0];
    };
    expect(await width(1500)).toBeCloseTo(await width(), 5);
  });
});

describe('tables that are characters of one line', () => {
  /** Too high to pass for a label in the text. */
  const box = (t = '', extra: Partial<HwpTable> = {}) => control(table(
    [cell(0, 0, t, { width: 1500, height: 3000, padding: [0, 0, 0, 0] })], { width: 1500, height: 3000, outerMargin: [150, 150, 150, 150], ...extra },
  ));
  const LINE = { top: 0, count: 1, left: 0, width: 37500, sizes: [[0, 3300, 600]] as [number, number, number][] };
  const mapLine = async (inlines: HwpInline[], extra: Partial<HwpParagraph> = {}, overrides = {}) => {
    const paragraphs = [para(inlines, { laidOut: LINE, ...extra }), para([text('next')])];
    const { block } = await mapOne(table([cell(0, 0, '', { width: 37500, padding: [0, 0, 0, 0], paragraphs })]), overrides);
    return block.tableData!.rows[0].cells[0].blocks;
  };
  const show = (block: Block): unknown => (block.type === 'table' ? block.tableData!.rows[0].cells.map((c) => c.blocks.map(show)) : blockText(block));

  it('stay side by side with the text between them', async () => {
    const [row, next, ...rest] = await mapLine([text('번호'), box('1'), box('2'), text(' '), text('- '), box('3')]);
    expect(rest).toEqual([]);
    expect(blockText(next)).toBe('next');
    expect(show(row)).toEqual([['번호'], [[['1']]], [[['2']]], [' - '], [[['3']]]]);
    const { rows: [{ cells }], columnWidths } = row.tableData!;
    for (const { style } of cells) expect(style).toMatchObject({ padding: 0, paddingY: 0, verticalAlign: 'bottom', borderLeft: { style: 'none' } });
    // 1500 of 37500 HWPUNIT and 150 at each side.
    expect(columnWidths[1]).toBeCloseTo(0.048);
    expect(cells[1].blocks[0].style).toMatchObject({ marginLeft: 2, marginTop: 2, marginBottom: 2 });
    // Two characters of 10 pt, on one line whatever the font.
    expect(columnWidths[0] * 500).toBeGreaterThan(2 * 13.33);
    expect(columnWidths[0] * 500).toBeLessThan(2 * 13.33 + 6);
    expect(cells[0].blocks[0].style.oneLine).toBe(true);
    // The gap below the line, which the file records.
    expect(row.style.marginBottom).toBeCloseTo(8);
  });

  it('gives the text at the end the rest of the line', async () => {
    const [row] = await mapLine([box('1'), text(' 뒤')]);
    expect(show(row)).toEqual([[[['1']]], [' 뒤']]);
    expect(row.tableData!.columnWidths.reduce((a, b) => a + b)).toBeCloseTo(1);
    expect(row.tableData!.rows[0].cells[1].blocks[0].style.oneLine).toBeUndefined();
  });

  it('has the indent and alignment of the paragraph once, for the whole row', async () => {
    const left = { paraShapes: [paraShape({ marginLeft: 750, align: 'left' })] };
    const [indented] = await mapLine([text('가'), box('1')], {}, left);
    expect(indented.style.marginLeft).toBe(10);
    expect(indented.tableData!.rows[0].cells[0].blocks[0].style.marginLeft).toBe(0);
    const [centred] = await mapLine([text('가'), box('1')], {}, { paraShapes: [paraShape({ align: 'center' })] });
    const width = centred.tableData!.columnWidths.reduce((a, b) => a + b) * 500;
    expect(centred.style.marginLeft).toBeCloseTo((500 - width) / 2, 0);
  });

  it('keeps blanks between two tables as room', async () => {
    const [row] = await mapLine([box('1'), text('  '), box('2')]);
    const { cells } = row.tableData!.rows[0];
    expect(cells).toHaveLength(2);
    expect(cells[1].blocks[0].style.marginLeft).toBeGreaterThan(5);
  });

  it('does not touch lines that are not one, or that the file does not record', async () => {
    const types = async (inlines: HwpInline[], extra: Partial<HwpParagraph> = {}) =>
      (await mapLine(inlines, extra)).slice(0, -1).map((b) => b.type);
    expect(await types([text('가'), box('1'), box('2')], { laidOut: { ...LINE, count: 2 } })).toEqual(['paragraph', 'table', 'table']);
    expect(await types([text('가'), box('1')], { laidOut: undefined })).toEqual(['paragraph', 'table']);
    expect((await mapLine([box('1')]))[0].tableData!.rows[0].cells[0].blocks[0].type).toBe('paragraph');
    expect(await types([text('가'), box('1', { width: 37500 })])).toEqual(['paragraph', 'table']);
  });

  it('loses no table of a line with more than a table has columns', async () => {
    const tiny = (i: number) => control(table([cell(0, 0, `t${i}`, { width: 100, height: 3000, padding: [0, 0, 0, 0] })], { width: 100, height: 3000 }));
    const blocks = await mapLine(Array.from({ length: 257 }, (_, i) => tiny(i)));
    expect(JSON.stringify(blocks)).toContain('t256');
  });

  it('leaves boxes that pass for a label in the text, unless one beside them is empty', async () => {
    const low = (t: string) => control(table([cell(0, 0, t, { width: 1500, height: 1500 })], { width: 1500, height: 1500 }));
    expect((await mapLine([text('가'), low('1')]))[0].type).toBe('paragraph');
    expect(show((await mapLine([text('가'), low('1'), low('')]))[0])).toEqual([['가'], [[['1']]], [[['']]]]);
  });
});

describe('a picture in a cell placed from the paper', () => {
  it('counts from the text of its cell, in a nested table too', async () => {
    const picture = control({
      kind: 'picture', binDataId: 'p', width: 1500, height: 1500, placement: 'floating',
      position: { horzRelTo: 'paper', horzAlign: 'left', horzOffset: 37500, vertRelTo: 'paper', vertAlign: 'top', vertOffset: 9000, wrap: 'front' },
    } as HwpControl);
    const none: [number, number, number, number] = [0, 0, 0, 0];
    const holding = (padding: [number, number, number, number], inner = para([text('가'), picture])) => table(
      [cell(0, 0, 'a', { width: 7500 }), cell(0, 1, '', { width: 30000, padding, paragraphs: [inner] })], { width: 37500, colCount: 2 });
    const placeOf = (blocks: Block[]): unknown => blocks.flatMap((b) => b.type === 'table'
      ? b.tableData!.rows.flatMap((r) => r.cells.map((c) => placeOf(c.blocks))).flat()
      : b.inlines.flatMap(({ style }) => (style.image?.float ? [style.image.float] : [])));
    const pictures = { binData: new Map([['p', bin(PNG_BYTES)]]) };
    const placed = async (t: HwpTable) => placeOf((await run(
      makeDoc({ sections: [section([para([control(t)])])], ...pictures }), { imageUploader: async () => 'u' },
    )).doc.blocks);
    // 500 px from the paper is 404 from its text; the cell starts 100 px into that.
    expect(await placed(holding(none))).toEqual([{ x: 304, y: 0, fromPage: true }]);
    expect(await placed(holding([750, 750, 0, 0]))).toEqual([{ x: 294, y: 0, fromPage: true }]);
    // The text of a note is mapped while that of the body still is.
    const note = control({ kind: 'footnote', paragraphs: [para([text('note')])] });
    const { doc } = await run(
      makeDoc({ sections: [section([para([control(holding(none))]), para([text('나'), note])])], ...pictures }), { imageUploader: async () => 'u' },
    );
    expect(placeOf(doc.blocks)).toEqual([{ x: 304, y: 0, fromPage: true }]);
    // Its 500 px are fitted into 400 px of cell, and so its first column is 80 px.
    const [nested] = await placed(holding(none, para([control(holding(none))]))) as { x: number }[];
    expect(nested.x).toBeCloseTo(224, 0);
  });
});
