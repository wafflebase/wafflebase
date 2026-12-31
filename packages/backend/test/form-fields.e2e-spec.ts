import type { ConfigService } from '@nestjs/config';
import { DEFAULT_BLOCK_STYLE } from '@wafflebase/docs';
import { PrismaService } from 'src/database/prisma.service';
import { DocumentCopyService } from 'src/document/document-copy.service';
import { DocumentService } from 'src/document/document.service';
import {
  readDocsRoot,
  writeDocsRoot,
  type DocsYorkieRoot,
} from 'src/yorkie/docs-tree';
import { TemplateService } from 'src/template/template.service';
import { fillDocsFields } from 'src/yorkie/docs-tree-edit';
import { YorkieService } from 'src/yorkie/yorkie.service';
import type { DocsBlock } from 'src/yorkie/yorkie.types';
import {
  clearDatabase,
  createUserFactory,
  createWorkspace,
  describeDb,
  setIntegrationEnvDefaults,
} from './helpers/integration-helpers';

/**
 * What the unit specs cannot show about fillable forms
 * (docs/design/docs/docs-fillable-forms.md): that `Document.fieldList` stays
 * out of every row Postgres gives back, and that a fill merges with an edit
 * made at the same time on a real Yorkie server.
 */
const FIELD_LIST = {
  version: 1,
  source: { name: 'Request', revised: '2026-01-01', url: 'https://law.go.kr' },
  fields: [],
};

describeDb('Document.fieldList (Postgres)', () => {
  let prisma: PrismaService;
  let documents: DocumentService;
  let userId: number;
  let workspaceId: string;
  let formId: string;

  beforeAll(async () => {
    setIntegrationEnvDefaults();
    prisma = new PrismaService();
    await prisma.$connect();
    documents = new DocumentService(prisma, {
      record: jest.fn(),
      recordMany: jest.fn(),
    } as never);
  });

  afterAll(() => prisma.$disconnect());

  beforeEach(async () => {
    await clearDatabase(prisma);
    userId = (await createUserFactory(prisma, 'fields')()).id;
    workspaceId = (await createWorkspace(prisma, userId)).id;
    const form = await prisma.document.create({
      data: {
        title: 'Form',
        type: 'doc',
        authorID: userId,
        workspaceId,
        fieldList: FIELD_LIST,
      },
    });
    expect(form).not.toHaveProperty('fieldList');
    formId = form.id;
  });

  it('is left out of rows, lists, relations and update results', async () => {
    const rows: unknown[] = [
      await documents.getDocumentOrThrow({ id: formId }),
      await documents.documents({ where: { workspaceId } }),
      await prisma.workspace.findUnique({
        where: { id: workspaceId },
        include: { documents: true },
      }),
      await prisma.document.update({
        where: { id: formId },
        data: { title: 'Renamed' },
      }),
      await prisma.document.updateManyAndReturn({
        where: { id: formId },
        data: { title: 'Again' },
      }),
      await prisma.$transaction((tx) => tx.document.findMany()),
    ];
    for (const row of rows) {
      const text = JSON.stringify(row);
      expect(text).toContain(formId);
      expect(text).not.toContain('fieldList');
    }
  });

  it('is there for the query that asks, and null on other documents', async () => {
    const plain = await prisma.document.create({
      data: { title: 'Plain', type: 'doc', authorID: userId, workspaceId },
    });
    expect(await documents.fieldList(formId)).toEqual(FIELD_LIST);
    expect(await documents.fieldList(plain.id)).toBeNull();
  });

  it('tells which template listings start a form', async () => {
    const plain = await prisma.document.create({
      data: { title: 'Plain', type: 'doc', authorID: userId, workspaceId },
    });
    const list = (documentId: string) =>
      prisma.templateListing.create({
        data: { documentId, workspaceId, createdBy: userId, title: 'T' },
      });
    const form = await list(formId);
    const other = await list(plain.id);
    const none = {} as never;
    const templates = new TemplateService(
      prisma,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
    );
    expect(await templates.fillableIds([form.id, other.id])).toEqual(
      new Set([form.id]),
    );
  });

  it('survives the trash and a restore', async () => {
    await documents.trashDocuments([formId], userId);
    await documents.restoreDocument(formId, userId);
    expect(await documents.fieldList(formId)).toEqual(FIELD_LIST);
  });

  it('is carried by a copy', async () => {
    const copies = new DocumentCopyService(
      documents,
      { copy: jest.fn(), delete: jest.fn() } as never,
      // The content is the unit spec's subject; here only the row matters.
      {
        withDocument: () => Promise.resolve({ blocks: [] }),
      } as never,
      {} as never,
      { get: () => undefined } as never,
    );
    const source = await documents.getDocumentOrThrow({ id: formId });
    const copy = await copies.copy(source, userId);
    expect(copy.id).not.toBe(formId);
    expect(copy).not.toHaveProperty('fieldList');
    expect(await documents.fieldList(copy.id)).toEqual(FIELD_LIST);
  });
});

const describeAttached =
  process.env.RUN_YORKIE_INTEGRATION_TESTS === 'true'
    ? describe
    : describe.skip;

describeAttached('fillDocsFields against a concurrent edit (Yorkie)', () => {
  let yorkie: YorkieService;

  const line = (id: string, text: string): DocsBlock => ({
    id,
    type: 'paragraph',
    inlines: [{ text, style: {} }],
    style: { ...DEFAULT_BLOCK_STYLE },
  });
  const options = { docKeyPrefix: 'doc-' };

  beforeAll(() => {
    process.env.YORKIE_RPC_ADDR ??= 'http://localhost:8080';
    yorkie = new YorkieService({
      get: (key: string) => process.env[key],
    } as unknown as ConfigService);
  });

  const texts = async (id: string) =>
    yorkie.withDocument<string[], DocsYorkieRoot>(
      id,
      (doc) =>
        readDocsRoot(doc.getRoot()).blocks.map((b) =>
          b.inlines.map((i) => i.text).join(''),
        ),
      { ...options, syncMode: 'readonly' },
    );

  const fill = (
    id: string,
    block: string,
    expected: string,
    at: [number, number],
    text: string,
    during?: () => Promise<void>,
    style: { strikethrough?: boolean } = {},
  ) =>
    yorkie.withDocument<void, DocsYorkieRoot>(
      id,
      async (doc) => {
        // The other person's edit reaches the server after this client has
        // read the document and before it sends its own change.
        await during?.();
        doc.update((root) =>
          fillDocsFields(root as unknown as DocsYorkieRoot, [
            {
              block,
              expected,
              spans: [{ start: at[0], end: at[1], text, ...style }],
            },
          ]),
        );
      },
      options,
    );

  it('strikes a line somebody is typing in, and keeps what they typed', async () => {
    const id = `fields-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    await yorkie.withDocument<void, DocsYorkieRoot>(
      id,
      (doc) =>
        doc.update((root) =>
          writeDocsRoot(root as unknown as DocsYorkieRoot, {
            blocks: [line('a', 'yes')],
          }),
        ),
      options,
    );
    await fill(
      id,
      'a',
      'yes',
      [0, 3],
      'yes',
      () => fill(id, 'a', 'yes', [1, 1], '!'),
      { strikethrough: true },
    );
    expect(await texts(id)).toEqual(['y!es']);
  }, 30_000);

  it('keeps both edits, in the same line and in another', async () => {
    const id = `fields-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const form = 'Name:        Phone:        ';
    await yorkie.withDocument<void, DocsYorkieRoot>(
      id,
      (doc) =>
        doc.update((root) =>
          writeDocsRoot(root as unknown as DocsYorkieRoot, {
            blocks: [line('a', form), line('b', 'Note')],
          }),
        ),
      options,
    );

    await fill(id, 'a', form, [6, 12], 'Kim', async () => {
      await fill(id, 'a', form, [20, 26], '02-1234');
      await fill(id, 'b', 'Note', [4, 4], ' added');
    });

    expect(await texts(id)).toEqual([
      'Name: Kim Phone: 02-1234 ',
      'Note added',
    ]);
  }, 30_000);
});
