import { describe, expect, it } from 'vitest';
import { Worksheet } from '../../src/view/worksheet';
import { DimensionIndex } from '../../src/model/worksheet/dimensions';
import {
  DefaultCellHeight,
  NoFreeze,
  RowHeaderWidth,
} from '../../src/view/layout';
import type { Ref } from '../../src/model/core/types';

/**
 * Pointer hit tests under grid zoom. Mouse events carry CSS (screen) px,
 * while the headers, the dimension indexes and the selection rect live in
 * unzoomed sheet px; every hit test has to divide the pointer by the zoom
 * first, as `toRefFromMouse` and `isInsideGrid` already do. Before, at 200%
 * the 46px column header was a header only in its top 23px, and the resize
 * edge, fill handle and selection edge answered at half their drawn place.
 */

type Proto = Record<string, (...args: never[]) => unknown>;
const proto = Worksheet.prototype as unknown as Proto;
const METHODS = [
  'detectResizeEdge',
  'detectAutofillHandle',
  'detectCellEdge',
  'detectHiddenIndicator',
  'hitTestButtonX',
  'hitTestButtonY',
  'toColFromMouse',
  'toRowFromMouse',
  'toRefFromMouse',
  'headerHitTest',
  'getAutofillSelectionRect',
  'isInsideGrid',
  'headerZoneAt',
] as const;

const ColWidth = 100;
const RowHeight = 20;

function makeSheet(zoom: number, selection: Ref = { r: 2, c: 2 }) {
  const ctx: Record<string, unknown> = {
    zoom,
    scroll: { left: 0, top: 0 },
    freezeState: NoFreeze,
    rowDim: new DimensionIndex(RowHeight),
    colDim: new DimensionIndex(ColWidth),
    viewport: { left: 100, top: 50, width: 800, height: 600 },
    readOnly: false,
    hideAutofillHandle: false,
    viewRange: [{ r: 1, c: 1 }, { r: 20, c: 8 }],
    isAutofillHandleHiddenByFreeze: () => false,
    sheet: {
      getSelectionType: () => 'cell',
      getRangeOrActiveCell: () => [selection, selection],
      getUserHiddenRows: () => new Set<number>(),
      getHiddenColumns: () => new Set<number>(),
    },
  };
  for (const name of METHODS) ctx[name] = proto[name].bind(ctx);
  return ctx as Record<(typeof METHODS)[number], (...args: number[]) => unknown>;
}

/** Sheet px → the CSS px a mouse event reports at `zoom`. */
const screen = (zoom: number, x: number, y: number) => [x * zoom, y * zoom];

describe.each([1, 2, 0.5])('hit tests at %sx zoom', (zoom) => {
  it('finds a column resize edge where it is drawn', () => {
    const ws = makeSheet(zoom);
    const [x, y] = screen(zoom, RowHeaderWidth + ColWidth, DefaultCellHeight / 2);
    expect(ws.detectResizeEdge(x, y)).toEqual({ axis: 'column', index: 1 });
  });

  it('finds a row resize edge where it is drawn', () => {
    const ws = makeSheet(zoom);
    const [x, y] = screen(zoom, RowHeaderWidth / 2, DefaultCellHeight + RowHeight);
    expect(ws.detectResizeEdge(x, y)).toEqual({ axis: 'row', index: 1 });
  });

  it('maps a header pointer to its column and row', () => {
    const ws = makeSheet(zoom);
    const [x] = screen(zoom, RowHeaderWidth + ColWidth * 1.5, 0);
    expect(ws.toColFromMouse(x)).toBe(2);
    const [, y] = screen(zoom, 0, DefaultCellHeight + RowHeight * 2.5);
    expect(ws.toRowFromMouse(y)).toBe(3);
  });

  it('answers header hits across the whole drawn header band', () => {
    const ws = makeSheet(zoom);
    // Low in the column header band, which at 2x is past the unzoomed 23px.
    const [x, y] = screen(zoom, RowHeaderWidth + ColWidth * 1.5, DefaultCellHeight - 2);
    expect(ws.headerHitTest(100 + x, 50 + y)).toEqual({ axis: 'column', index: 2 });
    const [rx, ry] = screen(zoom, RowHeaderWidth - 2, DefaultCellHeight + RowHeight * 2.5);
    expect(ws.headerHitTest(100 + rx, 50 + ry)).toEqual({ axis: 'row', index: 3 });
  });

  it('finds the fill handle at the selection corner as drawn', () => {
    const ws = makeSheet(zoom);
    const rect = ws.getAutofillSelectionRect() as {
      left: number; top: number; width: number; height: number;
    };
    const [x, y] = screen(zoom, rect.left + rect.width, rect.top + rect.height);
    expect(ws.detectAutofillHandle(x, y)).toBe(true);
  });

  it('finds the selection edge as drawn', () => {
    const ws = makeSheet(zoom);
    const rect = ws.getAutofillSelectionRect() as {
      left: number; top: number; width: number; height: number;
    };
    const [x, y] = screen(zoom, rect.left + rect.width / 2, rect.top);
    expect(ws.detectCellEdge(x, y)).toBe(true);
    const [ix, iy] = screen(zoom, rect.left + rect.width / 2, rect.top + rect.height / 2);
    expect(ws.detectCellEdge(ix, iy)).toBe(false);
  });
});
