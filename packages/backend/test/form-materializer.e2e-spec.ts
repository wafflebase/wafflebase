import type { FormDefinition } from '@wafflebase/core/forms';
import {
  createSpreadsheetDocument,
  type SpreadsheetDocument,
} from '@wafflebase/sheets';
import { PrismaService } from 'src/database/prisma.service';
import {
  FormMaterializerService,
  type SheetRunResult,
} from 'src/form/form-materializer.service';
import { createResponseTab, formTabMeta } from 'src/form/form-sheet';
import type { YorkieService } from 'src/yorkie/yorkie.service';
import {
  createUserFactory,
  createWorkspace,
  describeDb,
  setIntegrationEnvDefaults,
} from './helpers/integration-helpers';

/**
 * The per-sheet advisory lock is what keeps two replicas from appending the
 * same submissions twice (both appends would survive the CRDT merge). Two
 * materializers on separate connection pools — standing in for two replicas
 * — run on one sheet at once; Yorkie is an in-memory root, since the point is
 * the Postgres lock. Writes only its own workspace's rows and deletes them.
 */
describeDb('FormMaterializerService advisory lock', () => {
  const SUBMISSIONS = 5;
  const DEFINITION: FormDefinition = {
    title: 'Lock',
    description: '',
    items: [
      {
        id: 'qname',
        kind: 'question',
        type: 'short',
        title: 'Name',
        required: false,
      },
    ],
    theme: { preset: 'maple' },
    settings: {
      audience: 'link',
      oneResponsePerMember: false,
      accepting: true,
      confirmationMessage: '',
      closedMessage: '',
    },
  };

  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let workspaceId: string;
  let userId: number;
  let formId: string;
  let sheetId: string;
  let tabId: string;
  let root: SpreadsheetDocument;

  beforeAll(async () => {
    setIntegrationEnvDefaults();
    prismaA = new PrismaService();
    prismaB = new PrismaService();
    await Promise.all([prismaA.$connect(), prismaB.$connect()]);

    const user = await createUserFactory(prismaA, `frm-${Date.now()}`)();
    userId = user.id;
    workspaceId = (await createWorkspace(prismaA, user.id, 'frm')).id;
    const form = await prismaA.document.create({
      data: { title: 'Lock', type: 'form', workspaceId, authorID: userId },
    });
    const sheet = await prismaA.document.create({
      data: { title: 'Lock (Responses)', type: 'sheet', workspaceId },
    });
    formId = form.id;
    sheetId = sheet.id;

    root = createSpreadsheetDocument();
    tabId = createResponseTab(root, formId, []).tabId;
    await prismaA.formPublication.create({
      data: {
        formId,
        version: 1,
        definition: DEFINITION,
        audience: 'link',
        accepting: true,
        publishedAt: new Date(),
        lastSeq: SUBMISSIONS,
      },
    });
    await prismaA.formLink.create({ data: { formId, sheetId, tabId } });
    await prismaA.formSubmission.createMany({
      data: Array.from({ length: SUBMISSIONS }, (_, i) => ({
        formId,
        seq: i + 1,
        version: 1,
        answers: { qname: `R${i + 1}` },
        display: [{ questionId: 'qname', title: 'Name', value: `R${i + 1}` }],
      })),
    });
  });

  afterAll(async () => {
    if (workspaceId) {
      // Cascades the documents, and through them the form tables.
      await prismaA.workspace.deleteMany({ where: { id: workspaceId } });
    }
    if (userId) await prismaA.user.deleteMany({ where: { id: userId } });
    await Promise.all([prismaA?.$disconnect(), prismaB?.$disconnect()]);
  });

  it('lets only one replica write a sheet at a time', async () => {
    // Replica A holds its lock inside the Yorkie write until released, so
    // replica B's attempt is guaranteed to overlap it.
    let entered!: () => void;
    const insideA = new Promise<void>((resolve) => (entered = resolve));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));

    const yorkieFor = (wait: boolean) =>
      ({
        withDocument: async (
          _id: string,
          cb: (doc: {
            getRoot: () => SpreadsheetDocument;
            update: (fn: (r: SpreadsheetDocument) => void) => void;
          }) => unknown,
        ) => {
          if (wait) {
            entered();
            await gate;
          }
          return cb({ getRoot: () => root, update: (fn) => fn(root) });
        },
      }) as unknown as YorkieService;

    const a = new FormMaterializerService(prismaA, yorkieFor(true));
    const b = new FormMaterializerService(prismaB, yorkieFor(false));

    const runA = a.materializeSheet(sheetId);
    await insideA;
    const resultB: SheetRunResult = await b.materializeSheet(sheetId);
    release();
    const resultA = await runA;

    expect(resultB).toEqual({ kind: 'locked' });
    expect(resultA).toEqual({
      kind: 'applied',
      forms: { [formId]: { lastAppliedSeq: SUBMISSIONS, marked: SUBMISSIONS } },
    });

    // Once A committed, B finds nothing left; the sheet holds each row once.
    await expect(b.materializeSheet(sheetId)).resolves.toEqual({
      kind: 'idle',
    });
    const { ws } = formTabMeta(root, tabId, formId)!;
    expect(ws.rowOrder).toHaveLength(1 + SUBMISSIONS);
    expect(
      await prismaA.formSubmission.count({
        where: { formId, appliedAt: null },
      }),
    ).toBe(0);
  });

  it('runs both replicas through runOnce without double-applying', async () => {
    await prismaA.formSubmission.createMany({
      data: [6, 7, 8].map((seq) => ({
        formId,
        seq,
        version: 1,
        answers: { qname: `R${seq}` },
        display: [{ questionId: 'qname', title: 'Name', value: `R${seq}` }],
      })),
    });
    const yorkie = {
      withDocument: async (
        _id: string,
        cb: (doc: {
          getRoot: () => SpreadsheetDocument;
          update: (fn: (r: SpreadsheetDocument) => void) => void;
        }) => unknown,
      ) => {
        // Long enough that both ticks overlap.
        await new Promise((resolve) => setTimeout(resolve, 50));
        return cb({ getRoot: () => root, update: (fn) => fn(root) });
      },
    } as unknown as YorkieService;
    const a = new FormMaterializerService(prismaA, yorkie);
    const b = new FormMaterializerService(prismaB, yorkie);
    await Promise.all([a.runOnce(), b.runOnce()]);
    // Whichever replica lost the lock may retry next tick; drain once more.
    await a.runOnce();

    const { ws, meta } = formTabMeta(root, tabId, formId)!;
    expect(meta.lastAppliedSeq).toBe(8);
    expect(ws.rowOrder).toHaveLength(1 + 8);
  });
});
