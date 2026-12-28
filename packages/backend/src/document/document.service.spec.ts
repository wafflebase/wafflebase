import { DocumentService } from './document.service';
import { fakeAudit } from '../../test/helpers/fake-audit';
import { PrismaService } from 'src/database/prisma.service';
import type { WebhookEventService } from '../webhook/webhook-event.service';

describe('DocumentService.updateDocument', () => {
  let update: jest.Mock;
  let service: DocumentService;

  beforeEach(() => {
    update = jest.fn().mockResolvedValue({ id: 'd1' });
    service = new DocumentService(
      { document: { update } } as unknown as PrismaService,
      fakeAudit().audit,
    );
  });

  it('advances updatedAt on a real metadata update (rename)', async () => {
    await service.updateDocument(
      { where: { id: 'd1' }, data: { title: 'New' } },
      1,
    );
    const arg = update.mock.calls[0][0] as {
      data: { title?: string; updatedAt?: Date };
    };
    expect(arg.data.title).toBe('New');
    expect(arg.data.updatedAt).toBeInstanceOf(Date);
  });

  it('does not bump updatedAt for an empty / no-op update', async () => {
    // An empty-body PATCH must not re-sort the doc to the top of the list.
    await service.updateDocument({ where: { id: 'd1' }, data: {} }, 1);
    const arg = update.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(arg.data).not.toHaveProperty('updatedAt');
    expect(Object.keys(arg.data)).toHaveLength(0);
  });
});

describe('DocumentService trash', () => {
  let prisma: {
    document: {
      findUnique: jest.Mock;
      findMany: jest.Mock;
      updateMany: jest.Mock;
      updateManyAndReturn: jest.Mock;
      deleteMany: jest.Mock;
    };
    $transaction: jest.Mock;
  };
  let service: DocumentService;

  beforeEach(() => {
    prisma = {
      document: {
        findUnique: jest.fn().mockResolvedValue({ id: 'd1' }),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateManyAndReturn: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    service = new DocumentService(
      prisma as unknown as PrismaService,
      fakeAudit().audit,
    );
  });

  it('reads live documents only by default', async () => {
    await service.document({ id: 'd1' });
    expect(prisma.document.findUnique).toHaveBeenCalledWith({
      where: { id: 'd1', deletedAt: null },
    });
  });

  // `getDocumentOrThrow` backs every /api/v1 document, tab, cell and content
  // route, so this is what makes them 404 on a trashed document.
  it('404s getDocumentOrThrow on a trashed document', async () => {
    prisma.document.findUnique.mockResolvedValue(null);
    await expect(
      service.getDocumentOrThrow({ id: 'd1', workspaceId: 'w' }),
    ).rejects.toThrow('Document not found');
    expect(prisma.document.findUnique).toHaveBeenCalledWith({
      where: { id: 'd1', workspaceId: 'w', deletedAt: null },
    });
  });

  it('reaches a trashed document only through documentIncludingTrashed', async () => {
    await service.documentIncludingTrashed({ id: 'd1' });
    expect(prisma.document.findUnique).toHaveBeenCalledWith({
      where: { id: 'd1' },
    });
  });

  it('reads the trashed side only through trashedDocument', async () => {
    await service.trashedDocument({ id: 'd1', workspaceId: 'w' });
    expect(prisma.document.findUnique).toHaveBeenCalledWith({
      where: { id: 'd1', workspaceId: 'w', deletedAt: { not: null } },
    });
  });

  // The trash condition is in the delete itself, so a restore that lands
  // after the caller read the trash list leaves the document alive.
  it('purges only a document still in the trash', async () => {
    await expect(service.purgeTrashedDocument('d1', 1)).resolves.toBe(true);
    expect(prisma.document.deleteMany).toHaveBeenCalledWith({
      where: { id: 'd1', deletedAt: { not: null } },
    });
    prisma.document.deleteMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.purgeTrashedDocument('d1', 1)).resolves.toBe(false);
  });

  it('reports exactly the ids a bulk purge destroyed', async () => {
    prisma.document.deleteMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    await expect(
      service.purgeTrashedDocuments(['a', 'b', 'c'], 1),
    ).resolves.toEqual(['a', 'c']);
  });

  it('filters every list to live documents', async () => {
    await service.documents({ where: { workspaceId: 'w' } });
    await service.listDocumentsWithAuthor({ where: { workspaceId: 'w' } });
    await service.documents({});
    const calls = prisma.document.findMany.mock.calls as Array<
      [{ where: Record<string, unknown> }]
    >;
    for (const [arg] of calls) {
      expect(arg.where).toMatchObject({ deletedAt: null });
    }
  });

  it('lists one workspace trash, most recently trashed first', async () => {
    await service.listTrash('w');
    expect(prisma.document.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'w', deletedAt: { not: null } },
        orderBy: [{ deletedAt: 'desc' }, { id: 'asc' }],
      }),
    );
  });

  it('trashes only live rows and leaves updatedAt alone', async () => {
    await service.trashDocuments(['a', 'b'], 1);
    const [[arg]] = prisma.document.updateManyAndReturn.mock.calls as Array<
      [{ where: unknown; data: Record<string, unknown> }]
    >;
    expect(arg.where).toEqual({ id: { in: ['a', 'b'] }, deletedAt: null });
    expect(arg.data.deletedAt).toBeInstanceOf(Date);
    expect(arg.data).not.toHaveProperty('updatedAt');
  });

  it('does not query when trashing nothing', async () => {
    await expect(service.trashDocuments([], 1)).resolves.toBe(0);
    expect(prisma.document.updateManyAndReturn).not.toHaveBeenCalled();
  });

  it('restores a trashed row and returns it live', async () => {
    await expect(service.restoreDocument('d1', 1)).resolves.toEqual({
      id: 'd1',
    });
    expect(prisma.document.updateMany).toHaveBeenCalledWith({
      where: { id: 'd1', deletedAt: { not: null } },
      data: { deletedAt: null },
    });
  });

  it('returns null when restoring a row that is not in the trash', async () => {
    prisma.document.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.restoreDocument('d1', 1)).resolves.toBeNull();
    expect(prisma.document.findUnique).not.toHaveBeenCalled();
  });
});

/**
 * Webhook emission from the service, with the transaction client the write
 * ran on (docs/design/webhooks.md § Event catalog). Both the web routes and
 * `/api/v1` reach these methods; the controller specs assert they pass the
 * caller as the actor.
 */
describe('DocumentService webhook events', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'd1',
    type: 'sheet',
    title: 'Plan',
    workspaceId: 'w1',
    folderId: null as string | null,
    deletedAt: null as Date | null,
    ...over,
  });
  let prisma: {
    document: Record<string, jest.Mock>;
    folder: { findUnique: jest.Mock; findMany: jest.Mock };
    templateListing: { updateMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let audit: ReturnType<typeof fakeAudit>;
  let batch: {
    emitDocumentEvent: jest.Mock;
    folderRef: jest.Mock;
    preloadFolders: jest.Mock;
    flush: jest.Mock;
  };
  let events: {
    enabled: boolean;
    emitDocumentEvent: jest.Mock;
    batch: jest.Mock;
  };
  let service: DocumentService;

  beforeEach(() => {
    audit = fakeAudit();
    prisma = {
      document: {
        create: jest.fn().mockResolvedValue(row()),
        findUnique: jest.fn().mockResolvedValue(row()),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue(row()),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateManyAndReturn: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      folder: {
        findUnique: jest.fn().mockResolvedValue({ workspaceId: 'w1' }),
        findMany: jest.fn((args: { where: { id: { in: string[] } } }) =>
          Promise.resolve(
            args.where.id.in.map((id) => ({ id, name: `name-${id}` })),
          ),
        ),
      },
      templateListing: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    batch = {
      emitDocumentEvent: jest.fn().mockResolvedValue(undefined),
      folderRef: jest.fn((id: string | null) =>
        Promise.resolve(id ? { id, name: `name-${id}` } : null),
      ),
      preloadFolders: jest.fn().mockResolvedValue(undefined),
      flush: jest.fn().mockResolvedValue(undefined),
    };
    events = {
      enabled: true,
      emitDocumentEvent: jest.fn().mockResolvedValue(undefined),
      batch: jest.fn(() => batch),
    };
    service = new DocumentService(
      prisma as unknown as PrismaService,
      audit.audit,
      events as unknown as WebhookEventService,
    );
  });

  /** Every document event, emitted singly or through a batch. */
  const emitted = () => [
    ...events.emitDocumentEvent.mock.calls.map(
      ([, input]) => input as Record<string, unknown>,
    ),
    ...batch.emitDocumentEvent.mock.calls.map(
      ([input]) => input as Record<string, unknown>,
    ),
  ];

  it('emits document.created with its source inside the create transaction', async () => {
    await service.createDocument({} as never, {
      actorId: 7,
      source: { kind: 'upload' },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(events.emitDocumentEvent).toHaveBeenCalledWith(prisma, {
      type: 'document.created',
      actor: 7,
      document: row(),
      extra: { source: { kind: 'upload' } },
    });
  });

  it('leaves document.created to the caller when told to', async () => {
    await service.createDocument({} as never, null);
    expect(events.emitDocumentEvent).not.toHaveBeenCalled();
  });

  it('emits renamed only when the title changed', async () => {
    prisma.document.update.mockResolvedValue(row({ title: 'Plan v2' }));
    await service.updateDocument(
      { where: { id: 'd1' }, data: { title: 'Plan v2' } },
      7,
    );
    expect(emitted().map((e) => e.type)).toEqual(['document.renamed']);
    expect(batch.flush).toHaveBeenCalled();

    batch.emitDocumentEvent.mockClear();
    prisma.document.update.mockResolvedValue(row());
    await service.updateDocument(
      { where: { id: 'd1' }, data: { title: 'Plan' } },
      7,
    );
    expect(emitted()).toEqual([]);
  });

  it('emits moved with both folders, matched against either', async () => {
    prisma.document.findUnique.mockResolvedValue(row({ folderId: 'f1' }));
    prisma.document.update.mockResolvedValue(row({ folderId: 'f2' }));
    await service.updateDocument(
      { where: { id: 'd1' }, data: { folder: { connect: { id: 'f2' } } } },
      7,
    );
    expect(emitted()).toEqual([
      expect.objectContaining({
        type: 'document.moved',
        actor: 7,
        filterFolderId: ['f1', 'f2'],
        folder: { id: 'f2', name: 'name-f2' },
        extra: {
          from_folder: { id: 'f1', name: 'name-f1' },
          to_folder: { id: 'f2', name: 'name-f2' },
        },
      }),
    ]);
  });

  it('emits a cross-workspace move to both workspaces', async () => {
    prisma.document.findUnique.mockResolvedValue(row({ folderId: 'f1' }));
    prisma.document.update.mockResolvedValue(row({ workspaceId: 'w2' }));
    await service.updateDocument(
      { where: { id: 'd1' }, data: { workspace: { connect: { id: 'w2' } } } },
      7,
    );
    const moves = emitted();
    expect(moves.map((e) => [e.workspaceId, e.filterFolderId])).toEqual([
      ['w1', 'f1'],
      ['w2', null],
    ]);
    for (const e of moves) {
      expect(e.extra).toMatchObject({
        from_workspace_id: 'w1',
        to_workspace_id: 'w2',
      });
    }
  });

  // A webhook's owner need not belong to the other workspace, so neither
  // half names the other side's folder or links into it.
  it('tells each workspace of a cross-workspace move only its own side', async () => {
    prisma.document.findUnique.mockResolvedValue(
      row({ folderId: 'legal', title: 'Plan' }),
    );
    prisma.document.update.mockResolvedValue(
      row({ workspaceId: 'w2', folderId: 'layoffs', title: 'Plan v2' }),
    );
    prisma.folder.findUnique.mockResolvedValue({ workspaceId: 'w2' });
    await service.updateDocument(
      {
        where: { id: 'd1' },
        data: {
          title: 'Plan v2',
          workspace: { connect: { id: 'w2' } },
          folder: { connect: { id: 'layoffs' } },
        },
      },
      7,
    );
    const moves = emitted().filter((e) => e.type === 'document.moved');
    const source = moves.find((e) => e.workspaceId === 'w1')!;
    const dest = moves.find((e) => e.workspaceId === 'w2')!;

    expect(source).toMatchObject({
      folder: null,
      links: false,
      filterFolderId: 'legal',
      document: { title: 'Plan', workspaceId: 'w1' },
      extra: {
        from_folder: { id: 'legal', name: 'name-legal' },
        to_folder: null,
      },
    });
    expect(JSON.stringify(source)).not.toContain('layoffs');
    expect(JSON.stringify(source)).not.toContain('Plan v2');

    expect(dest).toMatchObject({
      folder: { id: 'layoffs', name: 'name-layoffs' },
      filterFolderId: 'layoffs',
      extra: {
        from_folder: null,
        to_folder: { id: 'layoffs', name: 'name-layoffs' },
      },
    });
    expect(dest.links).toBeUndefined();
    expect(JSON.stringify(dest)).not.toContain('legal');
  });

  it('emits one document.moved per document of a bulk move, in one batch', async () => {
    prisma.document.findMany.mockResolvedValue([
      row({ id: 'a' }),
      row({ id: 'b' }),
    ]);
    prisma.document.update
      .mockResolvedValueOnce(row({ id: 'a', folderId: 'f' }))
      .mockResolvedValueOnce(row({ id: 'b', folderId: 'f' }));
    await service.moveDocuments(
      [
        { id: 'a', data: {} },
        { id: 'b', data: {} },
      ],
      7,
    );
    expect(emitted().map((e) => e.type)).toEqual([
      'document.moved',
      'document.moved',
    ]);
    // The rows before the move are read once, not per document.
    expect(prisma.document.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.document.findUnique).not.toHaveBeenCalled();
    expect(events.batch).toHaveBeenCalledTimes(1);
    expect(batch.flush).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 5_020,
    });
  });

  // A listing's workspaceId cascades on that workspace's delete, so a move
  // that leaves it behind lets deleting the old workspace wipe it.
  describe('listings follow a cross-workspace move', () => {
    const toW2 = { workspace: { connect: { id: 'w2' } } };
    const listingSync = (workspaceId: string, ids: string[]) => ({
      where: { documentId: { in: ids } },
      data: { workspaceId },
    });
    // The interactive transaction gets its own client, so a sync made on it
    // is distinguishable from one made outside the transaction.
    let tx: typeof prisma;
    beforeEach(() => {
      tx = {
        ...prisma,
        templateListing: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      };
      prisma.$transaction.mockImplementation((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (t: unknown) => unknown)(tx)
          : Promise.resolve([]),
      );
    });
    const expectUntouched = () => {
      expect(prisma.templateListing.updateMany).not.toHaveBeenCalled();
      expect(tx.templateListing.updateMany).not.toHaveBeenCalled();
    };

    it('re-points them inside the bulk move transaction', async () => {
      prisma.document.findMany.mockResolvedValue([
        row({ id: 'a' }),
        row({ id: 'b' }),
      ]);
      await service.moveDocuments(
        [
          { id: 'a', data: toW2 },
          { id: 'b', data: toW2 },
        ],
        7,
      );
      expect(tx.templateListing.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.templateListing.updateMany).toHaveBeenCalledWith(
        listingSync('w2', ['a', 'b']),
      );
      expect(prisma.templateListing.updateMany).not.toHaveBeenCalled();
    });

    it.each([true, false])(
      'drops the sample key first, then moves, then re-points (events: %s)',
      async (enabled) => {
        events.enabled = enabled;
        await service.moveDocuments(
          [
            { id: 'a', data: toW2 },
            { id: 'b', data: { folder: { disconnect: true } } },
          ],
          7,
        );
        // Only the document changing workspace, and only if it really does.
        expect(tx.document.updateMany).toHaveBeenCalledTimes(1);
        expect(tx.document.updateMany).toHaveBeenCalledWith({
          where: {
            id: { in: ['a'] },
            workspaceId: { not: 'w2' },
            sampleKey: { not: null },
          },
          data: { sampleKey: null },
        });
        expect(tx.templateListing.updateMany).toHaveBeenCalledWith(
          listingSync('w2', ['a']),
        );
        // The key must be gone before the move hits the unique index.
        const [dropped] = tx.document.updateMany.mock.invocationCallOrder;
        const [moved] = tx.document.update.mock.invocationCallOrder;
        const [synced] = tx.templateListing.updateMany.mock.invocationCallOrder;
        expect(dropped).toBeLessThan(moved);
        expect(moved).toBeLessThan(synced);
      },
    );

    it('leaves them alone on a same-workspace folder move', async () => {
      prisma.document.findMany.mockResolvedValue([row({ id: 'a' })]);
      await service.moveDocuments(
        [{ id: 'a', data: { folder: { connect: { id: 'f' } } } }],
        7,
      );
      events.enabled = false;
      await service.moveDocuments(
        [{ id: 'a', data: { folder: { disconnect: true } } }],
        7,
      );
      expectUntouched();
    });

    it.each([true, false])(
      're-points them inside a single move transaction (events: %s)',
      async (enabled) => {
        events.enabled = enabled;
        prisma.document.update.mockResolvedValue(row({ workspaceId: 'w2' }));
        await service.updateDocument({ where: { id: 'd1' }, data: toW2 }, 7);
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(tx.templateListing.updateMany).toHaveBeenCalledWith(
          listingSync('w2', ['d1']),
        );
        expect(prisma.templateListing.updateMany).not.toHaveBeenCalled();
      },
    );

    it('leaves them alone on a rename', async () => {
      await service.updateDocument(
        { where: { id: 'd1' }, data: { title: 'Plan v2' } },
        7,
      );
      expectUntouched();
    });
  });

  it('emits trashed for exactly the rows a bulk trash trashed', async () => {
    // `b` was trashed by somebody else between the request and the write, so
    // the compare-and-set does not return it.
    prisma.document.updateManyAndReturn.mockResolvedValue([row({ id: 'a' })]);
    await expect(service.trashDocuments(['a', 'b'], 7)).resolves.toBe(1);
    expect(prisma.document.updateManyAndReturn).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] }, deletedAt: null },
      data: { deletedAt: expect.any(Date) },
    });
    expect(
      emitted().map((e) => [e.type, (e.document as { id: string }).id]),
    ).toEqual([['document.trashed', 'a']]);
    expect(batch.flush).toHaveBeenCalledTimes(1);
  });

  it('emits restored with the live row', async () => {
    await service.restoreDocument('d1', 7);
    expect(emitted()).toEqual([
      expect.objectContaining({ type: 'document.restored', actor: 7 }),
    ]);
  });

  it('emits deleted with the row read before the purge, only if it won', async () => {
    const trashed = row({ deletedAt: new Date() });
    prisma.document.findUnique.mockResolvedValue(trashed);
    await service.purgeTrashedDocument('d1', 7);
    expect(events.emitDocumentEvent).toHaveBeenCalledWith(prisma, {
      type: 'document.deleted',
      actor: 7,
      document: trashed,
    });
    expect(prisma.document.findUnique.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.document.deleteMany.mock.invocationCallOrder[0],
    );

    events.emitDocumentEvent.mockClear();
    prisma.document.deleteMany.mockResolvedValue({ count: 0 });
    await service.purgeTrashedDocument('d1', 7);
    expect(events.emitDocumentEvent).not.toHaveBeenCalled();
  });

  it('creates straight on the client, emitting nothing, while disabled', async () => {
    events.enabled = false;
    await service.createDocument({} as never, {
      actorId: 7,
      source: { kind: 'blank' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // The audit log does not depend on webhooks being on, and its rows are
  // written on the client of the transaction that makes the change.
  describe.each([true, false])('audit (webhooks on: %s)', (enabled) => {
    beforeEach(() => {
      events.enabled = enabled;
    });

    it('names each document of a bulk trash', async () => {
      prisma.document.updateManyAndReturn.mockResolvedValue([
        row({ id: 'a', title: 'A' }),
        row({ id: 'b', title: 'B' }),
      ]);
      await service.trashDocuments(['a', 'b', 'gone'], 7);
      expect(
        audit.entries.map((e) => [e.action, e.targetId, e.targetName]),
      ).toEqual([
        ['document.trashed', 'a', 'A'],
        ['document.trashed', 'b', 'B'],
      ]);
      expect(audit.inTx).toEqual([true, true]);
    });

    it('records a restore and a permanent delete, only when they happen', async () => {
      await service.restoreDocument('d1', 7);
      await service.purgeTrashedDocument('d1', 7);
      expect(audit.actions()).toEqual([
        'document.restored',
        'document.deleted',
      ]);
      expect(audit.inTx).toEqual([true, true]);

      prisma.document.updateMany.mockResolvedValue({ count: 0 });
      prisma.document.deleteMany.mockResolvedValue({ count: 0 });
      await service.restoreDocument('d1', 7);
      await service.purgeTrashedDocument('d1', 7);
      expect(audit.entries).toHaveLength(2);
    });

    it('records a move with its folders, and nothing for a rename', async () => {
      prisma.document.findUnique.mockResolvedValue(row({ folderId: 'f1' }));
      prisma.document.update.mockResolvedValue(row({ folderId: 'f2' }));
      await service.updateDocument(
        { where: { id: 'd1' }, data: { folder: { connect: { id: 'f2' } } } },
        7,
      );
      expect(audit.entries).toHaveLength(1);
      expect(audit.entries[0]).toMatchObject({
        action: 'document.moved',
        workspaceId: 'w1',
        metadata: {
          fromFolder: { id: 'f1', name: 'name-f1' },
          toFolder: { id: 'f2', name: 'name-f2' },
        },
      });

      await service.updateDocument(
        { where: { id: 'd1' }, data: { title: 'New' } },
        7,
      );
      expect(audit.entries).toHaveLength(1);
    });

    it('records a move across workspaces in both, each its own side only', async () => {
      prisma.document.findMany.mockResolvedValue([
        row({ id: 'a', folderId: 'legal' }),
      ]);
      prisma.document.update.mockResolvedValue(
        row({ id: 'a', workspaceId: 'w2', folderId: 'layoffs' }),
      );
      prisma.folder.findUnique.mockResolvedValue({ workspaceId: 'w2' });
      await service.moveDocuments(
        [{ id: 'a', data: { workspace: { connect: { id: 'w2' } } } }],
        7,
      );
      const [source, dest] = audit.entries;
      expect([source.workspaceId, dest.workspaceId]).toEqual(['w1', 'w2']);
      expect(source.metadata).toMatchObject({ toWorkspaceId: 'w2' });
      expect(dest.metadata).toMatchObject({ fromWorkspaceId: 'w1' });
      expect(JSON.stringify(source)).not.toContain('layoffs');
      expect(JSON.stringify(dest)).not.toContain('legal');
    });
  });
});

describe('DocumentService.setThumbnail', () => {
  const NEW = { smId: 'new-sm', lgId: 'new-lg', hash: 'abcd' };

  function makeService(locked: Array<Record<string, string | null>>) {
    const update = jest.fn((args: { data: object }) =>
      Promise.resolve({ id: 'd1', ...args.data }),
    );
    const queryRaw = jest.fn().mockResolvedValue(locked);
    const tx = { $queryRaw: queryRaw, document: { update } };
    const prisma = {
      $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    return {
      service: new DocumentService(
        prisma as unknown as PrismaService,
        fakeAudit().audit,
      ),
      update,
      queryRaw,
    };
  }

  it('locks the live row, writes the new ids, and returns the old ones', async () => {
    const { service, update, queryRaw } = makeService([
      { thumbnailSmId: 'old-sm', thumbnailLgId: 'old-lg' },
    ]);
    const result = await service.setThumbnail('d1', NEW);
    const [strings] = queryRaw.mock.calls[0] as [string[]];
    const sql = strings.join('?');
    expect(sql).toContain('FOR UPDATE');
    expect(sql).toContain('"deletedAt" IS NULL');
    expect(result?.previous).toEqual(['old-sm', 'old-lg']);
    const data = (update.mock.calls[0][0] as { data: Record<string, unknown> })
      .data;
    expect(data).toMatchObject({
      thumbnailSmId: 'new-sm',
      thumbnailLgId: 'new-lg',
      thumbnailHash: 'abcd',
    });
    expect(data.thumbnailAt).toBeInstanceOf(Date);
    // A preview is not an edit: the list order must not change.
    expect(data).not.toHaveProperty('updatedAt');
  });

  it('returns null without writing for a missing or trashed document', async () => {
    const { service, update } = makeService([]);
    await expect(service.setThumbnail('d1', NEW)).resolves.toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it('reports nothing to delete for a first preview', async () => {
    const { service } = makeService([
      { thumbnailSmId: null, thumbnailLgId: null },
    ]);
    await expect(service.setThumbnail('d1', NEW)).resolves.toMatchObject({
      previous: [],
    });
  });
});

describe('DocumentService.setShareCard', () => {
  const NEW = { blobId: 'new-card', key: 'k1' };

  function makeService(locked: Array<Record<string, string | null>>) {
    const update = jest.fn((args: { data: object }) =>
      Promise.resolve({ id: 'd1', ...args.data }),
    );
    const queryRaw = jest.fn().mockResolvedValue(locked);
    const tx = { $queryRaw: queryRaw, document: { update } };
    const prisma = {
      $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    return {
      service: new DocumentService(
        prisma as unknown as PrismaService,
        fakeAudit().audit,
      ),
      update,
      queryRaw,
    };
  }

  it('locks the live row, writes the card, and returns the old blob', async () => {
    const { service, update, queryRaw } = makeService([
      { shareCardId: 'old-card' },
    ]);
    const result = await service.setShareCard('d1', NEW);
    const [strings] = queryRaw.mock.calls[0] as [string[]];
    const sql = strings.join('?');
    expect(sql).toContain('FOR UPDATE');
    expect(sql).toContain('"deletedAt" IS NULL');
    expect(result?.previous).toEqual(['old-card']);
    const data = (update.mock.calls[0][0] as { data: Record<string, unknown> })
      .data;
    expect(data).toMatchObject({ shareCardId: 'new-card', shareCardKey: 'k1' });
    expect(data.shareCardAt).toBeInstanceOf(Date);
    // A card is not an edit: the list order must not change.
    expect(data).not.toHaveProperty('updatedAt');
  });

  it('returns null without writing for a missing or trashed document', async () => {
    const { service, update } = makeService([]);
    await expect(service.setShareCard('d1', NEW)).resolves.toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it('reports nothing to delete for a first card', async () => {
    const { service } = makeService([{ shareCardId: null }]);
    await expect(service.setShareCard('d1', NEW)).resolves.toMatchObject({
      previous: [],
    });
  });
});
