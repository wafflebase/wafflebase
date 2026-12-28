import { describe, it, expect } from 'vitest';
import type { HwpControl, HwpTable, HwpParagraph } from '../../../src/import/hwp/ir.js';
import { deriveColumnWidths, mapBorder, mapBorderKind } from '../../../src/import/hwp/map-table.js';
import { MAX_TABLE_NESTING_DEPTH } from '../../../src/model/table-nesting.js';
import type { Block } from '../../../src/model/types.js';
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

  it('normalizes column widths to fractions and keeps row heights', async () => {
    const { block } = await mapOne(
      table([cell(0, 0, 'a', { width: 7200, height: 3600 }), cell(0, 1, 'b', { width: 21600, height: 1800 })], {
        rowCount: 1,
        colCount: 2,
      }),
    );
    expect(block.tableData!.columnWidths).toEqual([0.25, 0.75]);
    expect(block.tableData!.rowHeights).toEqual([48]);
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
