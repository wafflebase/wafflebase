import type { FormDefinition, FormQuestion } from '@wafflebase/core/forms';
import {
  createSpreadsheetDocument,
  createWorksheetCellKey,
  type SpreadsheetDocument,
} from '@wafflebase/sheets';
import {
  APPLIED_RETENTION_MS,
  FormMaterializerService,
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
  answers: Record<string, string>;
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
    return ws.rowOrder.map(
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
      answers: { qname: `R${seq}` },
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
      },
      formPublication: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ formId: FORM, definition: DEFINITION }]),
      },
      formSubmission: {
        findMany: jest.fn(() => Promise.resolve(pending())),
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
    };
    const yorkie = {
      withDocument: jest.fn((_id: string, cb: (d: typeof doc) => unknown) =>
        Promise.resolve(cb(doc)),
      ),
    };
    service = new FormMaterializerService(prisma as never, yorkie as never);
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
      answers: { qname: 'R4' },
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
});
