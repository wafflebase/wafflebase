import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DocumentController } from './document.controller';

const req = { user: { id: '1' } } as never;

describe('DocumentController.createDocument fileId gating', () => {
  function makeController(createDocument: jest.Mock) {
    const documentService = { createDocument };
    const copyService = { copy: jest.fn() };
    const workspaceService = { assertMember: jest.fn().mockResolvedValue({}) };
    return new DocumentController(
      documentService as never,
      copyService as never,
      workspaceService as never,
      { getSummaries: jest.fn() } as never,
      { getObject: jest.fn() } as never,
      { assertSameWorkspace: jest.fn() } as never,
      { search: jest.fn() } as never,
    );
  }

  it('rejects a fileId on a non-pdf document', async () => {
    const createDocument = jest.fn();
    const ctrl = makeController(createDocument);
    await expect(
      ctrl.createDocument(req, {
        title: 'Sheet',
        type: 'doc',
        fileId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.pdf',
        workspaceId: 'w1',
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(createDocument).not.toHaveBeenCalled();
  });

  it('rejects a fileId when type defaults to sheet', async () => {
    const createDocument = jest.fn();
    const ctrl = makeController(createDocument);
    await expect(
      ctrl.createDocument(req, {
        title: 'Sheet',
        fileId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.pdf',
        workspaceId: 'w1',
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(createDocument).not.toHaveBeenCalled();
  });

  it('allows a fileId on a pdf document', async () => {
    const createDocument = jest.fn().mockResolvedValue({ id: 'd1' });
    const ctrl = makeController(createDocument);
    await ctrl.createDocument(req, {
      title: 'Doc.pdf',
      type: 'pdf',
      fileId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.pdf',
      workspaceId: 'w1',
    } as never);
    expect(createDocument).toHaveBeenCalledTimes(1);
    expect(createDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'pdf',
        fileId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.pdf',
      }),
      expect.anything(),
    );
  });

  it('forwards fileSize/mimeType when a fileId is present', async () => {
    const createDocument = jest.fn().mockResolvedValue({ id: 'd1' });
    const ctrl = makeController(createDocument);
    await ctrl.createDocument(req, {
      title: 'Doc.pdf',
      type: 'pdf',
      fileId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.pdf',
      fileSize: 1234,
      mimeType: 'application/pdf',
      workspaceId: 'w1',
    } as never);
    expect(createDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        fileSize: 1234,
        mimeType: 'application/pdf',
      }),
      expect.anything(),
    );
  });

  it('drops fileSize/mimeType when no fileId is present, even if supplied', async () => {
    const createDocument = jest.fn().mockResolvedValue({ id: 'd1' });
    const ctrl = makeController(createDocument);
    await ctrl.createDocument(req, {
      title: 'Sheet',
      // No fileId — a CRDT document must never carry blob metadata.
      fileSize: 1234,
      mimeType: 'application/pdf',
      workspaceId: 'w1',
    } as never);
    expect(createDocument).toHaveBeenCalledTimes(1);
    const call = createDocument.mock.calls[0][0];
    expect(call).not.toHaveProperty('fileSize');
    expect(call).not.toHaveProperty('mimeType');
  });
});

describe('DocumentController.createInWorkspace blob metadata forwarding', () => {
  function makeWorkspaceController(createDocument: jest.Mock) {
    const documentService = { createDocument };
    const copyService = { copy: jest.fn() };
    const workspaceService = {
      assertMember: jest.fn().mockResolvedValue({}),
      resolveId: jest.fn((id: string) => Promise.resolve(id)),
    };
    return new DocumentController(
      documentService as never,
      copyService as never,
      workspaceService as never,
      { getSummaries: jest.fn() } as never,
      { getObject: jest.fn() } as never,
      { assertSameWorkspace: jest.fn() } as never,
      { search: jest.fn() } as never,
    );
  }

  it('forwards fileSize/mimeType when a fileId is present', async () => {
    const createDocument = jest.fn().mockResolvedValue({ id: 'd1' });
    const ctrl = makeWorkspaceController(createDocument);
    await ctrl.createInWorkspace('w1', req, {
      title: 'Doc.pdf',
      type: 'pdf',
      fileId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.pdf',
      fileSize: 5678,
      mimeType: 'application/pdf',
    } as never);
    expect(createDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        fileSize: 5678,
        mimeType: 'application/pdf',
      }),
      expect.anything(),
    );
  });

  it('drops fileSize/mimeType when no fileId is present, even if supplied', async () => {
    const createDocument = jest.fn().mockResolvedValue({ id: 'd1' });
    const ctrl = makeWorkspaceController(createDocument);
    await ctrl.createInWorkspace('w1', req, {
      title: 'Sheet',
      fileSize: 5678,
      mimeType: 'application/pdf',
    } as never);
    expect(createDocument).toHaveBeenCalledTimes(1);
    const call = createDocument.mock.calls[0][0];
    expect(call).not.toHaveProperty('fileSize');
    expect(call).not.toHaveProperty('mimeType');
  });
});

const WS = 'ws-1';
const AUTHOR = 1;
const OWNER = 2;
const MEMBER = 3;
const TRASHED_AT = new Date('2026-11-14T00:00:00Z');
const BLOB_ID = '11111111-2222-3333-4444-555555555555.pdf';

function reqAs(userId: number) {
  return { user: { id: userId } } as never;
}

describe('DocumentController delete/move/rename permissions', () => {
  let controller: DocumentController;
  let documentService: {
    document: jest.Mock;
    documentIncludingTrashed: jest.Mock;
    trashDocuments: jest.Mock;
    restoreDocument: jest.Mock;
    trashedDocument: jest.Mock;
    purgeTrashedDocument: jest.Mock;
    deleteDocument: jest.Mock;
    updateDocument: jest.Mock;
    listDocumentsWithAuthor: jest.Mock;
    listTrash: jest.Mock;
  };
  let fileService: { delete: jest.Mock };
  let copyService: { copy: jest.Mock };
  let searchService: { search: jest.Mock };
  let workspaceService: {
    assertMember: jest.Mock;
    findMembershipsByUser: jest.Mock;
    resolveId: jest.Mock;
  };
  let yorkieAdminService: { getEditors: jest.Mock };

  beforeEach(() => {
    documentService = {
      document: jest.fn().mockResolvedValue({
        id: 'doc-1',
        workspaceId: WS,
        authorID: AUTHOR,
        fileId: null,
      }),
      documentIncludingTrashed: jest.fn().mockResolvedValue({
        id: 'doc-1',
        workspaceId: WS,
        authorID: AUTHOR,
        fileId: null,
        deletedAt: TRASHED_AT,
      }),
      trashDocuments: jest.fn().mockResolvedValue(1),
      restoreDocument: jest.fn().mockResolvedValue({
        id: 'doc-1',
        workspaceId: WS,
        authorID: AUTHOR,
        deletedAt: null,
      }),
      trashedDocument: jest.fn().mockResolvedValue({
        id: 'doc-1',
        workspaceId: WS,
        authorID: AUTHOR,
        fileId: null,
        deletedAt: TRASHED_AT,
      }),
      purgeTrashedDocument: jest.fn().mockResolvedValue(true),
      deleteDocument: jest.fn().mockResolvedValue({ id: 'doc-1' }),
      updateDocument: jest.fn().mockResolvedValue({ id: 'doc-1' }),
      listDocumentsWithAuthor: jest.fn(),
      listTrash: jest.fn(),
    };
    fileService = { delete: jest.fn().mockResolvedValue(undefined) };
    copyService = { copy: jest.fn() };
    searchService = {
      search: jest.fn().mockResolvedValue({ documents: [], hasMore: false }),
    };
    workspaceService = {
      // Default: caller is a plain member. Individual tests override the role.
      assertMember: jest.fn().mockResolvedValue({ role: 'member' }),
      findMembershipsByUser: jest.fn(),
      resolveId: jest.fn((id: string) => Promise.resolve(id)),
    };
    yorkieAdminService = {
      getEditors: jest.fn().mockResolvedValue(new Map()),
    };
    controller = new DocumentController(
      documentService as never,
      copyService as never,
      workspaceService as never,
      yorkieAdminService as never,
      fileService as never,
      { assertSameWorkspace: jest.fn() } as never,
      searchService as never,
    );
  });

  describe('deleteDocument', () => {
    it('forbids a plain member from deleting a document they do not own', async () => {
      workspaceService.assertMember.mockResolvedValue({ role: 'member' });
      await expect(
        controller.deleteDocument(reqAs(MEMBER), 'doc-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(documentService.purgeTrashedDocument).not.toHaveBeenCalled();
      expect(documentService.trashDocuments).not.toHaveBeenCalled();
    });

    it('lets the workspace owner move any document to the trash', async () => {
      workspaceService.assertMember.mockResolvedValue({ role: 'owner' });
      await expect(
        controller.deleteDocument(reqAs(OWNER), 'doc-1'),
      ).resolves.toMatchObject({ id: 'doc-1', deletedAt: TRASHED_AT });
      expect(documentService.trashDocuments).toHaveBeenCalledWith(
        ['doc-1'],
        expect.any(Number),
      );
      // A soft delete keeps the row and its blob.
      expect(documentService.purgeTrashedDocument).not.toHaveBeenCalled();
      expect(fileService.delete).not.toHaveBeenCalled();
    });

    it('deletes for good, blob included, with ?permanent=true', async () => {
      workspaceService.assertMember.mockResolvedValue({ role: 'owner' });
      documentService.trashedDocument.mockResolvedValue({
        id: 'doc-1',
        workspaceId: WS,
        authorID: AUTHOR,
        fileId: BLOB_ID,
        deletedAt: TRASHED_AT,
      });
      await controller.deleteDocument(reqAs(OWNER), 'doc-1', 'true');
      expect(documentService.trashedDocument).toHaveBeenCalledWith({
        id: 'doc-1',
      });
      expect(documentService.purgeTrashedDocument).toHaveBeenCalledWith(
        'doc-1',
        expect.any(Number),
      );
      expect(documentService.trashDocuments).not.toHaveBeenCalled();
      expect(fileService.delete).toHaveBeenCalledWith(BLOB_ID);
    });

    it('holds a permanent delete to the same manager gate', async () => {
      workspaceService.assertMember.mockResolvedValue({ role: 'member' });
      await expect(
        controller.deleteDocument(reqAs(MEMBER), 'doc-1', 'true'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(documentService.purgeTrashedDocument).not.toHaveBeenCalled();
    });

    // A stale Trash page must not destroy a document a collaborator restored
    // after it loaded: a permanent delete only reaches the trash.
    it('answers 404 for a permanent delete of a live document', async () => {
      workspaceService.assertMember.mockResolvedValue({ role: 'owner' });
      documentService.trashedDocument.mockResolvedValue(null);
      await expect(
        controller.deleteDocument(reqAs(OWNER), 'doc-1', 'true'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(documentService.purgeTrashedDocument).not.toHaveBeenCalled();
      expect(documentService.deleteDocument).not.toHaveBeenCalled();
      expect(fileService.delete).not.toHaveBeenCalled();
    });

    it('keeps the blob when a restore wins the race to the delete', async () => {
      workspaceService.assertMember.mockResolvedValue({ role: 'owner' });
      documentService.trashedDocument.mockResolvedValue({
        id: 'doc-1',
        workspaceId: WS,
        authorID: AUTHOR,
        fileId: BLOB_ID,
        deletedAt: TRASHED_AT,
      });
      documentService.purgeTrashedDocument.mockResolvedValue(false);
      await expect(
        controller.deleteDocument(reqAs(OWNER), 'doc-1', 'true'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(fileService.delete).not.toHaveBeenCalled();
    });

    it('answers 404 when trashing a document already in the trash', async () => {
      // `document()` is live-only, so a trashed row reads as missing.
      documentService.document.mockResolvedValue(null);
      await expect(
        controller.deleteDocument(reqAs(OWNER), 'doc-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(documentService.trashDocuments).not.toHaveBeenCalled();
    });

    it('lets the document author delete their own document', async () => {
      workspaceService.assertMember.mockResolvedValue({ role: 'member' });
      await expect(
        controller.deleteDocument(reqAs(AUTHOR), 'doc-1'),
      ).resolves.toMatchObject({ id: 'doc-1' });
    });

    it('propagates the 403 when the caller is not a member', async () => {
      workspaceService.assertMember.mockRejectedValue(new ForbiddenException());
      await expect(
        controller.deleteDocument(reqAs(999), 'doc-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('throws NotFound for a missing document', async () => {
      documentService.document.mockResolvedValue(null);
      await expect(
        controller.deleteDocument(reqAs(OWNER), 'doc-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('restoreDocument', () => {
    it('restores a trashed document for its author', async () => {
      await expect(
        controller.restoreDocument(reqAs(AUTHOR), 'doc-1'),
      ).resolves.toMatchObject({ id: 'doc-1', deletedAt: null });
      expect(documentService.restoreDocument).toHaveBeenCalledWith(
        'doc-1',
        expect.any(Number),
      );
    });

    it('forbids a plain member who does not own it', async () => {
      await expect(
        controller.restoreDocument(reqAs(MEMBER), 'doc-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(documentService.restoreDocument).not.toHaveBeenCalled();
    });

    it('answers 404 for a live document', async () => {
      documentService.documentIncludingTrashed.mockResolvedValue({
        id: 'doc-1',
        workspaceId: WS,
        authorID: AUTHOR,
        deletedAt: null,
      });
      await expect(
        controller.restoreDocument(reqAs(AUTHOR), 'doc-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('answers 404 when the restore loses a race', async () => {
      documentService.restoreDocument.mockResolvedValue(null);
      await expect(
        controller.restoreDocument(reqAs(AUTHOR), 'doc-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('findTrashByWorkspace', () => {
    const trashedRow = (id: string, authorID: number) => ({
      id,
      type: 'sheet',
      workspaceId: WS,
      authorID,
      updatedAt: new Date(0),
      deletedAt: TRASHED_AT,
    });

    it('lists trashed rows with canManage and an ISO deletedAt', async () => {
      documentService.listTrash.mockResolvedValue([
        trashedRow('a', AUTHOR),
        trashedRow('b', 999),
      ]);
      const rows = await controller.findTrashByWorkspace(WS, reqAs(AUTHOR));
      expect(documentService.listTrash).toHaveBeenCalledWith(WS);
      expect(rows.map((r) => [r.id, r.canManage, r.deletedAt])).toEqual([
        ['a', true, TRASHED_AT.toISOString()],
        ['b', false, TRASHED_AT.toISOString()],
      ]);
    });

    it('is member-gated', async () => {
      workspaceService.assertMember.mockRejectedValue(new ForbiddenException());
      await expect(
        controller.findTrashByWorkspace(WS, reqAs(999)),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(documentService.listTrash).not.toHaveBeenCalled();
    });
  });

  describe('search', () => {
    it('searches the resolved workspace and returns list rows', async () => {
      workspaceService.resolveId.mockResolvedValue(WS);
      searchService.search.mockResolvedValue({
        documents: [
          {
            id: 'a',
            type: 'doc',
            workspaceId: WS,
            authorID: AUTHOR,
            updatedAt: TRASHED_AT,
            deletedAt: null,
          },
        ],
        hasMore: true,
      });
      const query = { q: 'plan', folderId: 'f-1' };
      const result = await controller.search('team-slug', reqAs(AUTHOR), query);
      expect(workspaceService.resolveId).toHaveBeenCalledWith('team-slug');
      expect(searchService.search).toHaveBeenCalledWith(WS, query);
      expect(result.hasMore).toBe(true);
      expect(result.documents.map((d) => [d.id, d.canManage])).toEqual([
        ['a', true],
      ]);
    });

    it('answers a non-member 404, not 403', async () => {
      workspaceService.assertMember.mockRejectedValue(new ForbiddenException());
      await expect(
        controller.search(WS, reqAs(999), { q: 'plan' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(searchService.search).not.toHaveBeenCalled();
    });
  });

  describe('updateDocument', () => {
    it('lets a plain member rename a document', async () => {
      workspaceService.assertMember.mockResolvedValue({ role: 'member' });
      await controller.updateDocument(reqAs(MEMBER), 'doc-1', {
        title: 'Renamed',
      } as never);
      expect(documentService.updateDocument).toHaveBeenCalledWith(
        {
          where: { id: 'doc-1' },
          data: { title: 'Renamed' },
        },
        expect.any(Number),
      );
    });

    it('forbids a plain member from moving a document', async () => {
      workspaceService.assertMember.mockResolvedValue({ role: 'member' });
      await expect(
        controller.updateDocument(reqAs(MEMBER), 'doc-1', {
          workspaceId: 'ws-2',
        } as never),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(documentService.updateDocument).not.toHaveBeenCalled();
    });

    it('lets the owner move a document (checking destination membership)', async () => {
      workspaceService.assertMember.mockResolvedValue({ role: 'owner' });
      await controller.updateDocument(reqAs(OWNER), 'doc-1', {
        workspaceId: 'ws-2',
      } as never);
      expect(workspaceService.assertMember).toHaveBeenCalledWith(WS, OWNER);
      expect(workspaceService.assertMember).toHaveBeenCalledWith('ws-2', OWNER);
      // Moving across workspaces with no explicit folderId also drops the
      // folder, since the old folder belongs to the source workspace.
      expect(documentService.updateDocument).toHaveBeenCalledWith(
        {
          where: { id: 'doc-1' },
          data: {
            workspace: { connect: { id: 'ws-2' } },
            folder: { disconnect: true },
          },
        },
        expect.any(Number),
      );
    });
  });

  describe('getDocuments (canManage annotation)', () => {
    it('flags canManage per row from workspace role and authorship', async () => {
      documentService.listDocumentsWithAuthor.mockResolvedValue([
        {
          id: 'a',
          type: 'sheet',
          workspaceId: WS,
          authorID: AUTHOR,
          updatedAt: new Date(0),
        },
        {
          id: 'b',
          type: 'sheet',
          workspaceId: WS,
          authorID: 999,
          updatedAt: new Date(0),
        },
        {
          id: 'c',
          type: 'sheet',
          workspaceId: 'ws-owned',
          authorID: 999,
          updatedAt: new Date(0),
        },
      ]);
      workspaceService.findMembershipsByUser.mockResolvedValue([
        { workspaceId: WS, role: 'member' },
        { workspaceId: 'ws-owned', role: 'owner' },
      ]);

      const rows = await controller.getDocuments(reqAs(AUTHOR));
      const byId = Object.fromEntries(rows.map((r) => [r.id, r.canManage]));
      // a: authored by caller → manage; b: member, not author → no; c: owner → manage.
      expect(byId).toEqual({ a: true, b: false, c: true });
    });

    it('hands getEditors every row key in the listing order (recency)', async () => {
      // getEditors keeps only the first MAX_SUMMARY_KEYS attachable keys, so
      // the controller must pass the rows most-recently-updated first and must
      // not reorder them. Filtering and the cap themselves are covered by
      // yorkie-admin.service.spec.ts.
      documentService.listDocumentsWithAuthor.mockResolvedValue([
        {
          id: 'n',
          type: 'doc',
          workspaceId: WS,
          authorID: AUTHOR,
          updatedAt: new Date(2),
        },
        {
          id: 'i',
          type: 'image',
          workspaceId: WS,
          authorID: AUTHOR,
          updatedAt: new Date(1),
        },
        {
          id: 'o',
          type: 'sheet',
          workspaceId: WS,
          authorID: AUTHOR,
          updatedAt: new Date(0),
        },
      ]);
      workspaceService.findMembershipsByUser.mockResolvedValue([
        { workspaceId: WS, role: 'member' },
      ]);
      const alice = [{ username: 'alice' }];
      yorkieAdminService.getEditors.mockResolvedValue(
        new Map([['doc-n', alice]]),
      );

      const rows = await controller.getDocuments(reqAs(AUTHOR));
      expect(documentService.listDocumentsWithAuthor).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
        }),
      );
      expect(yorkieAdminService.getEditors).toHaveBeenCalledWith([
        'doc-n',
        'image-i',
        'sheet-o',
      ]);
      expect(rows.map((r) => [r.id, r.editors])).toEqual([
        ['n', alice],
        ['i', undefined],
        ['o', undefined],
      ]);
    });
  });
});

describe('DocumentController.moveDocuments', () => {
  function makeMoveController(overrides: {
    docs?: Record<string, any>;
    memberRole?: string; // role for assertMember
  }) {
    const docs = overrides.docs ?? {};
    const documentService = {
      document: jest.fn(async ({ id }: { id: string }) => docs[id] ?? null),
      moveDocuments: jest.fn(async () => Object.keys(docs).length),
      deleteDocuments: jest.fn(async () => 0),
      deleteDocument: jest.fn(),
    };
    const copyService = { copy: jest.fn() };
    const workspaceService = {
      assertMember: jest.fn(async () => ({
        role: overrides.memberRole ?? 'owner',
      })),
    };
    const folderService = {
      assertSameWorkspace: jest.fn(async () => undefined),
    };
    const controller = new DocumentController(
      documentService as never,
      copyService as never,
      workspaceService as never,
      {} as never,
      { delete: jest.fn() } as never,
      folderService as never,
      { search: jest.fn() } as never,
    );
    return { controller, documentService, workspaceService, folderService };
  }

  it('rejects an empty id list', async () => {
    const { controller } = makeMoveController({});
    await expect(
      controller.moveDocuments(reqAs(1), { ids: [] } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('moves all documents into a folder in one call', async () => {
    const { controller, documentService, folderService } = makeMoveController({
      docs: {
        a: { id: 'a', workspaceId: 'ws1', authorID: 1 },
        b: { id: 'b', workspaceId: 'ws1', authorID: 1 },
      },
    });
    const res = await controller.moveDocuments(reqAs(1), {
      ids: ['a', 'b'],
      folderId: 'fld1',
    } as never);
    expect(res).toEqual({ moved: ['a', 'b'] });
    expect(folderService.assertSameWorkspace).toHaveBeenCalledWith(
      'fld1',
      'ws1',
    );
    expect(documentService.moveDocuments).toHaveBeenCalledWith(
      [
        { id: 'a', data: { folder: { connect: { id: 'fld1' } } } },
        { id: 'b', data: { folder: { connect: { id: 'fld1' } } } },
      ],
      expect.any(Number),
    );
  });

  it('rejects atomically when one id is not managed by the caller', async () => {
    const { controller, documentService } = makeMoveController({
      docs: {
        a: { id: 'a', workspaceId: 'ws1', authorID: 1 },
        b: { id: 'b', workspaceId: 'ws1', authorID: 999 }, // not author
      },
      memberRole: 'member', // not owner → not manager of b
    });
    await expect(
      controller.moveDocuments(reqAs(1), {
        ids: ['a', 'b'],
        folderId: 'fld1',
      } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(documentService.moveDocuments).not.toHaveBeenCalled();
  });

  it('moves folderId:null to workspace root (disconnect)', async () => {
    const { controller, documentService } = makeMoveController({
      docs: { a: { id: 'a', workspaceId: 'ws1', authorID: 1 } },
    });
    await controller.moveDocuments(reqAs(1), {
      ids: ['a'],
      folderId: null,
    } as never);
    expect(documentService.moveDocuments).toHaveBeenCalledWith(
      [{ id: 'a', data: { folder: { disconnect: true } } }],
      expect.any(Number),
    );
  });
});

describe('DocumentController.deleteDocuments', () => {
  function makeDeleteController(overrides: {
    docs?: Record<string, any>;
    trashed?: Record<string, any>;
    restoredMidway?: string[];
    memberRole?: string; // role for assertMember
  }) {
    const docs = overrides.docs ?? {};
    const trashed = overrides.trashed ?? {};
    const documentService = {
      document: jest.fn(async ({ id }: { id: string }) => docs[id] ?? null),
      documentIncludingTrashed: jest.fn(({ id }: { id: string }) =>
        Promise.resolve(docs[id] ?? trashed[id] ?? null),
      ),
      trashedDocument: jest.fn(({ id }: { id: string }) =>
        Promise.resolve(trashed[id] ?? null),
      ),
      moveDocuments: jest.fn(),
      trashDocuments: jest.fn((ids: string[]) => Promise.resolve(ids.length)),
      // Purges what is still in the trash at write time; `restoredMidway`
      // simulates a collaborator's restore landing after the gate read.
      purgeTrashedDocuments: jest.fn((ids: string[]) =>
        Promise.resolve(
          ids.filter(
            (id) => trashed[id] && !overrides.restoredMidway?.includes(id),
          ),
        ),
      ),
      deleteDocument: jest.fn(),
    };
    const copyService = { copy: jest.fn() };
    const workspaceService = {
      assertMember: jest.fn(async () => ({
        role: overrides.memberRole ?? 'owner',
      })),
    };
    const fileService = { delete: jest.fn(async () => undefined) };
    const controller = new DocumentController(
      documentService as never,
      copyService as never,
      workspaceService as never,
      {} as never,
      fileService as never,
      { assertSameWorkspace: jest.fn() } as never,
      { search: jest.fn() } as never,
    );
    return { controller, documentService, workspaceService, fileService };
  }

  it('trashes all when the caller manages every id', async () => {
    const { controller, documentService, fileService } = makeDeleteController({
      docs: {
        a: { id: 'a', workspaceId: 'ws1', authorID: 1, fileId: BLOB_ID },
        b: { id: 'b', workspaceId: 'ws1', authorID: 1, fileId: null },
      },
    });
    const res = await controller.deleteDocuments(reqAs(1), {
      ids: ['a', 'b'],
    } as never);
    expect(res).toEqual({ deleted: ['a', 'b'] });
    expect(documentService.trashDocuments).toHaveBeenCalledWith(
      ['a', 'b'],
      expect.any(Number),
    );
    expect(documentService.purgeTrashedDocuments).not.toHaveBeenCalled();
    expect(fileService.delete).not.toHaveBeenCalled();
  });

  it('deletes trashed ids for good with permanent: true', async () => {
    const { controller, documentService, fileService } = makeDeleteController({
      trashed: {
        a: {
          id: 'a',
          workspaceId: 'ws1',
          authorID: 1,
          fileId: null,
          deletedAt: TRASHED_AT,
        },
        b: {
          id: 'b',
          workspaceId: 'ws1',
          authorID: 1,
          fileId: BLOB_ID,
          deletedAt: TRASHED_AT,
        },
      },
    });
    const res = await controller.deleteDocuments(reqAs(1), {
      ids: ['a', 'b'],
      permanent: true,
    });
    expect(res).toEqual({ deleted: ['a', 'b'] });
    expect(documentService.purgeTrashedDocuments).toHaveBeenCalledWith(
      ['a', 'b'],
      expect.any(Number),
    );
    expect(documentService.trashDocuments).not.toHaveBeenCalled();
    expect(fileService.delete).toHaveBeenCalledWith(BLOB_ID);
  });

  // Empty trash from a stale page: `a` is live again, so the whole request is
  // refused before anything is destroyed.
  it('refuses a permanent delete that names a live id', async () => {
    const { controller, documentService, fileService } = makeDeleteController({
      docs: {
        a: { id: 'a', workspaceId: 'ws1', authorID: 1, fileId: BLOB_ID },
      },
      trashed: {
        b: { id: 'b', workspaceId: 'ws1', authorID: 1, deletedAt: TRASHED_AT },
      },
    });
    await expect(
      controller.deleteDocuments(reqAs(1), {
        ids: ['a', 'b'],
        permanent: true,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(documentService.purgeTrashedDocuments).not.toHaveBeenCalled();
    expect(fileService.delete).not.toHaveBeenCalled();
  });

  it('spares an id restored after the gate, blob included', async () => {
    const { controller, fileService } = makeDeleteController({
      trashed: {
        a: {
          id: 'a',
          workspaceId: 'ws1',
          authorID: 1,
          fileId: BLOB_ID,
          deletedAt: TRASHED_AT,
        },
        b: { id: 'b', workspaceId: 'ws1', authorID: 1, deletedAt: TRASHED_AT },
      },
      restoredMidway: ['a'],
    });
    const res = await controller.deleteDocuments(reqAs(1), {
      ids: ['a', 'b'],
      permanent: true,
    });
    expect(res).toEqual({ deleted: ['b'] });
    expect(fileService.delete).not.toHaveBeenCalled();
  });

  it('refuses to trash an id that is already in the trash', async () => {
    const { controller, documentService } = makeDeleteController({
      docs: { a: { id: 'a', workspaceId: 'ws1', authorID: 1 } },
      trashed: { b: { id: 'b', workspaceId: 'ws1', authorID: 1 } },
    });
    await expect(
      controller.deleteDocuments(reqAs(1), { ids: ['a', 'b'] } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(documentService.trashDocuments).not.toHaveBeenCalled();
  });

  it('rejects atomically when one id is not managed', async () => {
    const { controller, documentService } = makeDeleteController({
      docs: {
        a: { id: 'a', workspaceId: 'ws1', authorID: 1 },
        b: { id: 'b', workspaceId: 'ws1', authorID: 999 },
      },
      memberRole: 'member',
    });
    await expect(
      controller.deleteDocuments(reqAs(1), { ids: ['a', 'b'] } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(documentService.trashDocuments).not.toHaveBeenCalled();
  });
});

describe('DocumentController.copyDocument', () => {
  function makeCopyController(doc: unknown, role = 'member') {
    const documentService = { document: jest.fn(async () => doc) };
    const copyService = {
      copy: jest.fn(async () => ({ id: 'copy-1', title: 'Report (copy)' })),
    };
    const workspaceService = {
      assertMember: jest.fn(async () => ({ role })),
    };
    const controller = new DocumentController(
      documentService as never,
      copyService as never,
      workspaceService as never,
      {} as never,
      { delete: jest.fn() } as never,
      { assertSameWorkspace: jest.fn() } as never,
      { search: jest.fn() } as never,
    );
    return { controller, documentService, copyService, workspaceService };
  }

  it('404s an unknown document', async () => {
    const { controller, copyService } = makeCopyController(null);
    await expect(
      controller.copyDocument(reqAs(MEMBER), 'nope'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(copyService.copy).not.toHaveBeenCalled();
  });

  // The whole point of the copy gate: a plain member who owns nothing may
  // still duplicate a document they can read, because the source is untouched.
  it('lets a plain member copy a document they do not own', async () => {
    const source = {
      id: 'doc-1',
      title: 'Report',
      workspaceId: WS,
      authorID: AUTHOR,
    };
    const { controller, copyService, workspaceService } =
      makeCopyController(source);
    await expect(
      controller.copyDocument(reqAs(MEMBER), 'doc-1'),
    ).resolves.toMatchObject({ id: 'copy-1' });
    expect(workspaceService.assertMember).toHaveBeenCalledWith(WS, MEMBER);
    // The copier — not the source's author — owns the copy.
    expect(copyService.copy).toHaveBeenCalledWith(source, MEMBER);
  });
});

describe('DocumentController.removeSamples', () => {
  const WS = '11111111-1111-1111-1111-111111111111';
  type Row = {
    id: string;
    workspaceId: string;
    sampleKey: string | null;
    deletedAt: Date | null;
  };

  function makeController(role: 'owner' | 'member' | null, rows: Row[]) {
    const documentService = {
      // Live-only, like the real `DocumentService.documents`.
      documents: jest.fn(
        ({
          where,
        }: {
          where: { workspaceId: string; sampleKey: { not: null } };
        }) =>
          Promise.resolve(
            rows.filter(
              (r) =>
                r.workspaceId === where.workspaceId &&
                r.sampleKey !== null &&
                r.deletedAt === null,
            ),
          ),
      ),
      trashDocuments: jest.fn((ids: string[]) => {
        let count = 0;
        for (const row of rows) {
          if (ids.includes(row.id) && row.deletedAt === null) {
            row.deletedAt = new Date();
            count++;
          }
        }
        return Promise.resolve(count);
      }),
    };
    const workspaceService = {
      resolveId: jest.fn((idOrSlug: string) =>
        Promise.resolve(idOrSlug === 'ada-s-workspace' ? WS : idOrSlug),
      ),
      assertMember: jest.fn(() =>
        role
          ? Promise.resolve({ role })
          : Promise.reject(
              new ForbiddenException('Not a member of this workspace'),
            ),
      ),
    };
    const ctrl = new DocumentController(
      documentService as never,
      { copy: jest.fn() } as never,
      workspaceService as never,
      { getSummaries: jest.fn() } as never,
      { getObject: jest.fn() } as never,
      { assertSameWorkspace: jest.fn() } as never,
      { search: jest.fn() } as never,
    );
    return { ctrl, documentService };
  }

  const rows = (): Row[] => [
    { id: 'welcome', workspaceId: WS, sampleKey: 'welcome', deletedAt: null },
    { id: 'mine', workspaceId: WS, sampleKey: null, deletedAt: null },
    { id: 'other', workspaceId: 'ws-2', sampleKey: 'welcome', deletedAt: null },
  ];

  it('lets the owner trash the samples and nothing else', async () => {
    const data = rows();
    const { ctrl, documentService } = makeController('owner', data);

    await expect(ctrl.removeSamples('ada-s-workspace', req)).resolves.toEqual({
      removed: 1,
    });

    expect(documentService.documents).toHaveBeenCalledWith({
      where: { workspaceId: WS, sampleKey: { not: null } },
    });
    expect(documentService.trashDocuments).toHaveBeenCalledWith(['welcome'], 1);
    expect(data.map((r) => [r.id, r.deletedAt !== null])).toEqual([
      ['welcome', true],
      ['mine', false],
      ['other', false],
    ]);
  });

  it('is idempotent: a second call removes nothing', async () => {
    const { ctrl } = makeController('owner', rows());

    await ctrl.removeSamples(WS, req);
    await expect(ctrl.removeSamples(WS, req)).resolves.toEqual({ removed: 0 });
  });

  it('refuses a plain member with 403', async () => {
    const { ctrl, documentService } = makeController('member', rows());

    await expect(ctrl.removeSamples(WS, req)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(documentService.trashDocuments).not.toHaveBeenCalled();
  });

  it('answers a non-member with 404', async () => {
    const { ctrl, documentService } = makeController(null, rows());

    await expect(ctrl.removeSamples(WS, req)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(documentService.documents).not.toHaveBeenCalled();
    expect(documentService.trashDocuments).not.toHaveBeenCalled();
  });
});

describe('DocumentController thumbnails', () => {
  const SM_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1.webp';
  const LG_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2.webp';
  const OLD_SM = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1.webp';
  const OLD_LG = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb2.webp';
  const AT = new Date('2026-12-13T00:00:00Z');
  const HASH = 'YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw==';
  const CARD_ID = 'cccccccc-cccc-cccc-cccc-ccccccccccc1.jpg';
  const OLD_CARD = 'dddddddd-dddd-dddd-dddd-ddddddddddd1.jpg';
  const KEY = 'sheet_Q3-plan_v2';
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
  const WEBP = Buffer.concat([
    Buffer.from('RIFF'),
    Buffer.alloc(4),
    Buffer.from('WEBPVP8 '),
  ]);

  function webp(bytes = WEBP) {
    return { buffer: bytes, mimetype: 'image/webp', size: bytes.length };
  }

  let documentService: {
    document: jest.Mock;
    setThumbnail: jest.Mock;
    setShareCard: jest.Mock;
    listDocumentsWithAuthor: jest.Mock;
    trashedDocument: jest.Mock;
    purgeTrashedDocument: jest.Mock;
    purgeTrashedDocuments: jest.Mock;
  };
  let fileService: { upload: jest.Mock; delete: jest.Mock };
  let workspaceService: {
    assertMember: jest.Mock;
    resolveId: jest.Mock;
  };
  let controller: DocumentController;

  beforeEach(() => {
    documentService = {
      document: jest.fn().mockResolvedValue({
        id: 'doc-1',
        workspaceId: WS,
        authorID: AUTHOR,
      }),
      setThumbnail: jest.fn().mockResolvedValue({
        doc: { id: 'doc-1', thumbnailAt: AT },
        previous: [OLD_SM, OLD_LG],
      }),
      setShareCard: jest.fn().mockResolvedValue({
        doc: { id: 'doc-1', shareCardAt: AT },
        previous: [OLD_CARD],
      }),
      listDocumentsWithAuthor: jest.fn(),
      trashedDocument: jest.fn(),
      purgeTrashedDocument: jest.fn().mockResolvedValue(true),
      purgeTrashedDocuments: jest.fn(),
    };
    let next = 0;
    fileService = {
      upload: jest.fn(() =>
        Promise.resolve({ id: [SM_ID, LG_ID][next++], size: 1, mimeType: '' }),
      ),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    workspaceService = {
      assertMember: jest.fn().mockResolvedValue({ role: 'member' }),
      resolveId: jest.fn((id: string) => Promise.resolve(id)),
    };
    controller = new DocumentController(
      documentService as never,
      { copy: jest.fn() } as never,
      workspaceService as never,
      { getEditors: jest.fn().mockResolvedValue(new Map()) } as never,
      fileService as never,
      { assertSameWorkspace: jest.fn() } as never,
      { search: jest.fn() } as never,
    );
  });

  describe('putThumbnail', () => {
    it('stores both renditions, then deletes the ones they replaced', async () => {
      const result = await controller.putThumbnail(
        reqAs(MEMBER),
        'doc-1',
        { sm: [webp()], lg: [webp()] },
        HASH,
      );
      expect(result).toEqual({
        thumbnailVersion: AT.toISOString(),
        thumbnailHash: HASH,
      });
      expect(fileService.upload).toHaveBeenCalledWith(
        WEBP,
        'image/webp',
        'thumbnail-sm.webp',
      );
      expect(documentService.setThumbnail).toHaveBeenCalledWith('doc-1', {
        smId: SM_ID,
        lgId: LG_ID,
        hash: HASH,
      });
      expect(fileService.delete.mock.calls).toEqual([[OLD_SM], [OLD_LG]]);
    });

    it('is gated on workspace membership, like a rename', async () => {
      workspaceService.assertMember.mockRejectedValue(new ForbiddenException());
      await expect(
        controller.putThumbnail(
          reqAs(MEMBER),
          'doc-1',
          { sm: [webp()], lg: [webp()] },
          HASH,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(fileService.upload).not.toHaveBeenCalled();
    });

    it('404s for a missing or trashed document', async () => {
      documentService.document.mockResolvedValue(null);
      await expect(
        controller.putThumbnail(
          reqAs(MEMBER),
          'doc-1',
          { sm: [webp()], lg: [webp()] },
          HASH,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(fileService.upload).not.toHaveBeenCalled();
    });

    it('rejects a missing rendition, an oversized sm and a bad hash', async () => {
      const big = Buffer.concat([WEBP, Buffer.alloc(64 * 1024)]);
      for (const [files, hash] of [
        [{ lg: [webp()] }, HASH],
        [{ sm: [webp(big)], lg: [webp()] }, HASH],
        [{ sm: [webp()], lg: [webp()] }, 'not base64!'],
        [{ sm: [webp()], lg: [webp()] }, undefined],
      ] as const) {
        await expect(
          controller.putThumbnail(reqAs(MEMBER), 'doc-1', files as never, hash),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(fileService.upload).not.toHaveBeenCalled();
    });

    it('rejects a disallowed type and bytes that do not match the type', async () => {
      const gif = {
        buffer: Buffer.from('GIF89a'),
        mimetype: 'image/gif',
        size: 6,
      };
      const htmlAsPng = {
        buffer: Buffer.from('<html><script>'),
        mimetype: 'image/png',
        size: 14,
      };
      for (const bad of [gif, htmlAsPng]) {
        await expect(
          controller.putThumbnail(
            reqAs(MEMBER),
            'doc-1',
            { sm: [bad], lg: [webp()] },
            HASH,
          ),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(fileService.upload).not.toHaveBeenCalled();
    });

    it('discards the new blobs when the document was trashed mid-upload', async () => {
      documentService.setThumbnail.mockResolvedValue(null);
      await expect(
        controller.putThumbnail(
          reqAs(MEMBER),
          'doc-1',
          { sm: [webp()], lg: [webp()] },
          HASH,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(fileService.delete.mock.calls).toEqual([[SM_ID], [LG_ID]]);
    });

    it('discards the stored sm when the lg upload fails', async () => {
      fileService.upload
        .mockReset()
        .mockResolvedValueOnce({ id: SM_ID, size: 1, mimeType: '' })
        .mockRejectedValueOnce(new Error('s3 down'));
      await expect(
        controller.putThumbnail(
          reqAs(MEMBER),
          'doc-1',
          { sm: [webp()], lg: [webp()] },
          HASH,
        ),
      ).rejects.toThrow('s3 down');
      expect(documentService.setThumbnail).not.toHaveBeenCalled();
      expect(fileService.delete.mock.calls).toEqual([[SM_ID]]);
    });
  });

  describe('putShareCard', () => {
    function jpeg(bytes = JPEG) {
      return { buffer: bytes, mimetype: 'image/jpeg', size: bytes.length };
    }

    beforeEach(() => {
      fileService.upload.mockReset().mockResolvedValue({
        id: CARD_ID,
        size: 1,
        mimeType: 'image/jpeg',
      });
    });

    it('stores the card, then deletes the one it replaced', async () => {
      const result = await controller.putShareCard(
        reqAs(MEMBER),
        'doc-1',
        { card: [jpeg()] },
        KEY,
      );
      expect(result).toEqual({ shareCardKey: KEY });
      expect(fileService.upload).toHaveBeenCalledWith(
        JPEG,
        'image/jpeg',
        'share-card.jpg',
      );
      expect(documentService.setShareCard).toHaveBeenCalledWith('doc-1', {
        blobId: CARD_ID,
        key: KEY,
      });
      expect(fileService.delete.mock.calls).toEqual([[OLD_CARD]]);
    });

    it('accepts a PNG card', async () => {
      const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
      await controller.putShareCard(
        reqAs(MEMBER),
        'doc-1',
        { card: [{ buffer: png, mimetype: 'image/png', size: png.length }] },
        KEY,
      );
      expect(fileService.upload).toHaveBeenCalledWith(
        png,
        'image/png',
        'share-card.png',
      );
    });

    it('is gated on workspace membership', async () => {
      workspaceService.assertMember.mockRejectedValue(new ForbiddenException());
      await expect(
        controller.putShareCard(reqAs(999), 'doc-1', { card: [jpeg()] }, KEY),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(fileService.upload).not.toHaveBeenCalled();
    });

    it('404s for a missing or trashed document', async () => {
      documentService.document.mockResolvedValue(null);
      await expect(
        controller.putShareCard(
          reqAs(MEMBER),
          'doc-1',
          { card: [jpeg()] },
          KEY,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(fileService.upload).not.toHaveBeenCalled();
    });

    it.each([
      ['a missing card', {}, KEY],
      ['a WebP card', { card: [webp()] }, KEY],
      [
        'bytes that do not match the type',
        {
          card: [
            {
              buffer: Buffer.from('<html><script>'),
              mimetype: 'image/jpeg',
              size: 14,
            },
          ],
        },
        KEY,
      ],
      [
        'a card over 400 KB',
        { card: [jpeg(Buffer.concat([JPEG, Buffer.alloc(400 * 1024)]))] },
        KEY,
      ],
      ['a missing key', { card: [jpeg()] }, undefined],
      ['an empty key', { card: [jpeg()] }, ''],
      ['a key over 64 chars', { card: [jpeg()] }, 'a'.repeat(65)],
      ['a key with other characters', { card: [jpeg()] }, 'a b/c'],
    ])('rejects %s', async (_label, files, key) => {
      await expect(
        controller.putShareCard(reqAs(MEMBER), 'doc-1', files as never, key),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(fileService.upload).not.toHaveBeenCalled();
    });

    it('accepts a 64-char key and a card of exactly 400 KB', async () => {
      const max = jpeg(Buffer.concat([JPEG, Buffer.alloc(400 * 1024 - 6)]));
      await expect(
        controller.putShareCard(
          reqAs(MEMBER),
          'doc-1',
          { card: [max] },
          'a'.repeat(64),
        ),
      ).resolves.toEqual({ shareCardKey: 'a'.repeat(64) });
    });

    it('discards the new blob when the document was trashed mid-upload', async () => {
      documentService.setShareCard.mockResolvedValue(null);
      await expect(
        controller.putShareCard(
          reqAs(MEMBER),
          'doc-1',
          { card: [jpeg()] },
          KEY,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(fileService.delete.mock.calls).toEqual([[CARD_ID]]);
    });

    it('discards the new blob when the row write fails', async () => {
      documentService.setShareCard.mockRejectedValue(new Error('db down'));
      await expect(
        controller.putShareCard(
          reqAs(MEMBER),
          'doc-1',
          { card: [jpeg()] },
          KEY,
        ),
      ).rejects.toThrow('db down');
      expect(fileService.delete.mock.calls).toEqual([[CARD_ID]]);
    });

    it('deletes nothing when the upload itself fails', async () => {
      fileService.upload.mockRejectedValue(new Error('s3 down'));
      await expect(
        controller.putShareCard(
          reqAs(MEMBER),
          'doc-1',
          { card: [jpeg()] },
          KEY,
        ),
      ).rejects.toThrow('s3 down');
      expect(documentService.setShareCard).not.toHaveBeenCalled();
      expect(fileService.delete).not.toHaveBeenCalled();
    });
  });

  it('lists shareCardKey, never the share card blob id', async () => {
    documentService.listDocumentsWithAuthor.mockResolvedValue([
      {
        id: 'with',
        type: 'sheet',
        workspaceId: WS,
        authorID: AUTHOR,
        updatedAt: new Date(0),
        shareCardId: CARD_ID,
        shareCardKey: KEY,
        shareCardAt: AT,
      },
      {
        id: 'without',
        type: 'sheet',
        workspaceId: WS,
        authorID: AUTHOR,
        updatedAt: new Date(0),
        shareCardId: null,
        shareCardKey: null,
        shareCardAt: null,
      },
    ]);
    const rows = await controller.findByWorkspace(WS, reqAs(AUTHOR));
    expect(rows[0]).toMatchObject({ shareCardKey: KEY });
    expect(rows[1]).toMatchObject({ shareCardKey: null });
    for (const row of rows) {
      expect(row).not.toHaveProperty('shareCardId');
      expect(row).not.toHaveProperty('shareCardAt');
    }
  });

  it('deletes the share card blob with a bulk permanent delete', async () => {
    workspaceService.assertMember.mockResolvedValue({ role: 'owner' });
    documentService.trashedDocument.mockResolvedValue({
      id: 'doc-1',
      workspaceId: WS,
      authorID: AUTHOR,
      fileId: null,
      thumbnailSmId: null,
      thumbnailLgId: null,
      shareCardId: CARD_ID,
      deletedAt: TRASHED_AT,
    });
    documentService.purgeTrashedDocuments.mockResolvedValue(['doc-1']);
    await controller.deleteDocuments(reqAs(OWNER), {
      ids: ['doc-1'],
      permanent: true,
    });
    expect(fileService.delete.mock.calls).toEqual([[CARD_ID]]);
  });

  it('lists thumbnailVersion and thumbnailHash, never the blob ids', async () => {
    documentService.listDocumentsWithAuthor.mockResolvedValue([
      {
        id: 'with',
        type: 'image',
        workspaceId: WS,
        authorID: AUTHOR,
        updatedAt: new Date(0),
        thumbnailSmId: SM_ID,
        thumbnailLgId: LG_ID,
        thumbnailHash: HASH,
        thumbnailAt: AT,
      },
      {
        id: 'without',
        type: 'sheet',
        workspaceId: WS,
        authorID: AUTHOR,
        updatedAt: new Date(0),
        thumbnailSmId: null,
        thumbnailLgId: null,
        thumbnailHash: null,
        thumbnailAt: null,
      },
    ]);
    const rows = await controller.findByWorkspace(WS, reqAs(AUTHOR));
    expect(rows[0]).toMatchObject({
      thumbnailVersion: AT.toISOString(),
      thumbnailHash: HASH,
    });
    expect(rows[1]).toMatchObject({
      thumbnailVersion: null,
      thumbnailHash: null,
    });
    for (const row of rows) {
      expect(row).not.toHaveProperty('thumbnailSmId');
      expect(row).not.toHaveProperty('thumbnailLgId');
      expect(row).not.toHaveProperty('thumbnailAt');
    }
  });

  it('lists the workspace-wide recents across folders, clamped', async () => {
    documentService.listDocumentsWithAuthor.mockResolvedValue([]);
    await controller.findRecentByWorkspace(WS, reqAs(AUTHOR));
    await controller.findRecentByWorkspace(WS, reqAs(AUTHOR), '500');
    await controller.findRecentByWorkspace(WS, reqAs(AUTHOR), '0');
    const calls = (
      documentService.listDocumentsWithAuthor.mock.calls as Array<
        [{ where: object; take: number }]
      >
    ).map(([args]) => args);
    // No folder filter: every folder's documents compete.
    expect(calls[0].where).toEqual({ workspaceId: WS });
    expect(calls.map((c) => c.take)).toEqual([6, 24, 1]);
  });

  it('deletes the thumbnail and share card blobs with a permanent delete', async () => {
    workspaceService.assertMember.mockResolvedValue({ role: 'owner' });
    documentService.trashedDocument.mockResolvedValue({
      id: 'doc-1',
      workspaceId: WS,
      authorID: AUTHOR,
      fileId: BLOB_ID,
      thumbnailSmId: SM_ID,
      thumbnailLgId: LG_ID,
      shareCardId: CARD_ID,
      deletedAt: TRASHED_AT,
    });
    await controller.deleteDocument(reqAs(OWNER), 'doc-1', 'true');
    expect(fileService.delete.mock.calls).toEqual([
      [BLOB_ID],
      [SM_ID],
      [LG_ID],
      [CARD_ID],
    ]);
  });
});
