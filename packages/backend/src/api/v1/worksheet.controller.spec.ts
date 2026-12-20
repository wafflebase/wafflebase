import { BadRequestException, ConflictException } from '@nestjs/common';
import { createSpreadsheetDocument } from '@wafflebase/sheets';
import type { SpreadsheetDocument } from '@wafflebase/sheets';
import { ApiV1WorksheetController } from './worksheet.controller';

const WS = 'ws-1';
const DOC = 'doc-1';

describe('ApiV1WorksheetController', () => {
  let controller: ApiV1WorksheetController;
  let root: SpreadsheetDocument;
  let withDocument: jest.Mock;
  let documentService: { getDocumentOrThrow: jest.Mock };

  beforeEach(() => {
    root = createSpreadsheetDocument();
    const doc = {
      getRoot: () => root,
      update: (fn: (r: SpreadsheetDocument) => void) => fn(root),
    };
    withDocument = jest.fn((_id: string, cb: (d: typeof doc) => unknown) =>
      Promise.resolve(cb(doc)),
    );
    documentService = {
      getDocumentOrThrow: jest
        .fn()
        .mockResolvedValue({ id: DOC, workspaceId: WS, type: 'sheet' }),
    };
    controller = new ApiV1WorksheetController(
      { withDocument } as never,
      documentService as never,
    );
  });

  const ws = () => root.sheets['tab-1'] as Record<string, unknown>;

  it('setFreeze writes frozenRows/frozenCols', async () => {
    const r = await controller.setFreeze(WS, DOC, 'tab-1', {
      rows: 1,
      cols: 2,
    });
    expect(r).toEqual({ rows: 1, cols: 2 });
    expect(ws().frozenRows).toBe(1);
    expect(ws().frozenCols).toBe(2);
  });

  it('getFreeze returns defaults on a fresh tab', async () => {
    expect(await controller.getFreeze(WS, DOC, 'tab-1')).toEqual({
      rows: 0,
      cols: 0,
    });
  });

  it('setHidden writes hidden rows/columns', async () => {
    await controller.setHidden(WS, DOC, 'tab-1', {
      rows: [1, 3],
      columns: [1],
    });
    expect(ws().hiddenRows).toEqual([1, 3]);
    expect(ws().hiddenColumns).toEqual([1]);
  });

  // Indices are 1-based, like the A1 refs the rest of the v1 API speaks.
  // `Sheet.loadHiddenState` keeps only `>= 1`, so a 0 that reached the CRDT
  // would be dropped on load and make every index look off by one.
  it('setHidden rejects a 0 index instead of writing one the engine drops', async () => {
    await expect(
      controller.setHidden(WS, DOC, 'tab-1', { rows: [], columns: [0] }),
    ).rejects.toThrow();
    expect(ws().hiddenColumns).toBeUndefined();
  });

  it('setMerges writes the merges map', async () => {
    await controller.setMerges(WS, DOC, 'tab-1', {
      merges: { A1: { rs: 2, cs: 2 } },
    });
    expect(ws().merges).toEqual({ A1: { rs: 2, cs: 2 } });
  });

  // A merged block that straddles a frozen boundary is not drawable — the
  // renderer paints the frozen pane and the scrolling body from a single
  // block — so the engine keeps the two apart. This surface mirrors it on
  // both writes: freezing snaps past the block, merging is refused.
  it('setFreeze snaps past a block the requested boundary would cut', async () => {
    await controller.setMerges(WS, DOC, 'tab-1', {
      merges: { A2: { rs: 3, cs: 1 } },
    });

    const r = await controller.setFreeze(WS, DOC, 'tab-1', {
      rows: 2,
      cols: 0,
    });
    expect(r).toEqual({ rows: 4, cols: 0 });
    expect(ws().frozenRows).toBe(4);
  });

  it('setMerges refuses a block that would straddle the freeze', async () => {
    await controller.setFreeze(WS, DOC, 'tab-1', { rows: 2, cols: 0 });

    await expect(
      controller.setMerges(WS, DOC, 'tab-1', {
        merges: { A2: { rs: 3, cs: 1 } },
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    // Refused before the field is replaced, so the tab keeps its own merges.
    expect(ws().merges).toEqual({});
  });

  describe('patchFreeze', () => {
    it('changes only the axis given and keeps the other', async () => {
      await controller.setFreeze(WS, DOC, 'tab-1', { rows: 0, cols: 2 });
      const r = await controller.patchFreeze(WS, DOC, 'tab-1', { rows: 1 });
      expect(r).toEqual({ rows: 1, cols: 2 });
      expect(ws().frozenRows).toBe(1);
      expect(ws().frozenCols).toBe(2);

      await controller.patchFreeze(WS, DOC, 'tab-1', { cols: 0 });
      expect(ws().frozenRows).toBe(1);
      expect(ws().frozenCols).toBe(0);
    });

    it('snaps past a merged block like PUT', async () => {
      await controller.setMerges(WS, DOC, 'tab-1', {
        merges: { A2: { rs: 3, cs: 1 } },
      });
      const r = await controller.patchFreeze(WS, DOC, 'tab-1', { rows: 2 });
      expect(r).toEqual({ rows: 4, cols: 0 });
    });

    it('rejects an empty or invalid body before opening the doc', async () => {
      for (const body of [
        {},
        { rows: -1 },
        { cols: 1.5 },
        null,
        { rows: 1e6 },
      ]) {
        await expect(
          controller.patchFreeze(WS, DOC, 'tab-1', body),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(withDocument).not.toHaveBeenCalled();
    });
  });

  it('rejects an invalid freeze before opening the doc', async () => {
    await expect(
      controller.setFreeze(WS, DOC, 'tab-1', { rows: -1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(withDocument).not.toHaveBeenCalled();
  });

  it('rejects worksheet ops on a non-sheet document', async () => {
    documentService.getDocumentOrThrow.mockResolvedValue({
      id: DOC,
      workspaceId: WS,
      type: 'doc',
    });
    await expect(
      controller.setFreeze(WS, DOC, 'tab-1', { rows: 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(withDocument).not.toHaveBeenCalled();
  });
});
