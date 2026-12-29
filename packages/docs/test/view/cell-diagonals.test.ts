// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import type { PDFPage } from 'pdf-lib';
import { paintTableRows } from '../../src/export/pdf-table-painter.js';
import {
  createTableBlock, DEFAULT_BLOCK_STYLE, type BorderStyle, type CellStyle, type TableData,
} from '../../src/model/types.js';
import { cellDiagonals } from '../../src/view/table-geometry.js';
import { computeLayout } from '../../src/view/layout.js';
import { renderTableContent } from '../../src/view/table-renderer.js';
import { stubMeasurer } from './_stub-measurer.js';

const NONE: BorderStyle = { width: 0, color: '#000000', style: 'none' };
const LINE: BorderStyle = { width: 1, color: '#b2b2b2', style: 'solid' };
const NO_EDGES: CellStyle = {
  padding: 0, borderTop: NONE, borderBottom: NONE, borderLeft: NONE, borderRight: NONE,
};

/** 2 × 2 in 200 px, rows of 40 and 60 px; only the first cell has a style of its own. */
function lay(style: CellStyle, edit?: (data: TableData) => void) {
  const table = createTableBlock(2, 2);
  const data = table.tableData!;
  data.cellLayout = 'hwp';
  data.rowHeights = [40, 60];
  for (const row of data.rows) for (const cell of row.cells) cell.style = { ...NO_EDGES };
  data.rows[0].cells[0].style = { ...NO_EDGES, ...style };
  edit?.(data);
  table.style = { ...DEFAULT_BLOCK_STYLE };
  const { layout } = computeLayout([table], stubMeasurer(7), 200);
  return { data, table: layout.blocks[0].layoutTable! };
}

type Part = { rows?: [number, number]; extent?: { top: number; bottom: number } };
type Segment = [number, number, number, number];

function onCanvas({ data, table }: ReturnType<typeof lay>, { rows = [0, 2], extent }: Part = {}): Segment[] {
  const segments: Segment[] = [];
  let from: [number, number] = [0, 0];
  const known: Record<string, unknown> = {
    measureText: () => ({ width: 10 }),
    moveTo: (x: number, y: number) => { from = [x, y]; },
    lineTo: (x: number, y: number) => { segments.push([...from, x, y]); },
  };
  const ctx = new Proxy(known, { get: (target, key: string) => (key in target ? target[key] : () => {}) });
  renderTableContent(
    ctx as unknown as CanvasRenderingContext2D, data, table, 0, 0, 0, rows[1], rows[0],
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, [], extent,
  );
  return segments;
}

function inPdf({ data, table }: ReturnType<typeof lay>, { rows = [0, 2], extent }: Part = {}): Segment[] {
  const segments: Segment[] = [];
  const px = (pt: number) => Math.round((pt * 96) / 72 * 100) / 100 + 0; // no -0
  const page = {
    getWidth: () => 600,
    pushOperators: () => {},
    drawLine: ({ start, end }: { start: { x: number; y: number }; end: { x: number; y: number } }) => {
      segments.push([px(start.x), px(-start.y), px(end.x), px(-end.y)]);
    },
  };
  paintTableRows(page as unknown as PDFPage, data, table, 0, 0, 0, {
    renderStartRow: 0, pageStartRow: rows[0], endRowIndex: rows[1], extent,
  }, () => {});
  return segments;
}

it('has no diagonals for a cell without height', () => {
  const crossed = { borderDiagonalDown: LINE, borderDiagonalUp: LINE };
  expect(cellDiagonals(crossed, 0, 0, 100, 40)).toHaveLength(2);
  for (const height of [0, -1, NaN]) expect(cellDiagonals(crossed, 0, 0, 100, height)).toEqual([]);
});

describe.each([['canvas', onCanvas], ['PDF', inPdf]] as const)('cell diagonals (%s)', (_name, paint) => {
  it('draws each from corner to corner', () => {
    expect(paint(lay({ borderDiagonalUp: LINE }))).toEqual([[0, 40, 100, 0]]);
    expect(paint(lay({ borderDiagonalDown: LINE }))).toEqual([[0, 0, 100, 40]]);
    expect(paint(lay({ borderDiagonalUp: LINE, borderDiagonalDown: LINE }))).toHaveLength(2);
  });

  it('draws nothing when absent or none', () => {
    expect(paint(lay({}))).toEqual([]);
    expect(paint(lay({ borderDiagonalUp: NONE, borderDiagonalDown: NONE }))).toEqual([]);
  });

  it('crosses the whole of a merged cell', () => {
    const merged = lay({ borderDiagonalDown: LINE }, (data) => {
      const [[owner, right], [below, corner]] = data.rows.map((row) => row.cells);
      owner.colSpan = 2;
      owner.rowSpan = 2;
      for (const cell of [right, below, corner]) {
        cell.colSpan = 0;
        cell.style.borderDiagonalUp = LINE;
      }
    });
    expect(paint(merged)).toEqual([[0, 0, 200, 100]]);
  });

  it('crosses the part of a cell that is on the page', () => {
    const split = lay({ borderDiagonalDown: LINE });
    expect(paint(split, { rows: [0, 1], extent: { top: 0, bottom: 25 } })).toEqual([[0, 0, 100, 25]]);
    expect(paint(split, { rows: [0, 2], extent: { top: 25, bottom: 100 } })).toEqual([[0, 25, 100, 40]]);
    const merged = lay({ borderDiagonalDown: LINE }, (data) => {
      data.rows[0].cells[0].rowSpan = 2;
      data.rows[1].cells[0].colSpan = 0;
    });
    expect(paint(merged, { rows: [1, 2], extent: { top: 40, bottom: 100 } })).toEqual([[0, 40, 100, 100]]);
  });
});
