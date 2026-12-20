import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import yorkie, { Document as YorkieDocument } from '@yorkie-js/sdk';
import { createSpreadsheetDocument } from '@wafflebase/sheets';
import type { SpreadsheetDocument } from '@wafflebase/sheets';
import { ApiV1WorksheetRulesController } from './worksheet-rules.controller';
import { ApiV1WorksheetStylesController } from './worksheet-styles.controller';

const WS = 'ws-1';
const DOC = 'doc-1';
const CF = {
  id: 'r1',
  ranges: [
    [
      { r: 0, c: 0 },
      { r: 0, c: 0 },
    ],
  ],
  op: 'isEmpty',
  style: { b: true },
};

describe('ApiV1WorksheetRulesController', () => {
  let controller: ApiV1WorksheetRulesController;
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
    controller = new ApiV1WorksheetRulesController(
      { withDocument } as never,
      documentService as never,
    );
  });

  const ws = () => root.sheets['tab-1'] as Record<string, unknown>;

  it('setConditionalFormats stores the normalized rules', async () => {
    const res = await controller.setConditionalFormats(WS, DOC, 'tab-1', {
      rules: [CF],
    });
    expect(res.rules).toHaveLength(1);
    expect(ws().conditionalFormats).toHaveLength(1);
  });

  it('getConditionalFormats returns the stored rules', async () => {
    await controller.setConditionalFormats(WS, DOC, 'tab-1', { rules: [CF] });
    const res = await controller.getConditionalFormats(WS, DOC, 'tab-1');
    expect(res.rules[0]).toMatchObject({ id: 'r1', op: 'isEmpty' });
  });

  it('rejects an invalid rule with 400 before opening the doc', async () => {
    await expect(
      controller.setConditionalFormats(WS, DOC, 'tab-1', {
        rules: [{ ...CF, op: 'nope' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(withDocument).not.toHaveBeenCalled();
  });

  it('rejects worksheet rules on a non-sheet document', async () => {
    documentService.getDocumentOrThrow.mockResolvedValue({
      id: DOC,
      workspaceId: WS,
      type: 'doc',
    });
    await expect(
      controller.setDataValidations(WS, DOC, 'tab-1', { rules: [] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(withDocument).not.toHaveBeenCalled();
  });

  describe('addConditionalFormat', () => {
    it('appends one rule after the stored ones', async () => {
      await controller.setConditionalFormats(WS, DOC, 'tab-1', { rules: [CF] });
      const res = await controller.addConditionalFormat(WS, DOC, 'tab-1', {
        rule: { ...CF, id: 'r2', op: 'greaterThan', value: '10' },
      });
      expect(res.rule).toMatchObject({ id: 'r2', op: 'greaterThan' });
      const stored = ws().conditionalFormats as Array<{ id: string }>;
      expect(stored.map((r) => r.id)).toEqual(['r1', 'r2']);
    });

    it('adds the first rule to a tab with none', async () => {
      await controller.addConditionalFormat(WS, DOC, 'tab-1', { rule: CF });
      expect(ws().conditionalFormats).toHaveLength(1);
    });

    it('refuses a duplicate id with 409', async () => {
      await controller.setConditionalFormats(WS, DOC, 'tab-1', { rules: [CF] });
      await expect(
        controller.addConditionalFormat(WS, DOC, 'tab-1', { rule: CF }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(ws().conditionalFormats).toHaveLength(1);
    });

    it('rejects a null or non-object rule with 400, not a crash', async () => {
      for (const rule of [null, 'x', 7, ['a']]) {
        await expect(
          controller.addConditionalFormat(WS, DOC, 'tab-1', { rule }),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
          controller.setConditionalFormats(WS, DOC, 'tab-1', { rules: [rule] }),
        ).rejects.toBeInstanceOf(BadRequestException);
        await expect(
          controller.setDataValidations(WS, DOC, 'tab-1', { rules: [rule] }),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(withDocument).not.toHaveBeenCalled();
    });

    it('rejects an invalid or missing rule before opening the doc', async () => {
      await expect(
        controller.addConditionalFormat(WS, DOC, 'tab-1', {
          rule: { ...CF, op: 'nope' },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        controller.addConditionalFormat(WS, DOC, 'tab-1', {}),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(withDocument).not.toHaveBeenCalled();
    });

    it('answers 404 for an unknown tab', async () => {
      await expect(
        controller.addConditionalFormat(WS, DOC, 'nope', { rule: CF }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});

/**
 * The appends push onto Yorkie arrays rather than reassigning them. A plain
 * object root cannot show that a push of a nested rule or patch survives the
 * CRDT round trip; an offline `yorkie.Document` can.
 */
describe('array appends over a real Yorkie document', () => {
  let doc: YorkieDocument<SpreadsheetDocument>;
  const services = () => {
    const withDocument = jest.fn(
      (_id: string, cb: (d: typeof doc) => unknown) => Promise.resolve(cb(doc)),
    );
    const documentService = {
      getDocumentOrThrow: jest
        .fn()
        .mockResolvedValue({ id: DOC, workspaceId: WS, type: 'sheet' }),
    };
    return [{ withDocument }, documentService] as never[];
  };

  beforeEach(() => {
    doc = new yorkie.Document<SpreadsheetDocument>(
      `sheet-append-test-${Date.now()}-${Math.random()}`,
    );
    doc.update((root) => {
      const initial = createSpreadsheetDocument();
      root.tabs = initial.tabs;
      root.tabOrder = initial.tabOrder;
      root.sheets = initial.sheets;
    });
  });

  it('appends conditional formats and reads them back', async () => {
    const [y, d] = services();
    const controller = new ApiV1WorksheetRulesController(y, d);
    await controller.addConditionalFormat(WS, DOC, 'tab-1', { rule: CF });
    await controller.addConditionalFormat(WS, DOC, 'tab-1', {
      rule: { ...CF, id: 'r2', op: 'greaterThan', value: '5' },
    });
    await expect(
      controller.addConditionalFormat(WS, DOC, 'tab-1', { rule: CF }),
    ).rejects.toBeInstanceOf(ConflictException);
    const res = await controller.getConditionalFormats(WS, DOC, 'tab-1');
    expect(JSON.parse(JSON.stringify(res.rules))).toMatchObject([
      { id: 'r1', op: 'isEmpty' },
      { id: 'r2', op: 'greaterThan', value: '5' },
    ]);
  });

  it('appends range-style patches and reads them back', async () => {
    const [y, d] = services();
    const controller = new ApiV1WorksheetStylesController(y, d);
    const patch = (c: number, style: Record<string, unknown>) => ({
      range: [
        { r: 1, c },
        { r: 1, c },
      ],
      style,
    });
    await controller.addRangeStyles(WS, DOC, 'tab-1', {
      rangeStyles: [patch(1, { b: true })],
    });
    await controller.addRangeStyles(WS, DOC, 'tab-1', {
      rangeStyles: [patch(2, { bg: '#ffeeaa' }), patch(3, { bt: true })],
    });
    const res = await controller.getRangeStyles(WS, DOC, 'tab-1');
    expect(res.rangeStyles.map((p) => p.style)).toEqual([
      { b: true },
      { bg: '#ffeeaa' },
      { bt: true },
    ]);
  });

  it('compacts shadowed patches in place, never replacing the array', async () => {
    const [y, d] = services();
    const controller = new ApiV1WorksheetStylesController(y, d);
    const patch = (c: number, style: Record<string, unknown>) => ({
      range: [
        { r: 1, c },
        { r: 1, c },
      ],
      style,
    });
    await controller.addRangeStyles(WS, DOC, 'tab-1', {
      rangeStyles: [patch(1, { b: true }), patch(2, { i: true })],
    });
    type Layer = { getID(): { toIDString(): string } };
    const layer = () =>
      (
        doc.getRoot().sheets['tab-1'] as unknown as {
          rangeStyles: Layer & unknown[];
        }
      ).rangeStyles;
    const id = layer().getID().toIDString();

    for (let i = 0; i < 4; i++) {
      await controller.addRangeStyles(WS, DOC, 'tab-1', {
        rangeStyles: [patch(1, { b: false })],
      });
    }

    // Per-element deletes and pushes on the same CRDT array: a concurrent
    // client's edits to other entries merge instead of being overwritten by
    // a reassigned array.
    expect(layer().getID().toIDString()).toBe(id);
    const res = await controller.getRangeStyles(WS, DOC, 'tab-1');
    expect(res.rangeStyles.map((p) => p.style)).toEqual([
      { i: true },
      { b: false },
    ]);
  });
});
