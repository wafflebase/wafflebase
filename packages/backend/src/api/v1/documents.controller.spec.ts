import {
  BadRequestException,
  ForbiddenException,
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Server } from 'http';
import * as request from 'supertest';
import { ApiV1DocumentsController } from './documents.controller';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { DocumentService } from '../../document/document.service';
import { DocumentCopyService } from '../../document/document-copy.service';
import { FolderService } from '../../folder/folder.service';
import { WorkspaceService } from '../../workspace/workspace.service';
import { YorkieAdminService } from '../../yorkie/yorkie-admin.service';
import { yorkieDocKey } from '../../yorkie/yorkie-doc-key';
import { FileService } from '../../file/file.service';
import { DocumentSearchService } from '../../document/document-search';

const WS = 'ws-1';
const AUTHOR = 1;
const OWNER = 2;
const MEMBER = 3;

describe('ApiV1DocumentsController.remove permissions', () => {
  let controller: ApiV1DocumentsController;
  let documentService: {
    document: jest.Mock;
    documentIncludingTrashed: jest.Mock;
    trashDocuments: jest.Mock;
    restoreDocument: jest.Mock;
    trashedDocument: jest.Mock;
    purgeTrashedDocument: jest.Mock;
  };
  let workspaceService: { assertMember: jest.Mock };
  let fileService: { delete: jest.Mock };

  const live = {
    id: 'doc-1',
    workspaceId: WS,
    authorID: AUTHOR,
    deletedAt: null,
  };
  const trashedAt = new Date('2026-11-14T00:00:00Z');

  beforeEach(() => {
    documentService = {
      document: jest.fn().mockResolvedValue(live),
      documentIncludingTrashed: jest
        .fn()
        .mockResolvedValue({ ...live, deletedAt: trashedAt }),
      trashDocuments: jest.fn().mockResolvedValue(1),
      restoreDocument: jest.fn().mockResolvedValue(live),
      trashedDocument: jest
        .fn()
        .mockResolvedValue({ ...live, deletedAt: trashedAt }),
      purgeTrashedDocument: jest.fn().mockResolvedValue(true),
    };
    workspaceService = {
      assertMember: jest.fn().mockResolvedValue({ role: 'member' }),
    };
    fileService = { delete: jest.fn().mockResolvedValue(undefined) };
    controller = new ApiV1DocumentsController(
      documentService as never,
      { getEditors: jest.fn() } as never,
      workspaceService as never,
      fileService as never,
      { copy: jest.fn() } as never,
      { assertSameWorkspace: jest.fn() } as never,
      { search: jest.fn() } as never,
    );
  });

  const req = (userId: number, isApiKey = false, scopes?: string[]) =>
    ({ user: { id: userId, isApiKey, scopes } }) as never;

  it('forbids a plain member from deleting a document they do not own', async () => {
    workspaceService.assertMember.mockResolvedValue({ role: 'member' });
    await expect(
      controller.remove(WS, 'doc-1', req(MEMBER)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(documentService.trashDocuments).not.toHaveBeenCalled();
    expect(documentService.purgeTrashedDocument).not.toHaveBeenCalled();
  });

  it('lets the workspace owner trash any document', async () => {
    workspaceService.assertMember.mockResolvedValue({ role: 'owner' });
    await expect(
      controller.remove(WS, 'doc-1', req(OWNER)),
    ).resolves.toMatchObject({ id: 'doc-1', deletedAt: trashedAt });
    expect(documentService.trashDocuments).toHaveBeenCalledWith(
      ['doc-1'],
      expect.any(Number),
    );
    expect(documentService.purgeTrashedDocument).not.toHaveBeenCalled();
  });

  it('lets the document author trash their own document', async () => {
    workspaceService.assertMember.mockResolvedValue({ role: 'member' });
    await expect(
      controller.remove(WS, 'doc-1', req(AUTHOR)),
    ).resolves.toMatchObject({ id: 'doc-1' });
    expect(documentService.trashDocuments).toHaveBeenCalledWith(
      ['doc-1'],
      expect.any(Number),
    );
  });

  it('lets an API key minted by an owner delete any document', async () => {
    workspaceService.assertMember.mockResolvedValue({ role: 'owner' });
    await expect(
      controller.remove(WS, 'doc-1', req(OWNER, true, ['read', 'write'])),
    ).resolves.toMatchObject({ id: 'doc-1' });
    expect(workspaceService.assertMember).toHaveBeenCalledWith(WS, OWNER);
  });

  // A key carries its minter's authority as it stands now, not as it stood at
  // mint time — otherwise removing somebody from a workspace would leave every
  // key they ever minted deleting documents.
  it('forbids an API key whose minter is no longer a manager', async () => {
    workspaceService.assertMember.mockResolvedValue({ role: 'member' });
    await expect(
      controller.remove(WS, 'doc-1', req(MEMBER, true, ['read', 'write'])),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(documentService.trashDocuments).not.toHaveBeenCalled();
    expect(documentService.purgeTrashedDocument).not.toHaveBeenCalled();
  });

  // A read-scoped key is refused before this handler runs — see
  // `api-key-write-scope.guard.spec.ts`, which covers every mutating method
  // and asserts the guard is mounted on this controller.

  it('answers 404 when trashing a document that is already in the trash', async () => {
    documentService.document.mockResolvedValue(null);
    await expect(
      controller.remove(WS, 'doc-1', req(AUTHOR)),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(documentService.trashDocuments).not.toHaveBeenCalled();
  });

  it('keeps the blob when a blob-backed document is only trashed', async () => {
    documentService.document.mockResolvedValue({
      ...live,
      fileId: '11111111-2222-3333-4444-555555555555.zip',
    });
    await controller.remove(WS, 'doc-1', req(AUTHOR));
    expect(fileService.delete).not.toHaveBeenCalled();
  });

  it('permanently deletes a trashed document and its blob with ?permanent=true', async () => {
    const fileId = '11111111-2222-3333-4444-555555555555.zip';
    documentService.trashedDocument.mockResolvedValue({
      ...live,
      deletedAt: trashedAt,
      fileId,
    });
    await controller.remove(WS, 'doc-1', req(AUTHOR), 'true');
    expect(documentService.trashedDocument).toHaveBeenCalledWith({
      id: 'doc-1',
      workspaceId: WS,
    });
    expect(documentService.purgeTrashedDocument).toHaveBeenCalledWith(
      'doc-1',
      expect.any(Number),
    );
    expect(documentService.trashDocuments).not.toHaveBeenCalled();
    expect(fileService.delete).toHaveBeenCalledWith(fileId);
  });

  it('treats any permanent value other than "true" as a trash', async () => {
    await controller.remove(WS, 'doc-1', req(AUTHOR), '1');
    expect(documentService.trashDocuments).toHaveBeenCalled();
    expect(documentService.purgeTrashedDocument).not.toHaveBeenCalled();
  });

  it('does not attempt a blob delete for a CRDT document', async () => {
    await controller.remove(WS, 'doc-1', req(AUTHOR), 'true');
    expect(fileService.delete).not.toHaveBeenCalled();
  });

  it('answers 404 for a permanent delete of a live document', async () => {
    documentService.trashedDocument.mockResolvedValue(null);
    await expect(
      controller.remove(WS, 'doc-1', req(AUTHOR), 'true'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(documentService.purgeTrashedDocument).not.toHaveBeenCalled();
    expect(fileService.delete).not.toHaveBeenCalled();
  });

  it('keeps the blob when a restore wins the race to the delete', async () => {
    documentService.trashedDocument.mockResolvedValue({
      ...live,
      deletedAt: trashedAt,
      fileId: '11111111-2222-3333-4444-555555555555.zip',
    });
    documentService.purgeTrashedDocument.mockResolvedValue(false);
    await expect(
      controller.remove(WS, 'doc-1', req(AUTHOR), 'true'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(fileService.delete).not.toHaveBeenCalled();
  });

  it('still deletes the document when blob cleanup fails', async () => {
    documentService.trashedDocument.mockResolvedValue({
      ...live,
      deletedAt: trashedAt,
      fileId: '11111111-2222-3333-4444-555555555555.zip',
    });
    fileService.delete.mockRejectedValue(new Error('s3 down'));
    await expect(
      controller.remove(WS, 'doc-1', req(AUTHOR), 'true'),
    ).resolves.toMatchObject({ id: 'doc-1' });
  });

  describe('restore', () => {
    it('restores a trashed document for its manager', async () => {
      await expect(
        controller.restore(WS, 'doc-1', req(AUTHOR)),
      ).resolves.toMatchObject({ id: 'doc-1', deletedAt: null });
      expect(documentService.restoreDocument).toHaveBeenCalledWith(
        'doc-1',
        expect.any(Number),
      );
    });

    it('answers 404 for a live document', async () => {
      documentService.documentIncludingTrashed.mockResolvedValue(live);
      await expect(
        controller.restore(WS, 'doc-1', req(AUTHOR)),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(documentService.restoreDocument).not.toHaveBeenCalled();
    });

    it('answers 404 for a missing document', async () => {
      documentService.documentIncludingTrashed.mockResolvedValue(null);
      await expect(
        controller.restore(WS, 'doc-1', req(AUTHOR)),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('forbids a plain member who does not own the document', async () => {
      await expect(
        controller.restore(WS, 'doc-1', req(MEMBER)),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(documentService.restoreDocument).not.toHaveBeenCalled();
    });
  });
});

describe('ApiV1DocumentsController.list editors', () => {
  let controller: ApiV1DocumentsController;
  let documentService: { documents: jest.Mock };
  let yorkieAdminService: { getEditors: jest.Mock };

  const docs = [
    { id: 'doc-1', type: 'sheet', workspaceId: WS },
    { id: 'doc-2', type: 'doc', workspaceId: WS },
  ];
  const alice = { username: 'alice' };
  // As listed: the internal thumbnail columns become the public fields.
  const listed = docs.map((d) => ({
    ...d,
    thumbnailVersion: null,
    thumbnailHash: null,
    shareCardKey: null,
  }));

  beforeEach(() => {
    documentService = { documents: jest.fn().mockResolvedValue(docs) };
    yorkieAdminService = {
      // Keyed by `yorkieDocKey`: only doc-1 has someone in it.
      getEditors: jest
        .fn()
        .mockResolvedValue(
          new Map([[yorkieDocKey('sheet', 'doc-1'), [alice]]]),
        ),
    };
    controller = new ApiV1DocumentsController(
      documentService as never,
      yorkieAdminService as never,
      { assertMember: jest.fn() } as never,
      { delete: jest.fn() } as never,
      { copy: jest.fn() } as never,
      { assertSameWorkspace: jest.fn() } as never,
      { search: jest.fn() } as never,
    );
  });

  // Resolving editors costs Yorkie a cluster RPC and a document rebuild per
  // key, and API/CLI callers never render them — so a plain list must not
  // reach Yorkie at all.
  it('does not ask Yorkie for editors by default', async () => {
    await expect(controller.list(WS)).resolves.toEqual(listed);
    expect(yorkieAdminService.getEditors).not.toHaveBeenCalled();
  });

  it('ignores an include list that does not name editors', async () => {
    await expect(controller.list(WS, 'author')).resolves.toEqual(listed);
    expect(yorkieAdminService.getEditors).not.toHaveBeenCalled();
  });

  it('merges editors when asked with include=editors', async () => {
    const rows = await controller.list(WS, 'editors');
    expect(yorkieAdminService.getEditors).toHaveBeenCalledWith([
      yorkieDocKey('sheet', 'doc-1'),
      yorkieDocKey('doc', 'doc-2'),
    ]);
    expect(rows).toEqual([{ ...listed[0], editors: [alice] }, listed[1]]);
  });

  it('accepts editors anywhere in a comma-separated include list', async () => {
    const rows = await controller.list(WS, 'author, editors');
    expect(rows).toEqual([{ ...listed[0], editors: [alice] }, listed[1]]);
  });

  it('accepts editors from a repeated include param', async () => {
    const rows = await controller.list(WS, ['author', 'editors']);
    expect(rows).toEqual([{ ...listed[0], editors: [alice] }, listed[1]]);
  });

  // `?include[x]=editors` reaches the handler as an object; it must be
  // ignored rather than crash the list with a 500.
  it('ignores a non-string include value', async () => {
    await expect(controller.list(WS, { x: 'editors' })).resolves.toEqual(
      listed,
    );
    await expect(controller.list(WS, [['editors']])).resolves.toEqual(listed);
    expect(yorkieAdminService.getEditors).not.toHaveBeenCalled();
  });

  // The editors lookup covers only the first MAX_SUMMARY_KEYS keys, so the
  // likeliest-edited documents must come first.
  it('lists most recently updated first', async () => {
    await controller.list(WS);
    expect(documentService.documents).toHaveBeenCalledWith({
      where: { workspaceId: WS },
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
    });
  });

  it('never exposes the internal thumbnail blob ids', async () => {
    documentService.documents.mockResolvedValue([
      {
        ...docs[0],
        thumbnailSmId: 'sm-id',
        thumbnailLgId: 'lg-id',
        thumbnailHash: 'aGFzaA==',
        thumbnailAt: new Date('2026-12-13T00:00:00.000Z'),
      },
    ]);
    const [row] = await controller.list(WS);
    expect(row).not.toHaveProperty('thumbnailSmId');
    expect(row).not.toHaveProperty('thumbnailLgId');
    expect(row).toMatchObject({
      thumbnailVersion: '2026-12-13T00:00:00.000Z',
      thumbnailHash: 'aGFzaA==',
    });
  });

  it('skips Yorkie for an empty workspace even when asked', async () => {
    documentService.documents.mockResolvedValue([]);
    await expect(controller.list(WS, 'editors')).resolves.toEqual([]);
    expect(yorkieAdminService.getEditors).not.toHaveBeenCalled();
  });
});

describe('ApiV1DocumentsController.list search and type filter', () => {
  let controller: ApiV1DocumentsController;
  let documentService: { documents: jest.Mock };
  let searchService: { search: jest.Mock };
  let yorkieAdminService: { getEditors: jest.Mock };

  const hit = {
    id: 'doc-9',
    type: 'doc',
    workspaceId: WS,
    title: 'Roadmap',
    author: { id: 1, username: 'alice', email: 'a@example.com' },
  };

  beforeEach(() => {
    documentService = { documents: jest.fn().mockResolvedValue([]) };
    searchService = {
      search: jest.fn().mockResolvedValue({ documents: [hit], hasMore: false }),
    };
    yorkieAdminService = { getEditors: jest.fn().mockResolvedValue(new Map()) };
    controller = new ApiV1DocumentsController(
      documentService as never,
      yorkieAdminService as never,
      { assertMember: jest.fn() } as never,
      { delete: jest.fn() } as never,
      { copy: jest.fn() } as never,
      { assertSameWorkspace: jest.fn() } as never,
      searchService as never,
    );
  });

  it('runs the title search for ?q= and returns rows in the list shape', async () => {
    const rows = await controller.list(WS, undefined, '  road ', 'doc,note');
    expect(searchService.search).toHaveBeenCalledWith(WS, {
      q: 'road',
      types: 'doc,note',
      limit: undefined,
    });
    expect(documentService.documents).not.toHaveBeenCalled();
    expect(rows).toEqual([
      {
        id: 'doc-9',
        type: 'doc',
        workspaceId: WS,
        title: 'Roadmap',
        thumbnailVersion: null,
        thumbnailHash: null,
        shareCardKey: null,
      },
    ]);
  });

  it('passes a valid ?limit= and 400s an out-of-range one', async () => {
    await controller.list(WS, undefined, 'road', undefined, '5');
    expect(searchService.search).toHaveBeenLastCalledWith(WS, {
      q: 'road',
      types: undefined,
      limit: 5,
    });
    await expect(
      controller.list(WS, undefined, 'road', undefined, '500'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('keeps the plain list for an empty or non-string q', async () => {
    await controller.list(WS, undefined, '   ');
    await controller.list(WS, undefined, { x: 'y' });
    expect(searchService.search).not.toHaveBeenCalled();
    expect(documentService.documents).toHaveBeenCalledTimes(2);
  });

  it('filters the plain list by ?type=', async () => {
    await controller.list(WS, undefined, undefined, 'slides,board');
    expect(documentService.documents).toHaveBeenCalledWith({
      where: { workspaceId: WS, type: { in: ['slides', 'board'] } },
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
    });
  });

  it('400s an unknown type instead of listing nothing', async () => {
    await expect(
      controller.list(WS, undefined, undefined, 'spreadsheet'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(documentService.documents).not.toHaveBeenCalled();
  });

  it('400s an over-long query', async () => {
    await expect(
      controller.list(WS, undefined, 'x'.repeat(201)),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('still merges editors into search results when asked', async () => {
    yorkieAdminService.getEditors.mockResolvedValue(
      new Map([[yorkieDocKey('doc', 'doc-9'), [{ username: 'bob' }]]]),
    );
    const rows = await controller.list(WS, 'editors', 'road');
    expect(rows[0]).toMatchObject({
      id: 'doc-9',
      editors: [{ username: 'bob' }],
    });
  });
});

describe('ApiV1DocumentsController copy and move-to-folder', () => {
  let controller: ApiV1DocumentsController;
  let documentService: {
    getDocumentOrThrow: jest.Mock;
    updateDocument: jest.Mock;
  };
  let workspaceService: { assertMember: jest.Mock };
  let documentCopyService: { copy: jest.Mock };
  let folderService: { assertSameWorkspace: jest.Mock };

  const doc = { id: 'doc-1', workspaceId: WS, authorID: AUTHOR };

  beforeEach(() => {
    documentService = {
      getDocumentOrThrow: jest.fn().mockResolvedValue(doc),
      updateDocument: jest.fn().mockResolvedValue({ id: 'doc-1' }),
    };
    workspaceService = {
      assertMember: jest.fn().mockResolvedValue({ role: 'member' }),
    };
    documentCopyService = {
      copy: jest.fn().mockResolvedValue({ id: 'doc-2', title: 'X (copy)' }),
    };
    folderService = {
      assertSameWorkspace: jest.fn().mockResolvedValue(undefined),
    };
    controller = new ApiV1DocumentsController(
      documentService as never,
      { getEditors: jest.fn() } as never,
      workspaceService as never,
      { delete: jest.fn() } as never,
      documentCopyService as never,
      folderService as never,
      { search: jest.fn() } as never,
    );
  });

  const req = (userId: number, isApiKey = false) =>
    ({ user: { id: userId, isApiKey } }) as never;

  describe('copy', () => {
    // A copy neither modifies, moves, nor destroys the source, so it is gated
    // on membership alone — unlike move and delete.
    it('lets a plain member copy a document they do not own', async () => {
      await expect(
        controller.copy(WS, 'doc-1', req(MEMBER)),
      ).resolves.toMatchObject({ id: 'doc-2' });
      expect(documentCopyService.copy).toHaveBeenCalledWith(doc, MEMBER);
    });

    it('scopes the source lookup to the route workspace', async () => {
      await controller.copy(WS, 'doc-1', req(MEMBER));
      expect(documentService.getDocumentOrThrow).toHaveBeenCalledWith({
        id: 'doc-1',
        workspaceId: WS,
      });
    });
  });

  describe('update', () => {
    it('lets any member rename a document they do not own', async () => {
      await controller.update(WS, 'doc-1', req(MEMBER), { title: 'New' });
      expect(documentService.updateDocument).toHaveBeenCalledWith(
        {
          where: { id: 'doc-1' },
          data: { title: 'New' },
        },
        expect.any(Number),
      );
    });

    it('forbids a plain member from filing a document they do not own', async () => {
      await expect(
        controller.update(WS, 'doc-1', req(MEMBER), { folderId: 'f-1' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(documentService.updateDocument).not.toHaveBeenCalled();
    });

    it('lets the document author move it into a folder', async () => {
      await controller.update(WS, 'doc-1', req(AUTHOR), { folderId: 'f-1' });
      expect(folderService.assertSameWorkspace).toHaveBeenCalledWith('f-1', WS);
      expect(documentService.updateDocument).toHaveBeenCalledWith(
        {
          where: { id: 'doc-1' },
          data: { folder: { connect: { id: 'f-1' } } },
        },
        expect.any(Number),
      );
    });

    it('lets the workspace owner move any document', async () => {
      workspaceService.assertMember.mockResolvedValue({ role: 'owner' });
      await controller.update(WS, 'doc-1', req(OWNER), { folderId: 'f-1' });
      expect(documentService.updateDocument).toHaveBeenCalled();
    });

    it('treats an explicit null folder as a move to the workspace root', async () => {
      await controller.update(WS, 'doc-1', req(AUTHOR), { folderId: null });
      expect(folderService.assertSameWorkspace).not.toHaveBeenCalled();
      expect(documentService.updateDocument).toHaveBeenCalledWith(
        {
          where: { id: 'doc-1' },
          data: { folder: { disconnect: true } },
        },
        expect.any(Number),
      );
    });

    it('refuses a folder from another workspace', async () => {
      folderService.assertSameWorkspace.mockRejectedValue(
        new Error('Folder must belong to the same workspace'),
      );
      await expect(
        controller.update(WS, 'doc-1', req(AUTHOR), { folderId: 'f-other' }),
      ).rejects.toThrow('Folder must belong to the same workspace');
      expect(documentService.updateDocument).not.toHaveBeenCalled();
    });

    it('lets an API key minted by an owner move any document', async () => {
      workspaceService.assertMember.mockResolvedValue({ role: 'owner' });
      await controller.update(WS, 'doc-1', req(OWNER, true), {
        folderId: 'f-1',
      });
      expect(workspaceService.assertMember).toHaveBeenCalledWith(WS, OWNER);
      expect(documentService.updateDocument).toHaveBeenCalled();
    });

    // A key carries its minter's authority as it stands now, not as it stood
    // at mint time: a demoted minter's key stops moving other people's
    // documents, and `assertMember` rejects a removed one outright.
    it('forbids an API key whose minter is no longer a manager', async () => {
      await expect(
        controller.update(WS, 'doc-1', req(MEMBER, true), { folderId: 'f-1' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(documentService.updateDocument).not.toHaveBeenCalled();
    });

    it('renames and moves in one call', async () => {
      await controller.update(WS, 'doc-1', req(AUTHOR), {
        title: 'New',
        folderId: 'f-1',
      });
      expect(documentService.updateDocument).toHaveBeenCalledWith(
        {
          where: { id: 'doc-1' },
          data: { title: 'New', folder: { connect: { id: 'f-1' } } },
        },
        expect.any(Number),
      );
    });

    // The handler used to spread the whole request body into
    // `prisma.document.update`, so any column a caller named was writable.
    // `title` and `folderId` are now copied across one field at a time; these
    // two cases are what would fail if a later edit reintroduced the spread.
    //
    // They are the *handler's* half of the defence, and the reason it is worth
    // having on top of the DTO: calling a handler directly bypasses the global
    // `ValidationPipe` entirely, so nothing strips these keys here. The pipe's
    // half is covered over real HTTP in the suite below.
    it('drops unknown body fields instead of writing them', async () => {
      await controller.update(WS, 'doc-1', req(AUTHOR), {
        title: 'New',
        // Every one of these is a real `Document` column, and none of them
        // may be set through a rename.
        type: 'pdf',
        authorID: OWNER,
        workspaceId: 'ws-attacker',
        fileId: 'stolen-blob.pdf',
        id: 'doc-2',
      } as never);
      expect(documentService.updateDocument).toHaveBeenCalledWith(
        {
          where: { id: 'doc-1' },
          data: { title: 'New' },
        },
        expect.any(Number),
      );
    });

    it('writes nothing when the body carries only unknown fields', async () => {
      await controller.update(WS, 'doc-1', req(AUTHOR), {
        type: 'pdf',
        fileId: 'stolen-blob.pdf',
      } as never);
      expect(documentService.updateDocument).toHaveBeenCalledWith(
        {
          where: { id: 'doc-1' },
          data: {},
        },
        expect.any(Number),
      );
    });
  });
});

/**
 * Body validation, exercised over real HTTP so the global `ValidationPipe`
 * actually runs. Calling a handler directly (as the suite above does) bypasses
 * the pipe entirely, which is exactly how a mass-assignment hole survives a
 * green unit suite: the pipe only engages for a handler whose `@Body()`
 * parameter is a **DTO class**. Declared as an inline structural type
 * (`{ title?: string }`), TypeScript emits `Object` as the metatype, the pipe
 * skips it, and the raw JSON body reaches Prisma.
 */
describe('ApiV1DocumentsController body validation (global pipe)', () => {
  let app: INestApplication;
  let documentService: {
    getDocumentOrThrow: jest.Mock;
    updateDocument: jest.Mock;
    createDocument: jest.Mock;
    documents: jest.Mock;
    deleteDocument: jest.Mock;
  };
  let yorkieAdminService: { getEditors: jest.Mock };
  const documentSearchService = {
    search: jest.fn().mockResolvedValue({ documents: [], hasMore: false }),
  };
  const folderService = {
    assertSameWorkspace: jest.fn().mockResolvedValue(undefined),
  };

  const DOC = { id: 'doc-1', workspaceId: WS, authorID: AUTHOR, type: 'sheet' };

  /**
   * Writable keys of a Prisma `Document` update. A spread of the raw body into
   * `document.update` writes any of these; anything else makes Prisma throw,
   * which this backend (no exception filter) surfaces as a 500.
   *
   * `folder` is the relation the folder move goes through — the handler writes
   * `{ folder: { connect } }` / `{ folder: { disconnect } }` rather than the
   * `folderId` scalar — so it belongs here even though it is not a column.
   */
  const DOCUMENT_COLUMNS = new Set([
    'title',
    'type',
    'fileId',
    'fileSize',
    'mimeType',
    'folderId',
    'folder',
    'workspaceId',
    'updatedAt',
  ]);

  /**
   * A genuine v4 UUID. `folderId` is `@IsUUID()`, so `'f-1'` is a 400 — and
   * class-validator checks the RFC version and variant nibbles, not just the
   * 8-4-4-4-12 hex shape, so a hand-typed `1111...-3333-4444-...` fails too.
   * Prisma's `@default(uuid())` mints v4, so real folder ids pass.
   */
  const FOLDER = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

  /**
   * Of those, the ones `prisma/schema.prisma` declares non-nullable. Writing
   * `null` to one is an "Expected String" error from Prisma, not a stored null
   * — and with no exception filter registered, a 500.
   */
  const NON_NULLABLE_COLUMNS = new Set(['title', 'type', 'workspaceId']);

  beforeAll(async () => {
    documentService = {
      getDocumentOrThrow: jest.fn().mockResolvedValue(DOC),
      // Stands in for Prisma closely enough to reproduce its failure modes:
      // a real column is written, an unknown argument throws, and so does a
      // `null` for a column the schema declares non-nullable. Without that last
      // rule the double is more forgiving than the database and a `null` title
      // reads as a clean 200 here while 500ing in production.
      updateDocument: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        for (const key of Object.keys(data)) {
          if (!DOCUMENT_COLUMNS.has(key)) {
            throw new Error(`Unknown argument \`${key}\``);
          }
          if (data[key] === null && NON_NULLABLE_COLUMNS.has(key)) {
            throw new Error(
              `Argument \`${key}\`: Got invalid value null. Expected String.`,
            );
          }
        }
        return Promise.resolve({ ...DOC, ...data });
      }),
      createDocument: jest.fn((data: Record<string, unknown>) => {
        if (typeof data.title !== 'string' || data.title.length === 0) {
          throw new Error('Invalid value for argument `title`');
        }
        return Promise.resolve({ id: 'doc-new', ...data });
      }),
      documents: jest.fn().mockResolvedValue([]),
      deleteDocument: jest.fn(),
    };
    yorkieAdminService = { getEditors: jest.fn() };

    const allow = { canActivate: () => true };
    const moduleRef = await Test.createTestingModule({
      controllers: [ApiV1DocumentsController],
      providers: [
        { provide: DocumentService, useValue: documentService },
        { provide: YorkieAdminService, useValue: yorkieAdminService },
        {
          provide: WorkspaceService,
          // The caller the auth guard below installs *is* `DOC.authorID`, so a
          // plain member role still clears `isDocumentManager` — these cases
          // are about the pipe, not about the gate (covered above).
          useValue: {
            assertMember: jest.fn().mockResolvedValue({ role: 'member' }),
          },
        },
        { provide: FileService, useValue: { delete: jest.fn() } },
        { provide: DocumentCopyService, useValue: { copy: jest.fn() } },
        { provide: DocumentSearchService, useValue: documentSearchService },
        { provide: FolderService, useValue: folderService },
      ],
    })
      .overrideGuard(CombinedAuthGuard)
      .useValue({
        canActivate: (ctx: {
          switchToHttp: () => { getRequest: () => { user?: unknown } };
        }) => {
          ctx.switchToHttp().getRequest().user = {
            id: AUTHOR,
            isApiKey: false,
          };
          return true;
        },
      })
      .overrideGuard(WorkspaceScopeGuard)
      .useValue(allow)
      .overrideGuard(ApiKeyWriteScopeGuard)
      .useValue(allow)
      .compile();

    app = moduleRef.createNestApplication();
    // Mirrors `main.ts` exactly. Keep the two in sync — this suite is only
    // meaningful while it reproduces the deployed pipe configuration.
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    documentService.updateDocument.mockClear();
    documentService.createDocument.mockClear();
    folderService.assertSameWorkspace.mockReset();
    folderService.assertSameWorkspace.mockResolvedValue(undefined);
  });

  const base = `/api/v1/workspaces/${WS}/documents`;
  const server = (): Server => app.getHttpServer() as Server;
  const updateData = (): Record<string, unknown> | undefined => {
    const call = documentService.updateDocument.mock.calls[0] as
      | [{ data: Record<string, unknown> }]
      | undefined;
    return call?.[0].data;
  };

  describe('PATCH :documentId', () => {
    it('accepts a rename and forwards only the title', async () => {
      const res = await request(server())
        .patch(`${base}/doc-1`)
        .send({ title: 'renamed' });
      expect(res.status).toBe(200);
      expect(updateData()).toEqual({ title: 'renamed' });
    });

    it('refuses to reroute which editor opens the document', async () => {
      const res = await request(server())
        .patch(`${base}/doc-1`)
        .send({ title: 'x', type: 'note' });
      expect(res.status).toBe(400);
      expect(updateData()?.type).toBeUndefined();
    });

    it('refuses to repoint the blob a document is backed by', async () => {
      const res = await request(server())
        .patch(`${base}/doc-1`)
        .send({ fileId: '11111111-2222-3333-4444-555555555555.pdf' });
      expect(res.status).toBe(400);
      expect(updateData()?.fileId).toBeUndefined();
    });

    it('refuses fileSize and mimeType', async () => {
      const res = await request(server())
        .patch(`${base}/doc-1`)
        .send({ fileSize: 1, mimeType: 'text/html' });
      expect(res.status).toBe(400);
    });

    it('rejects an unknown key with a 400, not a 500 from Prisma', async () => {
      const res = await request(server())
        .patch(`${base}/doc-1`)
        .send({ title: 'x', nope: 1 });
      expect(res.status).toBe(400);
      expect(documentService.updateDocument).not.toHaveBeenCalled();
    });

    it('rejects a non-string title', async () => {
      const res = await request(server())
        .patch(`${base}/doc-1`)
        .send({ title: 42 });
      expect(res.status).toBe(400);
    });

    // The folder move has to survive the DTO. `forbidNonWhitelisted` rejects
    // any key the class does not declare, so an `ApiV1UpdateDocumentDto`
    // without `folderId` would turn every move into a 400 — a green unit suite
    // (which never runs the pipe) would not notice.
    it('accepts a folder move and forwards the relation write', async () => {
      const res = await request(server())
        .patch(`${base}/doc-1`)
        .send({ folderId: FOLDER });
      expect(res.status).toBe(200);
      expect(updateData()).toEqual({ folder: { connect: { id: FOLDER } } });
    });

    // `null` is meaningful on this field — "move to the workspace root" — which
    // is why it is `@IsOptional()` (skipped for `null` as well as `undefined`)
    // rather than the `@ValidateIf(value !== undefined)` `title` uses.
    it('accepts an explicit null folderId as a move to the root', async () => {
      const res = await request(server())
        .patch(`${base}/doc-1`)
        .send({ folderId: null });
      expect(res.status).toBe(200);
      expect(updateData()).toEqual({ folder: { disconnect: true } });
    });

    it('accepts a rename and a folder move together', async () => {
      const res = await request(server())
        .patch(`${base}/doc-1`)
        .send({ title: 'renamed', folderId: FOLDER });
      expect(res.status).toBe(200);
      expect(updateData()).toEqual({
        title: 'renamed',
        folder: { connect: { id: FOLDER } },
      });
    });

    // Nullable must not decay into "anything goes": everything that is neither
    // a UUID string nor `null` is still a 400, and never reaches Prisma.
    it.each([
      ['a number', 42],
      ['an object', { id: FOLDER }],
      ['an array', [FOLDER]],
      ['a non-UUID string', 'f-1'],
      ['an empty string', ''],
    ])('rejects a folderId that is %s', async (_label, folderId) => {
      const res = await request(server())
        .patch(`${base}/doc-1`)
        .send({ folderId });
      expect(res.status).toBe(400);
      expect(documentService.updateDocument).not.toHaveBeenCalled();
    });

    it('rejects an explicitly null title with a 400, not a 500 from Prisma', async () => {
      // `@IsOptional()` counts `null` as "absent" and skips every decorator
      // after it, so this body used to validate. The handler forwards any
      // title that is not `undefined`, and `Document.title` is a non-nullable
      // `String`, so the `null` reached `prisma.document.update` and threw —
      // an unhandled 500, since this backend registers no exception filter.
      const res = await request(server())
        .patch(`${base}/doc-1`)
        .send({ title: null });
      expect(res.status).toBe(400);
      expect(documentService.updateDocument).not.toHaveBeenCalled();
    });

    it('bounds the title at 1..200 characters, as create does', async () => {
      for (const [title, status] of [
        ['', 400],
        ['a'.repeat(200), 200],
        ['a'.repeat(201), 400],
      ] as Array<[string, number]>) {
        documentService.updateDocument.mockClear();
        const res = await request(server())
          .patch(`${base}/doc-1`)
          .send({ title });
        expect(res.status).toBe(status);
        if (status === 400) {
          expect(documentService.updateDocument).not.toHaveBeenCalled();
        }
      }
    });

    it('writes nothing for an empty body, so updatedAt is not bumped', async () => {
      // `updateDocument` skips the `updatedAt` bump only when `data` has no
      // keys, which is why the handler assigns `title` conditionally rather
      // than passing `{ title: undefined }`. A no-op PATCH must not re-sort the
      // document to the top of the documents list.
      //
      // This is also the other half of the `title` `@ValidateIf` condition:
      // rejecting an explicit `null` must not turn `title` into a required
      // property. (There is no separate `{ title: undefined }` case to write —
      // `JSON.stringify` drops the key, so such a body is this one.)
      const res = await request(server()).patch(`${base}/doc-1`).send({});
      expect(res.status).toBe(200);
      expect(updateData()).toEqual({});
    });
  });

  describe('POST (create)', () => {
    it('creates a sheet by default', async () => {
      const res = await request(server()).post(base).send({ title: 'new' });
      expect(res.status).toBe(201);
      expect(documentService.createDocument).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'new', type: 'sheet' }),
        expect.anything(),
      );
    });

    it('still accepts the CRDT types it always accepted', async () => {
      for (const type of ['doc', 'slides', 'note', 'board', 'form']) {
        documentService.createDocument.mockClear();
        const res = await request(server())
          .post(base)
          .send({ title: 't', type });
        expect(res.status).toBe(201);
        expect(documentService.createDocument).toHaveBeenCalledWith(
          expect.objectContaining({ type }),
          expect.anything(),
        );
      }
    });

    it('still falls back to sheet for a type it never accepted', async () => {
      const res = await request(server())
        .post(base)
        .send({ title: 't', type: 'pdf' });
      expect(res.status).toBe(201);
      expect(documentService.createDocument).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'sheet' }),
        expect.anything(),
      );
    });

    it('rejects a missing title with a 400, not a 500 from Prisma', async () => {
      const res = await request(server()).post(base).send({});
      expect(res.status).toBe(400);
      expect(documentService.createDocument).not.toHaveBeenCalled();
    });

    it('rejects a non-string title', async () => {
      const res = await request(server())
        .post(base)
        .send({ title: { a: 1 } });
      expect(res.status).toBe(400);
    });

    it('rejects an explicitly null title', async () => {
      // Create's `title` carries no `@IsOptional()`, so it never had the update
      // DTO's `null` hole — `@IsString()` runs and refuses. Pinned so the two
      // DTOs cannot drift apart silently.
      const res = await request(server()).post(base).send({ title: null });
      expect(res.status).toBe(400);
      expect(documentService.createDocument).not.toHaveBeenCalled();
    });

    it('absorbs a null type into the sheet fallback rather than erroring', async () => {
      // Deliberately NOT symmetric with `title`. `null` does skip `@IsString()`
      // on `type`, but the handler never forwards this value — it matches it
      // against the four accepted types and passes `sheet` otherwise — so
      // `null` lands where `"nonsense"` already lands. That is the documented
      // coercion contract, not a 500 waiting to happen.
      const res = await request(server())
        .post(base)
        .send({ title: 't', type: null });
      expect(res.status).toBe(201);
      expect(documentService.createDocument).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'sheet' }),
        expect.anything(),
      );
    });

    it('rejects an unknown key rather than silently dropping it', async () => {
      const res = await request(server())
        .post(base)
        .send({ title: 't', fileId: 'x.pdf' });
      expect(res.status).toBe(400);
      expect(documentService.createDocument).not.toHaveBeenCalled();
    });

    // The web create has always taken a folder; this surface now does too,
    // with the same same-workspace check before anything is written.
    it('files the new document into a folder of the same workspace', async () => {
      const res = await request(server())
        .post(base)
        .send({ title: 't', type: 'doc', folderId: FOLDER });
      expect(res.status).toBe(201);
      expect(folderService.assertSameWorkspace).toHaveBeenCalledWith(
        FOLDER,
        WS,
      );
      expect(documentService.createDocument).toHaveBeenCalledWith(
        expect.objectContaining({ folder: { connect: { id: FOLDER } } }),
        expect.anything(),
      );
    });

    it('creates at the root when no folderId is given', async () => {
      const res = await request(server()).post(base).send({ title: 't' });
      expect(res.status).toBe(201);
      expect(folderService.assertSameWorkspace).not.toHaveBeenCalled();
      const [[data]] = documentService.createDocument.mock.calls as Array<
        [Record<string, unknown>]
      >;
      expect(data.folder).toBeUndefined();
    });

    it('refuses a folder of another workspace before creating anything', async () => {
      folderService.assertSameWorkspace.mockRejectedValue(
        new BadRequestException('Folder must belong to the same workspace'),
      );
      const res = await request(server())
        .post(base)
        .send({ title: 't', folderId: FOLDER });
      expect(res.status).toBe(400);
      expect(documentService.createDocument).not.toHaveBeenCalled();
    });

    it.each([
      ['a non-UUID string', 'f-1'],
      ['a number', 42],
      ['null', null],
    ])('rejects a create folderId that is %s', async (_label, folderId) => {
      const res = await request(server())
        .post(base)
        .send({ title: 't', folderId });
      expect(res.status).toBe(400);
      expect(documentService.createDocument).not.toHaveBeenCalled();
    });

    it('bounds the title at 1..200 characters', async () => {
      // The `Document.title` column is `TEXT`, so nothing below this DTO ever
      // bounded it: a blank or 10,000-character title used to be stored. The
      // cap is documented in `developers/api/documents-and-folders.md`, so pin both edges —
      // 200 has to keep working, 201 and "" have to be refused.
      for (const [title, status] of [
        ['', 400],
        ['a'.repeat(200), 201],
        ['a'.repeat(201), 400],
      ] as Array<[string, number]>) {
        documentService.createDocument.mockClear();
        const res = await request(server()).post(base).send({ title });
        expect(res.status).toBe(status);
        if (status === 400) {
          expect(documentService.createDocument).not.toHaveBeenCalled();
        }
      }
    });
  });

  describe('GET (list)', () => {
    // `include` is a named `@Query` param, not a DTO, so the pipe's
    // `forbidNonWhitelisted` must not turn the opt-in into a 400.
    it('accepts ?include=editors through the global pipe', async () => {
      documentService.documents.mockResolvedValueOnce([DOC]);
      yorkieAdminService.getEditors.mockResolvedValueOnce(
        new Map([[yorkieDocKey(DOC.type, DOC.id), [{ username: 'alice' }]]]),
      );
      const res = await request(server()).get(`${base}?include=editors`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual([
        expect.objectContaining({
          id: DOC.id,
          editors: [{ username: 'alice' }],
        }),
      ]);
    });

    // `q`, `type` and `limit` are named `@Query` params too: the search
    // opt-in must not trip `forbidNonWhitelisted`.
    it('accepts ?q=&type=&limit= through the global pipe', async () => {
      documentSearchService.search.mockResolvedValueOnce({
        documents: [{ ...DOC, author: null }],
        hasMore: false,
      });
      const res = await request(server()).get(
        `${base}?q=plan&type=sheet&limit=10`,
      );
      expect(res.status).toBe(200);
      expect(documentSearchService.search).toHaveBeenLastCalledWith(WS, {
        q: 'plan',
        types: 'sheet',
        limit: 10,
      });
      expect(res.body).toEqual([expect.objectContaining({ id: DOC.id })]);
      expect((res.body as object[])[0]).not.toHaveProperty('author');
    });

    it('answers 200 without editors for a bracketed include', async () => {
      yorkieAdminService.getEditors.mockClear();
      documentService.documents.mockResolvedValueOnce([DOC]);
      const res = await request(server()).get(`${base}?include[x]=editors`);
      expect(res.status).toBe(200);
      expect(
        (res.body as Array<{ editors?: unknown }>)[0].editors,
      ).toBeUndefined();
      expect(yorkieAdminService.getEditors).not.toHaveBeenCalled();
    });
  });
});
