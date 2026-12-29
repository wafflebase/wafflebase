// Border line kinds (solid / dotted / dashed / double / none) across every
// layer that stores, validates or paints a table-cell border edge.
import { describe, it, expect, vi } from 'vitest';
import type { PDFPage } from 'pdf-lib';
import {
  BORDER_LINE_STYLES,
  borderDashPattern,
  borderStrokeOffsets,
  type BorderStyle,
} from '../../src/model/types.js';
import { parseBorderStyle, treeNodeToBlock } from '../../src/model/crdt-tree.js';
import { deserializeBlocks } from '../../src/view/clipboard.js';
import { drawBorder } from '../../src/view/table-renderer.js';
import { drawEdge } from '../../src/export/pdf-table-painter.js';

const border = (style: BorderStyle['style'], width = 1): BorderStyle => ({
  width,
  color: '#808080',
  style,
});

describe('border wire format', () => {
  it.each(BORDER_LINE_STYLES)('round-trips %s through width,style,color', (style) => {
    expect(parseBorderStyle(`2,${style},rgb(1, 2, 3)`)).toEqual({
      width: 2,
      style,
      color: 'rgb(1, 2, 3)',
    });
  });

  it('reads the diagonals of a stored cell', () => {
    const read = (attributes: Record<string, string>) => treeNodeToBlock({
      type: 'block',
      attributes: { id: 't', type: 'table', cols: '1' },
      children: [{ type: 'row', children: [{ type: 'cell', attributes, children: [] }] }],
    }).tableData!.rows[0].cells[0].style;
    expect(read({ borderDiagonalDown: '2,dashed,#808080', borderDiagonalUp: '1,none,#000000' })).toMatchObject({
      borderDiagonalDown: { width: 2, style: 'dashed', color: '#808080' },
      borderDiagonalUp: { width: 1, style: 'none', color: '#000000' },
    });
    expect(read({})).not.toHaveProperty('borderDiagonalDown');
  });

  it('degrades an unknown kind to solid so the edge still renders', () => {
    expect(parseBorderStyle('1,groove,#000')?.style).toBe('solid');
  });
});

describe('clipboard sanitizer', () => {
  function pastedStyle(cellStyle: unknown) {
    const [block] = deserializeBlocks(JSON.stringify({
      version: 1,
      blocks: [{
        type: 'table',
        inlines: [],
        tableData: {
          columnWidths: [1],
          rows: [{ cells: [{
            blocks: [{ type: 'paragraph', inlines: [{ text: 'x', style: {} }] }],
            style: cellStyle,
          }] }],
        },
      }],
    }));
    return block.tableData!.rows[0].cells[0].style;
  }
  const pastedBorder = (style: unknown) =>
    pastedStyle({ borderTop: { width: 1, color: '#000000', style } }).borderTop;

  it.each(['dotted', 'dashed', 'double'] as const)('keeps a pasted %s border', (style) => {
    expect(pastedBorder(style)?.style).toBe(style);
  });

  it('keeps diagonals under the same checks', () => {
    const style = pastedStyle({
      borderDiagonalDown: { width: 2, color: '#808080', style: 'dashed' },
      borderDiagonalUp: { width: 'x', style: 'groove' },
    });
    expect(style.borderDiagonalDown).toEqual({ width: 2, color: '#808080', style: 'dashed' });
    expect(style.borderDiagonalUp).toEqual({ width: 1, color: '#000000', style: 'solid' });
    expect(pastedStyle({})).not.toHaveProperty('borderDiagonalDown');
  });

  it('replaces an unknown kind with the default', () => {
    expect(pastedBorder('groove')?.style).toBe('solid');
  });
});

describe('dash geometry', () => {
  it('is continuous for solid and double', () => {
    expect(borderDashPattern(border('solid'))).toEqual([]);
    expect(borderDashPattern(border('double'))).toEqual([]);
  });

  it('gives dotted shorter segments than dashed', () => {
    const dot = borderDashPattern(border('dotted'));
    const dash = borderDashPattern(border('dashed'));
    expect(dot).toHaveLength(2);
    expect(dash).toHaveLength(2);
    expect(dot[0]).toBeLessThan(dash[0]);
  });

  it('never shrinks segments below one unit for a hairline', () => {
    expect(borderDashPattern(border('dotted', 0.45))[0]).toBe(1);
    expect(borderDashPattern(border('dotted', 3))[0]).toBe(3);
  });

  it('splits double into two strokes either side of the edge', () => {
    expect(borderStrokeOffsets(border('solid'))).toEqual([0]);
    const [a, b] = borderStrokeOffsets(border('double', 1));
    expect(a).toBe(-b);
    // Two 1px lines with a 1px gap: centers 2px apart.
    expect(b - a).toBe(2);
  });
});

function recordingCtx() {
  const calls: unknown[][] = [];
  const rec = (name: string) => vi.fn((...args: unknown[]) => { calls.push([name, ...args]); });
  const ctx = {
    strokeStyle: '',
    lineWidth: 0,
    save: rec('save'),
    restore: rec('restore'),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    setLineDash: rec('setLineDash'),
    stroke: rec('stroke'),
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

describe('canvas drawBorder', () => {
  it('sets a dash pattern for dotted and resets it with restore', () => {
    const { ctx, calls } = recordingCtx();
    drawBorder(ctx, border('dotted'), 0, 0, 10, 0);
    expect(calls).toContainEqual(['setLineDash', [1, 1.5]]);
    expect(calls[0][0]).toBe('save');
    expect(calls[calls.length - 1][0]).toBe('restore');
  });

  it('draws a solid edge with an empty dash', () => {
    const { ctx, calls } = recordingCtx();
    drawBorder(ctx, border('solid'), 0, 0, 10, 0);
    expect(calls).toContainEqual(['setLineDash', []]);
    expect(calls.filter((c) => c[0] === 'moveTo')).toHaveLength(1);
  });

  it('draws double as two parallel lines', () => {
    const { ctx, calls } = recordingCtx();
    drawBorder(ctx, border('double'), 0, 5, 10, 5);
    const moves = calls.filter((c) => c[0] === 'moveTo');
    expect(moves).toEqual([['moveTo', 0, 4], ['moveTo', 0, 6]]);
  });

  it('draws nothing for none', () => {
    const { ctx, calls } = recordingCtx();
    drawBorder(ctx, border('none'), 0, 0, 10, 0);
    expect(calls).toHaveLength(0);
  });
});

describe('PDF drawEdge', () => {
  function lines(b: BorderStyle) {
    const drawLine = vi.fn();
    drawEdge({ drawLine } as unknown as PDFPage, b, 0, 0, 96, 0, 792);
    return drawLine.mock.calls.map((c) => c[0]);
  }

  it('passes the dash pattern in points', () => {
    const [opts] = lines(border('dashed'));
    expect(opts.dashArray).toEqual([3, 1.5]);
  });

  it('omits dashArray for solid', () => {
    const [opts] = lines(border('solid'));
    expect(opts.dashArray).toBeUndefined();
  });

  it('draws double as two lines', () => {
    const calls = lines(border('double'));
    expect(calls).toHaveLength(2);
    expect(calls[0].start.y).not.toBe(calls[1].start.y);
  });
});
