import type { FormDefinition, FormQuestion } from '@wafflebase/core/forms';
import {
  createSpreadsheetDocument,
  createWorksheetCellKey,
  type SpreadsheetDocument,
  storedAxisOrder,
} from '@wafflebase/sheets';
import {
  APPLIED_RETENTION_MS,
  BROKEN_LINK_RETRY_MS,
  FormMaterializerService,
  SUBMISSIONS_PER_BATCH,
} from './form-materializer.service';
import { createResponseTab, formTabMeta } from './form-sheet';

const FORM = 'form-1';
const SHEET = 'sheet-1';

const NAME: FormQuestion = {
  id: 'qname',
  kind: 'question',
  type: 'short',
  title: 'Name',
  required: true,
};
const DEFINITION: FormDefinition = {
  title: 'Intake',
  description: '',
  items: [NAME],
  theme: { preset: 'maple' },
  settings: {
    audience: 'link',
    oneResponsePerMember: false,
    accepting: true,
    confirmationMessage: '',
    closedMessage: '',
  },
};

type Row = {
  id: string;
  formId: string;
  seq: number;
  display: Array<{ questionId: string; title: string; value: string }>;
  submittedAt: Date;
  appliedAt: Date | null;
};

describe('FormMaterializerService', () => {
  let root: SpreadsheetDocument;
  let tabId: string;
  let rows: Row[];
  let locked: boolean;
  let updates: number;
  let tx: Record<string, unknown>;
  let prisma: Record<string, unknown>;
  let service: FormMaterializerService;

  const pending = () => rows.filter((r) => r.appliedAt === null);
  const names = () => {
    const ws = root.sheets[tabId];
    const { meta } = formTabMeta(root, tabId, FORM)!;
    return storedAxisOrder(ws, 'row')!.map(
      (r) => ws.cells[createWorksheetCellKey(r, meta.columns.qname)]?.v,
    );
  };

  beforeEach(() => {
    root = createSpreadsheetDocument();
    tabId = createResponseTab(root, FORM, [NAME]).tabId;
    rows = [1, 2, 3].map((seq) => ({
      id: `s${seq}`,
      formId: FORM,
      seq,
      display: [{ questionId: 'qname', title: 'Name', value: `R${seq}` }],
      submittedAt: new Date('2026-12-18T00:00:00Z'),
      appliedAt: null,
    }));
    locked = true;
    updates = 0;
    tx = {
      $queryRaw: jest.fn(() => Promise.resolve([{ locked }])),
      formLink: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ formId: FORM, sheetId: SHEET, tabId }]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      formPublication: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ formId: FORM, definition: DEFINITION }]),
      },
      formSubmission: {
        findMany: jest.fn(({ where }: { where: { formId: string } }) =>
          Promise.resolve(pending().filter((r) => r.formId === where.formId)),
        ),
        updateMany: jest.fn(
          ({
            where,
            data,
          }: {
            where: { id: { in: string[] } };
            data: { appliedAt: Date };
          }) => {
            let count = 0;
            for (const r of rows) {
              if (where.id.in.includes(r.id)) {
                r.appliedAt = data.appliedAt;
                count++;
              }
            }
            return Promise.resolve({ count });
          },
        ),
      },
    };
    prisma = {
      $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      formSubmission: { deleteMany: jest.fn().mockResolvedValue({ count: 4 }) },
    };
    const doc = {
      getRoot: () => root,
      update: (fn: (r: SpreadsheetDocument) => void) => {
        updates++;
        fn(root);
      },
      getDocSize: () => ({
        live: { data: 5000, meta: 700 },
        gc: { data: 20, meta: 3 },
      }),
    };
    const yorkie = {
      withDocument: jest.fn((_id: string, cb: (d: typeof doc) => unknown) =>
        Promise.resolve(cb(doc)),
      ),
    };
    service = new FormMaterializerService(prisma as never, yorkie as never);
  });

  it('records the sheet size on every link to it after an apply', async () => {
    service.now = () => new Date('2026-12-18T01:00:00Z');
    await service.materializeSheet(SHEET);
    expect(
      (tx.formLink as { updateMany: jest.Mock }).updateMany,
    ).toHaveBeenCalledWith({
      where: { sheetId: SHEET },
      data: {
        sheetBytes: 5723,
        sheetBytesAt: new Date('2026-12-18T01:00:00Z'),
      },
    });
  });

  it('records no size when nothing was written', async () => {
    rows = [];
    await service.materializeSheet(SHEET);
    expect(
      (tx.formLink as { updateMany: jest.Mock }).updateMany,
    ).not.toHaveBeenCalled();
  });

  it('writes every pending submission in one update and marks them applied', async () => {
    const result = await service.materializeSheet(SHEET);
    expect(result).toEqual({
      kind: 'applied',
      forms: { [FORM]: { lastAppliedSeq: 3, marked: 3 } },
    });
    expect(updates).toBe(1);
    expect(names()).toEqual(['Name', 'R1', 'R2', 'R3']);
    expect(pending()).toHaveLength(0);
    expect(formTabMeta(root, tabId, FORM)!.meta.lastAppliedSeq).toBe(3);
  });

  it('never duplicates rows after a crash between the sheet write and appliedAt', async () => {
    await service.materializeSheet(SHEET);
    // Simulate the crash: the sheet has the rows, the inbox lost the marks.
    for (const r of rows) r.appliedAt = null;
    rows.push({
      id: 's4',
      formId: FORM,
      seq: 4,
      display: [{ questionId: 'qname', title: 'Name', value: 'R4' }],
      submittedAt: new Date(),
      appliedAt: null,
    });
    const result = await service.materializeSheet(SHEET);
    expect(result).toEqual({
      kind: 'applied',
      forms: { [FORM]: { lastAppliedSeq: 4, marked: 4 } },
    });
    expect(names()).toEqual(['Name', 'R1', 'R2', 'R3', 'R4']);
  });

  it('syncs renamed question titles into the header on apply', async () => {
    (tx.formPublication as { findMany: jest.Mock }).findMany.mockResolvedValue([
      {
        formId: FORM,
        definition: { ...DEFINITION, items: [{ ...NAME, title: 'Full name' }] },
      },
    ]);
    await service.materializeSheet(SHEET);
    expect(names()[0]).toBe('Full name');
  });

  it('skips a sheet another replica holds', async () => {
    locked = false;
    await expect(service.materializeSheet(SHEET)).resolves.toEqual({
      kind: 'locked',
    });
    expect(updates).toBe(0);
    expect(pending()).toHaveLength(3);
  });

  it('leaves submissions pending when the linked tab is gone', async () => {
    delete root.tabs[tabId];
    await expect(service.materializeSheet(SHEET)).resolves.toEqual({
      kind: 'unbound',
    });
    expect(updates).toBe(0);
    expect(pending()).toHaveLength(3);
  });

  it('is idle with nothing pending', async () => {
    for (const r of rows) r.appliedAt = new Date();
    await expect(service.materializeSheet(SHEET)).resolves.toEqual({
      kind: 'idle',
    });
  });

  it('purges submissions applied more than 30 days ago', async () => {
    const now = new Date('2026-12-18T00:00:00Z');
    await expect(service.purgeApplied(now)).resolves.toBe(4);
    expect(
      (prisma.formSubmission as { deleteMany: jest.Mock }).deleteMany,
    ).toHaveBeenCalledWith({
      where: {
        appliedAt: { lt: new Date(now.getTime() - APPLIED_RETENTION_MS) },
      },
    });
  });

  it('reads links through the live-document filter on both sides', async () => {
    await service.materializeSheet(SHEET);
    expect(
      (tx.formLink as { findMany: jest.Mock }).findMany,
    ).toHaveBeenCalledWith({
      where: {
        sheetId: SHEET,
        sheet: { deletedAt: null },
        form: { deletedAt: null },
      },
    });
  });

  it('does not let a form whose tab is gone starve another form on the sheet', async () => {
    const OTHER = 'form-2';
    const otherTab = createResponseTab(root, OTHER, [NAME]).tabId;
    (tx.formLink as { findMany: jest.Mock }).findMany.mockResolvedValue([
      // The broken form is listed first and has more rows than one batch.
      { formId: FORM, sheetId: SHEET, tabId: 'gone' },
      { formId: OTHER, sheetId: SHEET, tabId: otherTab },
    ]);
    (tx.formPublication as { findMany: jest.Mock }).findMany.mockResolvedValue([
      { formId: FORM, definition: DEFINITION },
      { formId: OTHER, definition: DEFINITION },
    ]);
    for (let seq = 4; seq <= SUBMISSIONS_PER_BATCH + 10; seq++) {
      rows.push({
        id: `s${seq}`,
        formId: FORM,
        seq,
        display: [{ questionId: 'qname', title: 'Name', value: `R${seq}` }],
        submittedAt: new Date(),
        appliedAt: null,
      });
    }
    rows.push({
      id: 'o1',
      formId: OTHER,
      seq: 1,
      display: [{ questionId: 'qname', title: 'Name', value: 'Other' }],
      submittedAt: new Date(),
      appliedAt: null,
    });
    const result = await service.materializeSheet(SHEET);
    expect(result).toEqual({
      kind: 'applied',
      forms: { [OTHER]: { lastAppliedSeq: 1, marked: 1 } },
    });
    expect(pending().filter((r) => r.formId === FORM)).toHaveLength(
      SUBMISSIONS_PER_BATCH + 10,
    );
    expect(pending().filter((r) => r.formId === OTHER)).toHaveLength(0);
  });

  describe('runOnce and sheetsWithPending', () => {
    let linkFindMany: jest.Mock;
    let runs: string[];

    beforeEach(() => {
      linkFindMany = jest.fn();
      (prisma as { formLink?: unknown }).formLink = { findMany: linkFindMany };
      runs = [];
      jest
        .spyOn(service, 'materializeSheet')
        .mockImplementation((sheetId: string) => {
          runs.push(sheetId);
          return Promise.resolve(
            sheetId === 'broken'
              ? ({ kind: 'unbound' } as const)
              : ({ kind: 'idle' } as const),
          );
        });
    });

    it('queries live sheets of live forms with pending rows', async () => {
      linkFindMany.mockResolvedValue([]);
      await service.sheetsWithPending(new Date());
      expect(linkFindMany).toHaveBeenCalledWith({
        where: {
          sheet: { deletedAt: null },
          form: {
            deletedAt: null,
            formPublication: { submissions: { some: { appliedAt: null } } },
          },
        },
        select: { sheetId: true },
        distinct: ['sheetId'],
        orderBy: { sheetId: 'asc' },
        take: 20,
      });
    });

    it('materializes every sheet found, and backs off an unbound one in the query', async () => {
      let now = new Date('2026-12-18T00:00:00Z');
      service.now = () => now;
      linkFindMany.mockResolvedValue([
        { sheetId: 'a' },
        { sheetId: 'broken' },
        { sheetId: 'b' },
      ]);
      await service.runOnce();
      expect(runs).toEqual(['a', 'broken', 'b']);

      // Next tick: the broken sheet is excluded by the query itself, so it
      // does not use up the tick's quota.
      await service.runOnce();
      const second = linkFindMany.mock.calls[1] as [
        { where: { sheetId?: unknown } },
      ];
      expect(second[0].where.sheetId).toEqual({ notIn: ['broken'] });

      // After the backoff expires it is eligible again.
      now = new Date(now.getTime() + BROKEN_LINK_RETRY_MS + 1);
      await service.runOnce();
      const third = linkFindMany.mock.calls[2] as [
        { where: { sheetId?: unknown } },
      ];
      expect(third[0].where.sheetId).toBeUndefined();
    });

    it('keeps going when one sheet fails', async () => {
      linkFindMany.mockResolvedValue([{ sheetId: 'x' }, { sheetId: 'y' }]);
      const materialize = jest
        .spyOn(service, 'materializeSheet')
        .mockImplementationOnce(() => Promise.reject(new Error('yorkie down')));
      jest
        .spyOn(
          (service as unknown as { logger: { error: () => void } }).logger,
          'error',
        )
        .mockImplementation(() => undefined);
      await service.runOnce();
      expect(materialize).toHaveBeenCalledTimes(2);
    });
  });
});
