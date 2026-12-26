import { describe, expect, it, vi } from 'vitest';
import { toSref } from '../../src/model/core/coordinates';
import { MergeSpan, Range, Ref } from '../../src/model/core/types';
import { worksheetAxes } from '../../src/model/workbook/axis-index';
import { createWorksheet } from '../../src/model/workbook/worksheet-document';
import { Overlay } from '../../src/view/overlay';

type MergeData = {
  anchors: Map<string, MergeSpan>;
  coverToAnchor: Map<string, string>;
};

const resolveAutofillSelectionRange = (
  Overlay.prototype as unknown as {
    resolveAutofillSelectionRange(
      range: Range | undefined,
      activeCell: Ref,
      mergeData?: MergeData,
    ): Range;
  }
).resolveAutofillSelectionRange;

describe('Overlay autofill handle range', () => {
  it('keeps explicit selection range unchanged', () => {
    const range: Range = [
      { r: 2, c: 2 },
      { r: 4, c: 5 },
    ];

    const result = resolveAutofillSelectionRange.call({}, range, { r: 2, c: 2 });

    expect(result).toEqual(range);
  });

  it('uses active cell when there is no merge metadata', () => {
    const activeCell = { r: 3, c: 4 };

    const result = resolveAutofillSelectionRange.call({}, undefined, activeCell);

    expect(result).toEqual([activeCell, activeCell]);
  });

  it('expands to merged bounds when active cell is a merge anchor', () => {
    const anchor = { r: 2, c: 3 };
    const span: MergeSpan = { rs: 2, cs: 3 };
    const mergeData: MergeData = {
      anchors: new Map([[toSref(anchor), span]]),
      coverToAnchor: new Map(),
    };

    const result = resolveAutofillSelectionRange.call(
      {},
      undefined,
      anchor,
      mergeData,
    );

    expect(result).toEqual([anchor, { r: 3, c: 5 }]);
  });

  it('maps covered merged cells to the merge anchor bounds', () => {
    const anchor = { r: 5, c: 2 };
    const covered = { r: 6, c: 3 };
    const span: MergeSpan = { rs: 3, cs: 2 };
    const anchorSref = toSref(anchor);
    const mergeData: MergeData = {
      anchors: new Map([[anchorSref, span]]),
      coverToAnchor: new Map([[toSref(covered), anchorSref]]),
    };

    const result = resolveAutofillSelectionRange.call(
      {},
      undefined,
      covered,
      mergeData,
    );

    expect(result).toEqual([anchor, { r: 7, c: 3 }]);
  });
});

describe('Overlay peer cursors', () => {
  it('places a peer cursor and range far down a sparse axis', () => {
    const cells: Ref[] = [];
    const ranges: Range[] = [];
    const { rows, cols } = worksheetAxes(
      createWorksheet({ axisVersion: 2, rowAxis: ['rnew@4'] }),
    );
    const activeCell = { rowId: 'r_999998', colId: 'c_2' };
    (
      Overlay.prototype as unknown as {
        renderPeerCursorsSimple(...args: unknown[]): void;
      }
    ).renderPeerCursorsSimple.call(
      {
        toCellRect: (ref: Ref) => {
          cells.push(ref);
          return { left: 0, top: 0, width: 10, height: 10 };
        },
        renderPeerRangeBackground: (_: unknown, range: Range) =>
          ranges.push(range),
        renderPeerLabel: () => {},
      },
      { strokeRect: () => {} },
      { left: 0, top: 0, width: 100, height: 100 },
      [
        {
          clientID: 'peer',
          presence: {
            selection: {
              activeCell,
              ranges: [
                {
                  startRowId: 'r_999998',
                  startColId: 'c_2',
                  endRowId: 'r_999999',
                  endColId: 'c_3',
                },
              ],
            },
          },
        },
      ],
      { left: 0, top: 0 },
      undefined,
      undefined,
      undefined,
      undefined,
      rows,
      cols,
      { rows: 1_000_000, columns: 18_278 },
    );

    expect(cells).toEqual([{ r: 999_999, c: 2 }]);
    expect(ranges).toEqual([
      [
        { r: 999_999, c: 2 },
        { r: 1_000_000, c: 3 },
      ],
    ]);
  });
});

describe('Overlay resize grip', () => {
  const draw = (extra: object) => {
    const ctx = {
      beginPath: vi.fn(),
      rect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      ...extra,
    };
    const { renderResizeGrip } = Overlay.prototype as unknown as {
      renderResizeGrip(ctx: object, grip: object): void;
    };
    renderResizeGrip.call({ getThemeColor: () => '#000' }, ctx, {
      axis: 'column',
      x: 100,
      y: 20,
    });
    return ctx;
  };

  it('is rounded', () => {
    const roundRect = vi.fn();
    const ctx = draw({ roundRect });
    expect(roundRect).toHaveBeenCalledWith(97, 11.5, 6, 17, 3);
    expect(ctx.rect).not.toHaveBeenCalled();
  });

  // Safari before 16.4. A throw would lose the whole overlay.
  it('is square where the canvas has no roundRect', () => {
    const ctx = draw({});
    expect(ctx.rect).toHaveBeenCalledWith(97, 11.5, 6, 17);
    expect(ctx.fill).toHaveBeenCalled();
  });
});
