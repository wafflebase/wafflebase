import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import yorkie, { Document as YorkieDocument } from '@yorkie-js/sdk';
import {
  createSpreadsheetDocument,
  createWorksheet,
  getWorksheetCell,
  parseRef,
  writeWorksheetCell,
  storedAxisOrder,
} from '@wafflebase/sheets';
import type { SpreadsheetDocument } from '@wafflebase/sheets';
import { ApiV1WorksheetStructureController } from './worksheet-structure.controller';
import { MaxAxisEntries } from '../../yorkie/worksheet-structure';

const WS = 'ws-1';
const DOC = 'doc-1';
const TAB = 'tab-1';

/**
 * Row/column edits run against a real (offline) `yorkie.Document`, not a plain
 * object: `doc.update` alone builds the CRDT and hands the engine the same
 * proxies production sees, which is the only place the axis-order splices and
 * the cell-key rewrites can be shown to work.
 */
describe('ApiV1WorksheetStructureController row/column edits', () => {
  let controller: ApiV1WorksheetStructureController;
  let doc: YorkieDocument<SpreadsheetDocument>;
  let documentService: { getDocumentOrThrow: jest.Mock };
  let withDocument: jest.Mock;

  const seed = (cells: Record<string, string>) => {
    doc.update((root) => {
      for (const [ref, value] of Object.entries(cells)) {
        writeWorksheetCell(root.sheets[TAB], parseRef(ref), { v: value });
      }
    });
  };

  const read = (ref: string) =>
    getWorksheetCell(doc.getRoot().sheets[TAB], parseRef(ref))?.v;

  beforeEach(() => {
    doc = new yorkie.Document<SpreadsheetDocument>(
      `sheet-structure-test-${process.hrtime.bigint()}`,
    );
    doc.update((root) => {
      const initial = createSpreadsheetDocument();
      root.tabs = initial.tabs;
      root.tabOrder = initial.tabOrder;
      root.sheets = initial.sheets;
    });
    withDocument = jest.fn((_id: string, cb: (d: typeof doc) => unknown) =>
      Promise.resolve(cb(doc)),
    );
    documentService = {
      getDocumentOrThrow: jest
        .fn()
        .mockResolvedValue({ id: DOC, workspaceId: WS, type: 'sheet' }),
    };
    controller = new ApiV1WorksheetStructureController(
      { withDocument } as never,
      documentService as never,
    );
  });

  it('insert pushes rows at and below the index down', async () => {
    seed({ A1: 'one', A2: 'two' });

    const res = await controller.insertAxis(WS, DOC, TAB, {
      axis: 'row',
      index: 2,
      count: 1,
    });

    expect(res).toEqual({ axis: 'row', index: 2, count: 1 });
    expect(read('A1')).toBe('one');
    expect(read('A2')).toBeUndefined();
    expect(read('A3')).toBe('two');
  });

  it('insert shifts a formula that points below the insertion', async () => {
    doc.update((root) => {
      writeWorksheetCell(root.sheets[TAB], parseRef('B1'), { f: '=A2' });
    });

    await controller.insertAxis(WS, DOC, TAB, {
      axis: 'row',
      index: 2,
      count: 1,
    });

    expect(getWorksheetCell(doc.getRoot().sheets[TAB], parseRef('B1'))?.f).toBe(
      '=A3',
    );
  });

  it('delete removes the rows and pulls the rest up', async () => {
    seed({ A1: 'one', A2: 'two', A3: 'three' });

    const res = await controller.deleteAxis(WS, DOC, TAB, {
      axis: 'row',
      index: 2,
      count: 1,
    });

    // The engine's negative-count convention is internal: the response echoes
    // the request the caller actually sent.
    expect(res).toEqual({ axis: 'row', index: 2, count: 1 });
    expect(read('A1')).toBe('one');
    expect(read('A2')).toBe('three');
    expect(read('A3')).toBeUndefined();
  });

  it('insert and delete work on columns too', async () => {
    seed({ A1: 'a', B1: 'b' });

    await controller.insertAxis(WS, DOC, TAB, {
      axis: 'column',
      index: 1,
      count: 1,
    });
    expect(read('A1')).toBeUndefined();
    expect(read('B1')).toBe('a');
    expect(read('C1')).toBe('b');

    await controller.deleteAxis(WS, DOC, TAB, {
      axis: 'column',
      index: 1,
      count: 1,
    });
    expect(read('A1')).toBe('a');
    expect(read('B1')).toBe('b');
  });

  it('move relocates a row block', async () => {
    seed({ A1: 'one', A2: 'two', A3: 'three' });

    const res = await controller.moveAxis(WS, DOC, TAB, {
      axis: 'row',
      srcIndex: 3,
      count: 1,
      dstIndex: 1,
    });

    expect(res).toEqual({ axis: 'row', srcIndex: 3, count: 1, dstIndex: 1 });
    expect(read('A1')).toBe('three');
    expect(read('A2')).toBe('one');
    expect(read('A3')).toBe('two');
  });

  it('rejects an invalid request before opening the document', async () => {
    await expect(
      controller.insertAxis(WS, DOC, TAB, { axis: 'row', index: 0, count: 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.deleteAxis(WS, DOC, TAB, { axis: 'row', index: 1, count: 0 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.moveAxis(WS, DOC, TAB, {
        axis: 'row',
        srcIndex: 2,
        count: 3,
        dstIndex: 3,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(withDocument).not.toHaveBeenCalled();
  });

  it('rejects row/column edits on a non-sheet document', async () => {
    documentService.getDocumentOrThrow.mockResolvedValue({
      id: DOC,
      workspaceId: WS,
      type: 'doc',
    });
    for (const call of [
      () =>
        controller.insertAxis(WS, DOC, TAB, {
          axis: 'row',
          index: 1,
          count: 1,
        }),
      () =>
        controller.deleteAxis(WS, DOC, TAB, {
          axis: 'row',
          index: 1,
          count: 1,
        }),
      () =>
        controller.moveAxis(WS, DOC, TAB, {
          axis: 'row',
          srcIndex: 2,
          count: 1,
          dstIndex: 1,
        }),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(withDocument).not.toHaveBeenCalled();
  });

  it('rejects a structural edit against an unknown tab', async () => {
    for (const call of [
      () =>
        controller.insertAxis(WS, DOC, 'no-such-tab', {
          axis: 'row',
          index: 1,
          count: 1,
        }),
      () =>
        controller.deleteAxis(WS, DOC, 'no-such-tab', {
          axis: 'row',
          index: 1,
          count: 1,
        }),
      () =>
        controller.moveAxis(WS, DOC, 'no-such-tab', {
          axis: 'row',
          srcIndex: 2,
          count: 1,
          dstIndex: 1,
        }),
    ]) {
      await expect(call()).rejects.toBeInstanceOf(NotFoundException);
    }
  });

  // `root.sheets` is a Yorkie proxy whose get trap answers these with a
  // *function* — truthy — so a bare `if (!worksheet)` accepted them and handed
  // the engine a function to splice `rowOrder` on: a 500, not a 404.
  // `__proto__` and `constructor` are here because they are truthy on a plain
  // object, which is the fixture the clear-range spec uses.
  it.each([
    'toString',
    'toJSON',
    'toJS',
    'toJSForTest',
    'getID',
    '__proto__',
    'constructor',
  ])('rejects the proxy magic key %s as a tab id', async (tabId) => {
    await expect(
      controller.insertAxis(WS, DOC, tabId, {
        axis: 'row',
        index: 1,
        count: 1,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storedAxisOrder(doc.getRoot().sheets[TAB], 'row')!.length).toBe(0);
  });

  it('refuses a structural edit on a pivot-output tab', async () => {
    // `Sheet.insertRows` and friends open with `if (this.pivotDefinition)
    // return;` — the rows here are regenerated from the definition.
    doc.update((root) => {
      root.sheets[TAB].pivotTable = {
        id: 'p1',
        sourceTabId: TAB,
        sourceRange: 'A1:B4',
        rowFields: [],
        columnFields: [],
        valueFields: [],
        filterFields: [],
        showTotals: { rows: true, columns: true },
      };
    });

    await expect(
      controller.insertAxis(WS, DOC, TAB, { axis: 'row', index: 1, count: 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a structural edit on a non-sheet tab', async () => {
    // A datasource tab's grid is re-materialized from its query on refresh, so
    // a shift written here would be silently discarded.
    doc.update((root) => {
      root.tabs[TAB].type = 'datasource';
    });

    await expect(
      controller.insertAxis(WS, DOC, TAB, { axis: 'row', index: 1, count: 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('resource bounds', () => {
    // Without the bound this test does not fail — it hangs the suite for
    // minutes. `ensureAxisLength` back-fills the whole axis before the insert,
    // so a one-row insert at row 1,000,000 materializes 999,999 CRDT entries
    // synchronously inside `doc.update`, and the axis-id space (36^4) runs out
    // on the way.
    it('rejects an insert at a far index instead of materializing the axis', async () => {
      seed({ A1: 'one' });

      await expect(
        controller.insertAxis(WS, DOC, TAB, {
          axis: 'row',
          index: 1000000,
          count: 1,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      // The throw happens before the first mutation, so the update rolls back.
      expect(storedAxisOrder(doc.getRoot().sheets[TAB], 'row')!.length).toBe(1);
      expect(read('A1')).toBe('one');
    });

    it('rejects an insert of more than MaxAxisEntries at once', async () => {
      await expect(
        controller.insertAxis(WS, DOC, TAB, {
          axis: 'row',
          index: 1,
          count: MaxAxisEntries + 1,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(storedAxisOrder(doc.getRoot().sheets[TAB], 'row')!.length).toBe(0);
    });

    it('allows an insert of exactly MaxAxisEntries', async () => {
      await controller.insertAxis(WS, DOC, TAB, {
        axis: 'row',
        index: 1,
        count: MaxAxisEntries,
      });
      expect(storedAxisOrder(doc.getRoot().sheets[TAB], 'row')!.length).toBe(MaxAxisEntries);
    });

    it('bounds repeated inserts cumulatively', async () => {
      // Each request is legal in isolation. Columns make the grid bound cheap
      // to reach: two 10,000-column inserts would leave 20,000 > 18,278.
      await controller.insertAxis(WS, DOC, TAB, {
        axis: 'column',
        index: 1,
        count: 10000,
      });
      expect(storedAxisOrder(doc.getRoot().sheets[TAB], 'column')!.length).toBe(10000);

      await expect(
        controller.insertAxis(WS, DOC, TAB, {
          axis: 'column',
          index: 1,
          count: 10000,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(storedAxisOrder(doc.getRoot().sheets[TAB], 'column')!.length).toBe(10000);
    });

    it('rejects a move whose source lies far past the axis', async () => {
      seed({ A1: 'one', A2: 'two' });

      await expect(
        controller.moveAxis(WS, DOC, TAB, {
          axis: 'row',
          srcIndex: 999999,
          count: 1,
          dstIndex: 1,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(read('A1')).toBe('one');
    });

    it('does not bound a delete by the growth cap', async () => {
      seed({ A1: 'one', A2: 'two', A3: 'three' });

      await controller.deleteAxis(WS, DOC, TAB, {
        axis: 'row',
        index: 1,
        count: 1000000,
      });

      expect(read('A1')).toBeUndefined();
      expect(read('A2')).toBeUndefined();
      expect(read('A3')).toBeUndefined();
    });
  });

  describe('parity with the editor', () => {
    it('refuses a move that would split a merged range', async () => {
      // A1:A3 merged; moving row 2 out would leave a merge over rows that were
      // never merged. `Sheet.moveCells` abandons the whole operation here.
      seed({ A1: 'one', A2: 'two', A3: 'three' });
      doc.update((root) => {
        root.sheets[TAB].merges = { A1: { rs: 3, cs: 1 } };
      });

      await expect(
        controller.moveAxis(WS, DOC, TAB, {
          axis: 'row',
          srcIndex: 2,
          count: 1,
          dstIndex: 5,
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(read('A2')).toBe('two');
      expect(doc.getRoot().sheets[TAB].merges?.A1).toEqual({ rs: 3, cs: 1 });
    });

    it('refuses a move that would park a merged block across the freeze', async () => {
      // A5:A6 moved to before row 2 lands at A2:A3, across a boundary frozen
      // at row 2 — the state the renderer cannot paint and `Sheet.moveCells`
      // refuses with `merge-move-frozen`.
      seed({ A5: 'five', A6: 'six' });
      doc.update((root) => {
        const ws = root.sheets[TAB];
        ws.frozenRows = 2;
        ws.merges = { A5: { rs: 2, cs: 1 } };
      });

      await expect(
        controller.moveAxis(WS, DOC, TAB, {
          axis: 'row',
          srcIndex: 5,
          count: 2,
          dstIndex: 2,
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(read('A5')).toBe('five');
      expect(doc.getRoot().sheets[TAB].merges?.A5).toEqual({ rs: 2, cs: 1 });
    });

    it('allows a move that keeps a merged block on one side of the freeze', async () => {
      seed({ A5: 'five', A6: 'six' });
      doc.update((root) => {
        const ws = root.sheets[TAB];
        ws.frozenRows = 2;
        ws.merges = { A5: { rs: 2, cs: 1 } };
      });

      await expect(
        controller.moveAxis(WS, DOC, TAB, {
          axis: 'row',
          srcIndex: 5,
          count: 2,
          dstIndex: 8,
        }),
      ).resolves.toBeDefined();
      expect(doc.getRoot().sheets[TAB].merges?.A6).toEqual({ rs: 2, cs: 1 });
    });

    it('allows a move elsewhere when a block already straddles the freeze', async () => {
      // A1:A4 already crosses a boundary frozen at row 2 — freely creatable
      // before this invariant existed. Moving row 8, which the block never
      // touches, leaves it exactly where it was, so refusing here would refuse
      // every reorder on the document permanently. `Sheet.moveCells` allows it.
      seed({ A8: 'eight' });
      doc.update((root) => {
        const ws = root.sheets[TAB];
        ws.frozenRows = 2;
        ws.merges = { A1: { rs: 4, cs: 1 } };
      });

      await expect(
        controller.moveAxis(WS, DOC, TAB, {
          axis: 'row',
          srcIndex: 8,
          count: 1,
          dstIndex: 10,
        }),
      ).resolves.toBeDefined();
      expect(doc.getRoot().sheets[TAB].merges?.A1).toEqual({ rs: 4, cs: 1 });
    });

    it('allows a move that carries a whole merged block', async () => {
      seed({ A1: 'one', A2: 'two', A3: 'three' });
      doc.update((root) => {
        root.sheets[TAB].merges = { A1: { rs: 2, cs: 1 } };
      });

      await expect(
        controller.moveAxis(WS, DOC, TAB, {
          axis: 'row',
          srcIndex: 1,
          count: 2,
          dstIndex: 4,
        }),
      ).resolves.toBeDefined();
    });

    it('shifts the filter range, hidden rows and freeze pane', async () => {
      // All five are keyed by index rather than by axis id, so unlike cells
      // they do not survive a shift on their own.
      doc.update((root) => {
        const ws = root.sheets[TAB];
        ws.filter = {
          startRow: 3,
          endRow: 20,
          startCol: 1,
          endCol: 4,
          columns: {},
          hiddenRows: [5],
        };
        ws.hiddenRows = [7];
        ws.frozenRows = 2;
      });

      await controller.insertAxis(WS, DOC, TAB, {
        axis: 'row',
        index: 1,
        count: 2,
      });

      // A Yorkie array proxy does not deep-compare, so spread it first.
      const ws = doc.getRoot().sheets[TAB];
      expect(ws.filter?.startRow).toBe(5);
      expect(ws.filter?.endRow).toBe(22);
      expect([...(ws.filter?.hiddenRows ?? [])]).toEqual([7]);
      expect([...(ws.hiddenRows ?? [])]).toEqual([9]);
      expect(ws.frozenRows).toBe(4);
    });

    it('shrinks the freeze pane when rows inside it are deleted', async () => {
      doc.update((root) => {
        root.sheets[TAB].frozenRows = 3;
      });

      await controller.deleteAxis(WS, DOC, TAB, {
        axis: 'row',
        index: 1,
        count: 2,
      });

      expect(doc.getRoot().sheets[TAB].frozenRows).toBe(1);
    });

    it('snaps the freeze past a block an insert leaves straddling it', async () => {
      // The boundary and the merge map move independently: the insert pushes
      // the line from 3 to 4 and A3:A5 down to A4:A6, which still straddles it.
      // `Sheet.shiftCells` snaps in exactly this case, and without the same
      // snap here insert/delete would be the one remaining door into a merged
      // block across a freeze — the state `PUT merges`, `PUT freeze` and
      // `POST move` all refuse to create.
      doc.update((root) => {
        const ws = root.sheets[TAB];
        ws.frozenRows = 3;
        ws.merges = { A3: { rs: 3, cs: 1 } };
      });

      await controller.insertAxis(WS, DOC, TAB, {
        axis: 'row',
        index: 1,
        count: 1,
      });

      const ws = doc.getRoot().sheets[TAB];
      expect(ws.merges?.A4).toEqual({ rs: 3, cs: 1 });
      expect(ws.frozenRows).toBe(6);
    });

    it('snaps the freeze past a block a delete leaves straddling it', async () => {
      // Deleting column A shrinks the frozen band to 1 and pulls B1:D1 to
      // A1:C1, whose right edge is still past the boundary.
      doc.update((root) => {
        const ws = root.sheets[TAB];
        ws.frozenCols = 2;
        ws.merges = { B1: { rs: 1, cs: 3 } };
      });

      await controller.deleteAxis(WS, DOC, TAB, {
        axis: 'column',
        index: 1,
        count: 1,
      });

      const ws = doc.getRoot().sheets[TAB];
      expect(ws.merges?.A1).toEqual({ rs: 1, cs: 3 });
      expect(ws.frozenCols).toBe(3);
    });

    it('leaves the freeze alone when no block straddles it', async () => {
      // The snap only ever grows the boundary past a block it cuts; an insert
      // that leaves every block on one side must not move it further.
      doc.update((root) => {
        const ws = root.sheets[TAB];
        ws.frozenRows = 2;
        ws.merges = { A5: { rs: 2, cs: 1 } };
      });

      await controller.insertAxis(WS, DOC, TAB, {
        axis: 'row',
        index: 4,
        count: 1,
      });

      const ws = doc.getRoot().sheets[TAB];
      expect(ws.merges?.A6).toEqual({ rs: 2, cs: 1 });
      expect(ws.frozenRows).toBe(2);
    });

    it('clears cached formula values it cannot recalculate', async () => {
      // The calculator needs a live `Sheet` and is async; this runs inside a
      // synchronous `doc.update`. `null` beats a number that no longer matches
      // the formula next to it.
      doc.update((root) => {
        writeWorksheetCell(root.sheets[TAB], parseRef('B1'), {
          f: '=A2',
          v: '42',
        });
      });

      await controller.insertAxis(WS, DOC, TAB, {
        axis: 'row',
        index: 2,
        count: 1,
      });

      const cell = getWorksheetCell(doc.getRoot().sheets[TAB], parseRef('B1'));
      expect(cell?.f).toBe('=A3');
      expect(cell?.v).toBeUndefined();
    });
  });

  describe('cross-tab ranges', () => {
    const seedSecondTab = () => {
      doc.update((root) => {
        const second = createSpreadsheetDocument({
          tabId: 'tab-2',
          tabName: 'Sheet2',
        });
        root.tabs['tab-2'] = second.tabs['tab-2'];
        root.tabOrder.push('tab-2');
        root.sheets['tab-2'] = second.sheets['tab-2'];
        root.sheets['tab-2'].charts = {
          c1: {
            id: 'c1',
            type: 'bar',
            sourceTabId: TAB,
            sourceRange: 'A2:B4',
            anchor: 'A1',
            offsetX: 0,
            offsetY: 0,
            width: 320,
            height: 200,
          },
        };
      });
    };

    it("repoints another tab's chart range on insert", async () => {
      seedSecondTab();

      await controller.insertAxis(WS, DOC, TAB, {
        axis: 'row',
        index: 1,
        count: 1,
      });

      expect(doc.getRoot().sheets['tab-2'].charts!.c1.sourceRange).toBe(
        'A3:B5',
      );
    });

    it("repoints another tab's chart range on move", async () => {
      seedSecondTab();

      await controller.moveAxis(WS, DOC, TAB, {
        axis: 'row',
        srcIndex: 2,
        count: 1,
        dstIndex: 6,
      });

      expect(doc.getRoot().sheets['tab-2'].charts!.c1.sourceRange).not.toBe(
        'A2:B4',
      );
    });
  });

  /** `axisVersion: 2`; see docs/design/sheets/sparse-axis.md. */
  describe('on a sparse worksheet', () => {
    const ws = () => doc.getRoot().sheets[TAB];

    beforeEach(() => {
      doc.update((root) => {
        root.sheets[TAB] = createWorksheet({ axisVersion: 2 });
      });
    });

    it('inserts far down, storing only the new rows', async () => {
      seed({ A999990: 'above', A999991: 'below', B1: 'top' });
      doc.update((root) => {
        writeWorksheetCell(root.sheets[TAB], parseRef('C1'), {
          v: 'stale',
          f: '=A999991',
        });
      });
      await controller.insertAxis(WS, DOC, TAB, {
        axis: 'row',
        index: 999991,
        count: 2,
      });
      expect(ws().rowAxis).toHaveLength(2);
      expect(read('A999990')).toBe('above');
      expect(read('A999991')).toBeUndefined();
      expect(read('A999993')).toBe('below');
      expect(read('B1')).toBe('top');
      expect(getWorksheetCell(ws(), parseRef('C1'))).toEqual({ f: '=A999993' });
    });

    it('refuses an insert that pushes data off the grid', async () => {
      seed({ A1000000: 'last' });
      const insert = (index: number, count: number) =>
        controller.insertAxis(WS, DOC, TAB, { axis: 'row', index, count });
      await expect(insert(5, 1)).rejects.toBeInstanceOf(BadRequestException);
      expect(read('A1000000')).toBe('last');

      await controller.deleteAxis(WS, DOC, TAB, {
        axis: 'row',
        index: 1,
        count: 2,
      });
      await insert(5, 2);
      expect(read('A1000000')).toBe('last');
    });

    it('refuses more inserted columns than the grid has', async () => {
      doc.update((root) => {
        const order = root.sheets[TAB].colAxis!;
        for (let n = 1; n <= 18277; n++) order.push(`cx${n}`);
      });
      const insert = (count: number) =>
        controller.insertAxis(WS, DOC, TAB, { axis: 'column', index: 1, count });
      await expect(insert(2)).rejects.toBeInstanceOf(BadRequestException);
      const move = (count: number) =>
        controller.moveAxis(WS, DOC, TAB, {
          axis: 'column',
          srcIndex: 5,
          count,
          dstIndex: 1,
        });
      await expect(move(2)).rejects.toBeInstanceOf(BadRequestException);
      await insert(1);
    });

    it('refuses a delete once the order holds too many removals', async () => {
      doc.update((root) => {
        root.sheets[TAB].rowAxis = Array.from(
          { length: 100000 },
          (_, n) => `-${n + 1}-${n + 1}`,
        );
      });
      await expect(
        controller.deleteAxis(WS, DOC, TAB, { axis: 'row', index: 1, count: 1 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('does not take listed rows for removals', async () => {
      seed({ A1: 'first' });
      doc.update((root) => {
        root.sheets[TAB].rowAxis = Array.from({ length: 100000 }, (_, n) => `rx${n}`);
      });
      await controller.deleteAxis(WS, DOC, TAB, { axis: 'row', index: 5, count: 1 });
      expect(ws().rowAxis).toHaveLength(99999);
    });

    it('does not take stored column removals for columns', async () => {
      seed({ A1: 'first' });
      doc.update((root) => {
        const order = root.sheets[TAB].colAxis!;
        for (let n = 1; n <= 18278; n++) order.push(`-${n + 9}-${n + 9}`);
      });
      await controller.insertAxis(WS, DOC, TAB, {
        axis: 'column',
        index: 1,
        count: 1,
      });
      expect(read('B1')).toBe('first');
    });

    it('deletes far down, storing one removal', async () => {
      seed({ A999990: 'above', A999991: 'gone', A999995: 'below' });
      await controller.deleteAxis(WS, DOC, TAB, {
        axis: 'row',
        index: 999991,
        count: 3,
      });
      expect(Array.from(ws().rowAxis!)).toEqual(['-999991-999993']);
      expect(read('A999990')).toBe('above');
      expect(read('A999992')).toBe('below');
      expect(Object.keys(ws().cells)).toHaveLength(2);
    });

    it('moves a far row to the top, storing only that row', async () => {
      seed({ A1: 'first', A1000000: 'last' });
      await controller.moveAxis(WS, DOC, TAB, {
        axis: 'row',
        srcIndex: 1000000,
        count: 1,
        dstIndex: 1,
      });
      expect([...ws().rowAxis!]).toEqual(['r_1000000']);
      expect(read('A1')).toBe('last');
      expect(read('A2')).toBe('first');
    });

    it('clears a far range', async () => {
      seed({ A1: 'keep', A999999: 'x', B1000000: 'y' });
      await expect(
        controller.clearRange(WS, DOC, TAB, { range: 'A999999:B1000000' }),
      ).resolves.toEqual({ cleared: 2 });
      expect(Object.keys(ws().cells)).toEqual(['r_1|c_1']);
    });

    // Each inserted or moved row is stored, so `count` is still capped.
    it('caps the rows one insert or move may store', async () => {
      const count = MaxAxisEntries + 1;
      await expect(
        controller.insertAxis(WS, DOC, TAB, { axis: 'row', index: 1, count }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        controller.moveAxis(WS, DOC, TAB, {
          axis: 'row',
          srcIndex: 1,
          count,
          dstIndex: 500000,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(ws().rowAxis).toHaveLength(0);
    });
  });
});
