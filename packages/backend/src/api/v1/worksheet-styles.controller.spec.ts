import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  createSpreadsheetDocument,
  createWorksheet,
  getWorksheetCell,
  resolveWorksheetCellStyle,
  writeWorksheetCell,
} from '@wafflebase/sheets';
import type { SpreadsheetDocument, Worksheet } from '@wafflebase/sheets';
import { MAX_RANGE_STYLE_PATCHES } from '../../yorkie/worksheet-styles';
import { ApiV1WorksheetStylesController } from './worksheet-styles.controller';

const WS = 'ws-1';
const DOC = 'doc-1';
const PATCH = {
  range: [
    { r: 0, c: 0 },
    { r: 2, c: 2 },
  ],
  style: { b: true },
};

describe('ApiV1WorksheetStylesController', () => {
  let controller: ApiV1WorksheetStylesController;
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
    controller = new ApiV1WorksheetStylesController(
      { withDocument } as never,
      documentService as never,
    );
  });

  const ws = () => root.sheets['tab-1'] as Record<string, unknown>;

  it('setRangeStyles stores and getRangeStyles returns patches', async () => {
    await controller.setRangeStyles(WS, DOC, 'tab-1', { rangeStyles: [PATCH] });
    expect((ws().rangeStyles as unknown[]).length).toBe(1);
    const res = await controller.getRangeStyles(WS, DOC, 'tab-1');
    expect(res.rangeStyles[0].style).toMatchObject({ b: true });
  });

  it('setSheetStyle merges the style; null clears it', async () => {
    await controller.setSheetStyle(WS, DOC, 'tab-1', { style: { b: true } });
    expect(ws().sheetStyle).toMatchObject({ b: true });
    await controller.setSheetStyle(WS, DOC, 'tab-1', { style: { i: true } });
    expect(ws().sheetStyle).toMatchObject({ b: true, i: true });
    await controller.setSheetStyle(WS, DOC, 'tab-1', { style: null });
    expect(ws().sheetStyle).toBeUndefined();
  });

  it('rejects an invalid sheet style with 400 before opening the doc', async () => {
    await expect(
      controller.setSheetStyle(WS, DOC, 'tab-1', { style: { bogus: 1 } }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(withDocument).not.toHaveBeenCalled();
  });

  it('keeps the stored sheet style when the body omits "style"', async () => {
    await controller.setSheetStyle(WS, DOC, 'tab-1', { style: { b: true } });
    withDocument.mockClear();

    // An omitted key, a misspelled one and a body-less PUT (Express hands
    // Nest `{}`) must all be 400s that leave the stored style untouched --
    // clearing it here would be silent data loss behind a 200.
    for (const body of [{}, { styls: { i: true } }, { style: undefined }]) {
      await expect(
        controller.setSheetStyle(WS, DOC, 'tab-1', body),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(withDocument).not.toHaveBeenCalled();
    expect(ws().sheetStyle).toMatchObject({ b: true });
  });

  describe('addRangeStyles', () => {
    const second = {
      range: [
        { r: 5, c: 1 },
        { r: 5, c: 4 },
      ],
      style: { bg: '#fff2cc' },
    };

    it('appends patches after the stored ones', async () => {
      await controller.setRangeStyles(WS, DOC, 'tab-1', {
        rangeStyles: [PATCH],
      });
      const res = await controller.addRangeStyles(WS, DOC, 'tab-1', {
        rangeStyles: [second, { ...second, style: { bt: true } }],
      });
      expect(res.rangeStyles).toHaveLength(2);
      const stored = ws().rangeStyles as Array<{ style: unknown }>;
      expect(stored.map((p) => p.style)).toEqual([
        { b: true },
        { bg: '#fff2cc' },
        { bt: true },
      ]);
    });

    it('starts the layer on a tab with no range styles', async () => {
      await controller.addRangeStyles(WS, DOC, 'tab-1', {
        rangeStyles: [PATCH],
      });
      expect(ws().rangeStyles).toHaveLength(1);
    });

    it('rejects an empty, oversized or invalid batch before opening the doc', async () => {
      for (const rangeStyles of [
        [],
        Array.from({ length: 101 }, () => PATCH),
        [{ ...PATCH, style: { bogus: 1 } }],
        [{ ...PATCH, style: {} }],
      ]) {
        await expect(
          controller.addRangeStyles(WS, DOC, 'tab-1', { rangeStyles }),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(withDocument).not.toHaveBeenCalled();
    });

    it('answers 404 for an unknown tab', async () => {
      await expect(
        controller.addRangeStyles(WS, DOC, 'nope', { rangeStyles: [PATCH] }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    // Cell styles sit above range styles (`Sheet.resolveEffectiveStyle`), so
    // the editor's format-selection also rewrites the keys a populated cell
    // sets for itself (`applyStylePatchToExistingCells`). The append does too.
    it("overrides the patch's keys on cells in range that set them", async () => {
      const grid = ws() as unknown as Worksheet;
      writeWorksheetCell(
        grid,
        { r: 1, c: 1 },
        { v: 'a', s: { b: true, i: true } },
      );
      writeWorksheetCell(grid, { r: 2, c: 2 }, { v: 'b' });
      writeWorksheetCell(grid, { r: 2, c: 1 }, { v: 'c', s: { i: true } });
      writeWorksheetCell(grid, { r: 5, c: 5 }, { v: 'd', s: { b: true } });

      await controller.addRangeStyles(WS, DOC, 'tab-1', {
        rangeStyles: [{ ...PATCH, style: { b: false } }],
      });

      expect(getWorksheetCell(grid, { r: 1, c: 1 })?.s).toEqual({
        b: false,
        i: true,
      });
      // A cell without its own value for the key inherits the range style.
      expect(getWorksheetCell(grid, { r: 2, c: 2 })?.s).toBeUndefined();
      expect(getWorksheetCell(grid, { r: 2, c: 1 })?.s).toEqual({ i: true });
      // Outside the range nothing changes.
      expect(getWorksheetCell(grid, { r: 5, c: 5 })?.s).toEqual({ b: true });
      const effective = resolveWorksheetCellStyle(grid, { r: 1, c: 1 });
      expect(effective?.b).toBe(false);
    });

    it('keeps the layer the same size under repeated identical formatting', async () => {
      for (let i = 0; i < 5; i++) {
        await controller.addRangeStyles(WS, DOC, 'tab-1', {
          rangeStyles: [PATCH, second],
        });
      }
      expect(ws().rangeStyles).toEqual([PATCH, second]);
    });

    it('overrides cells in numbered rows of a sparse worksheet', async () => {
      root.sheets['tab-1'] = createWorksheet({
        axisVersion: 2,
        rowOrder: ['rnew1@2'],
        cells: {
          'rnew1|c_1': { v: 'row 3', s: { b: true } },
          'r_999999|c_1': { v: 'row 1000000', s: { b: true } },
          'r_9|c_1': { v: 'out of range', s: { b: true } },
        },
      });
      await controller.addRangeStyles(WS, DOC, 'tab-1', {
        rangeStyles: ['3', '1000000'].map((r) => ({
          range: [
            { r: Number(r), c: 1 },
            { r: Number(r), c: 1 },
          ],
          style: { b: false },
        })),
      });
      const { cells } = root.sheets['tab-1'];
      expect(cells['rnew1|c_1'].s).toEqual({ b: false });
      expect(cells['r_999999|c_1'].s).toEqual({ b: false });
      expect(cells['r_9|c_1'].s).toEqual({ b: true });
    });

    it('drops only patches whose every key the new patch overrides over their whole range', async () => {
      const inside = {
        range: [
          { r: 1, c: 1 },
          { r: 1, c: 1 },
        ],
        style: { b: false },
      };
      const extraKey = { ...inside, style: { b: false, i: true } };
      const wider = {
        range: [
          { r: 0, c: 0 },
          { r: 9, c: 9 },
        ],
        style: { b: false },
      };
      await controller.setRangeStyles(WS, DOC, 'tab-1', {
        rangeStyles: [inside, extraKey, wider],
      });
      // PATCH (rows/cols 0..2, bold) covers `inside` entirely, but not the
      // italic of `extraKey` nor the cells of `wider` outside its range.
      await controller.addRangeStyles(WS, DOC, 'tab-1', {
        rangeStyles: [PATCH],
      });
      expect(ws().rangeStyles).toEqual([extraKey, wider, PATCH]);
    });

    it('drops a new patch a later one in the same batch shadows', async () => {
      const res = await controller.addRangeStyles(WS, DOC, 'tab-1', {
        rangeStyles: [{ ...PATCH, style: { b: false } }, PATCH],
      });
      expect(res.rangeStyles).toEqual([PATCH]);
      expect(ws().rangeStyles).toEqual([PATCH]);
    });

    it('refuses to grow a layer past the cap with 409 and writes nothing', async () => {
      const full = Array.from({ length: MAX_RANGE_STYLE_PATCHES }, (_, i) => ({
        range: [
          { r: i + 1, c: 1 },
          { r: i + 1, c: 1 },
        ],
        style: { b: true },
      }));
      ws().rangeStyles = full;
      await expect(
        controller.addRangeStyles(WS, DOC, 'tab-1', {
          rangeStyles: [
            {
              range: [
                { r: 1, c: 2 },
                { r: 1, c: 2 },
              ],
              style: { i: true },
            },
          ],
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(ws().rangeStyles).toHaveLength(MAX_RANGE_STYLE_PATCHES);

      // A patch that replaces as many entries as it adds is still accepted.
      await controller.addRangeStyles(WS, DOC, 'tab-1', {
        rangeStyles: [full[0]],
      });
      expect(ws().rangeStyles).toHaveLength(MAX_RANGE_STYLE_PATCHES);
    });
  });

  it('rejects worksheet styles on a non-sheet document', async () => {
    documentService.getDocumentOrThrow.mockResolvedValue({
      id: DOC,
      workspaceId: WS,
      type: 'doc',
    });
    await expect(
      controller.getSheetStyle(WS, DOC, 'tab-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
