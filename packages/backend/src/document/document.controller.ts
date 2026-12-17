import {
  Req,
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { DocumentService, DocumentWithAuthor } from './document.service';
import { DocumentCopyService } from './document-copy.service';
import { Document as DocumentModel, Prisma } from '@prisma/client';
import { Throttle } from '@nestjs/throttler';
import { UserThrottlerGuard } from 'src/notification/user-throttler.guard';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { AuthenticatedRequest } from 'src/auth/auth.types';
import { WorkspaceService } from '../workspace/workspace.service';
import {
  CreateDocumentDto,
  CreateDocumentInWorkspaceDto,
  DeleteDocumentsDto,
  MoveDocumentsDto,
  UpdateDocumentDto,
} from './document.dto';
import { DocumentSearchService } from './document-search';
import { SearchDocumentsDto } from './document-search.dto';
import {
  PresenceUser,
  YorkieAdminService,
} from '../yorkie/yorkie-admin.service';
import { yorkieDocKey } from '../yorkie/yorkie-doc-key';
import { FileService } from '../file/file.service';
import { isDocumentManager } from './document-access';
import { assertFileIdAllowed } from './document-file-id.util';
import { FolderService } from '../folder/folder.service';
import { documentBlobIds } from '../file/document-blobs';
import {
  MAX_THUMBNAIL_BYTES,
  THUMBNAIL_THROTTLE,
  type ThumbnailUpload,
  type WithThumbnail,
  thumbnailHash,
  thumbnailRendition,
  withThumbnail,
} from './document-thumbnail';
import {
  MAX_SHARE_CARD_BYTES,
  shareCardImage,
  shareCardKey,
} from './document-share-card';
import type { DocumentSource } from '../webhook/webhook.types';

// `folderId` is part of the row via the `...d` spread below (the `Document`
// model now carries it — see `document.dto.ts` / Task 1's Prisma migration).
type DocumentListItem = Omit<
  WithThumbnail<DocumentWithAuthor>,
  'updatedAt' | 'deletedAt'
> & {
  editors?: PresenceUser[];
  // Last-modified time (ISO). Sourced from the Postgres `Document.updatedAt`
  // column, which the Yorkie `DocumentRootChanged` event webhook advances on
  // each edit (see yorkie-event.controller.ts). Stable across requests, unlike
  // the per-request Yorkie admin call — so the list order no longer flips when
  // that call times out.
  updatedAt: string;
  // Whether the caller may delete or move this document — workspace owner or
  // the document's author (see `resolveDocManager`). Lets the client gate the
  // Delete/Move menu items without re-deriving roles per workspace.
  canManage: boolean;
  // When the document was moved to the trash (ISO), or null while it is live.
  // Only the trash list ever carries a non-null value.
  deletedAt: string | null;
};

/**
 * What a web-created document reports as its `document.created` source. A
 * row that arrives carrying a `fileId` is the second half of an upload (the
 * blob went up first, see the upload queue); every other web create is blank.
 * Client-side imports (xlsx / docx / pptx, Miro) also create a blank row and
 * fill it afterwards, so the server cannot tell them apart and calls them
 * `blank`.
 */
function creationSource(fileId: string | undefined): DocumentSource {
  return { kind: fileId ? 'upload' : 'blank' };
}

/**
 * `?permanent=true` on `DELETE /documents/:id`. Only the literal `true`
 * opts into a hard delete, so a typo falls back to the recoverable trash
 * rather than destroying the document.
 */
function isPermanent(value: string | undefined): boolean {
  return value === 'true';
}

/** The Recents row's default size, and the most one request may ask for. */
const DEFAULT_RECENT_DOCUMENTS = 6;
const MAX_RECENT_DOCUMENTS = 24;

@Controller()
@UseGuards(JwtAuthGuard)
export class DocumentController {
  constructor(
    private readonly documentService: DocumentService,
    private readonly documentCopyService: DocumentCopyService,
    private readonly workspaceService: WorkspaceService,
    private readonly yorkieAdminService: YorkieAdminService,
    private readonly fileService: FileService,
    private readonly folderService: FolderService,
    private readonly documentSearchService: DocumentSearchService,
  ) {}

  private async attachMeta(
    docs: DocumentWithAuthor[],
    roleByWorkspace: Map<string, string>,
    userId: number,
  ): Promise<DocumentListItem[]> {
    if (docs.length === 0) return [];
    // The Yorkie admin call now supplies only the decorative "currently
    // editing" avatars — it is best-effort and its failure/timeout no longer
    // affects ordering, which reads the stable Postgres `updatedAt`.
    const keys = docs.map((d) => yorkieDocKey(d.type, d.id));
    const editorsByKey = await this.yorkieAdminService.getEditors(keys);
    return docs.map((d, i) => {
      const item: DocumentListItem = {
        ...withThumbnail(d),
        updatedAt: d.updatedAt.toISOString(),
        deletedAt: d.deletedAt ? d.deletedAt.toISOString() : null,
        canManage: isDocumentManager(
          roleByWorkspace.get(d.workspaceId),
          d.authorID,
          userId,
        ),
      };
      const editors = editorsByKey.get(keys[i]);
      if (editors?.length) item.editors = editors;
      return item;
    });
  }

  /**
   * A document's "manager" — the workspace owner or the document's author — is
   * the tier allowed to delete or move it (parity with the share-link
   * `isManager` gate; see docs/design/sharing.md). Plain members have `rw` on
   * the content but may not destroy or relocate a document they do not own.
   * Requires workspace membership first, so a removed author cannot act.
   */
  private async resolveDocManager(
    doc: { workspaceId: string; authorID: number | null },
    userId: number,
  ): Promise<boolean> {
    const member = await this.workspaceService.assertMember(
      doc.workspaceId,
      userId,
    );
    return isDocumentManager(member.role, doc.authorID, userId);
  }

  // --- Workspace-scoped endpoints ---

  @Post('workspaces/:workspaceId/documents')
  async createInWorkspace(
    @Param('workspaceId') workspaceIdOrSlug: string,
    @Req() req: AuthenticatedRequest,
    @Body() body: CreateDocumentDto,
  ): Promise<WithThumbnail<DocumentModel>> {
    const userId = Number(req.user.id);
    const workspaceId =
      await this.workspaceService.resolveId(workspaceIdOrSlug);
    await this.workspaceService.assertMember(workspaceId, userId);
    assertFileIdAllowed(body.type, body.fileId);
    // Blob metadata rides with the blob: without a fileId there is nothing for
    // it to describe, so it is dropped rather than trusted.
    const blobMeta = body.fileId
      ? { fileSize: body.fileSize, mimeType: body.mimeType }
      : {};
    if (body.folderId) {
      await this.folderService.assertSameWorkspace(body.folderId, workspaceId);
    }
    const created = await this.documentService.createDocument(
      {
        title: body.title,
        type: body.type ?? 'sheet',
        fileId: body.fileId,
        ...blobMeta,
        author: { connect: { id: userId } },
        workspace: { connect: { id: workspaceId } },
        ...(body.folderId
          ? { folder: { connect: { id: body.folderId } } }
          : {}),
      },
      { actorId: userId, source: creationSource(body.fileId) },
    );
    return withThumbnail(created);
  }

  @Get('workspaces/:workspaceId/documents')
  async findByWorkspace(
    @Param('workspaceId') workspaceIdOrSlug: string,
    @Req() req: AuthenticatedRequest,
    @Query('folderId') folderId?: string,
  ): Promise<DocumentListItem[]> {
    const userId = Number(req.user.id);
    const workspaceId =
      await this.workspaceService.resolveId(workspaceIdOrSlug);
    const member = await this.workspaceService.assertMember(
      workspaceId,
      userId,
    );
    const docs = await this.documentService.listDocumentsWithAuthor({
      where: { workspaceId, folderId: folderId ?? null },
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
    });
    return this.attachMeta(docs, new Map([[workspaceId, member.role]]), userId);
  }

  /**
   * The workspace's most recently modified live documents, across every
   * folder — the list's Recents row (docs/design/document-thumbnails.md).
   * The folder list cannot stand in for it: it holds one folder's documents,
   * so a workspace organized into folders would show nothing recent at its
   * root. `limit` defaults to 6 and is clamped to 1–24.
   */
  @Get('workspaces/:workspaceId/documents/recent')
  async findRecentByWorkspace(
    @Param('workspaceId') workspaceIdOrSlug: string,
    @Req() req: AuthenticatedRequest,
    @Query('limit') limit?: string,
  ): Promise<DocumentListItem[]> {
    const userId = Number(req.user.id);
    const workspaceId =
      await this.workspaceService.resolveId(workspaceIdOrSlug);
    const member = await this.workspaceService.assertMember(
      workspaceId,
      userId,
    );
    const parsed = Number.parseInt(limit ?? '', 10);
    const take = Number.isFinite(parsed)
      ? Math.min(MAX_RECENT_DOCUMENTS, Math.max(1, parsed))
      : DEFAULT_RECENT_DOCUMENTS;
    const docs = await this.documentService.listDocumentsWithAuthor({
      where: { workspaceId },
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      take,
    });
    return this.attachMeta(docs, new Map([[workspaceId, member.role]]), userId);
  }

  /**
   * Title search across the workspace (docs/design/document-search.md),
   * optionally narrowed to a folder's subtree and to some types, in the
   * list's row shape. Member-gated like the list, but a non-member gets 404
   * rather than the list's 403. Throttled per user: the
   * list searches as the person types (debounced), and 120 a minute is the
   * global per-IP bucket, so this never loosens it.
   */
  @Get('workspaces/:workspaceId/documents/search')
  @UseGuards(UserThrottlerGuard)
  @Throttle({ default: { ttl: 60_000, limit: 120 } })
  async search(
    @Param('workspaceId') workspaceIdOrSlug: string,
    @Req() req: AuthenticatedRequest,
    @Query() query: SearchDocumentsDto,
  ): Promise<{ documents: DocumentListItem[]; hasMore: boolean }> {
    const userId = Number(req.user.id);
    const workspaceId =
      await this.workspaceService.resolveId(workspaceIdOrSlug);
    // A workspace the caller may not see answers 404, as if it did not
    // exist: a 403 would confirm a slug. `assertMember` says 403 for every
    // route that shares it; moving them all is its own change.
    const member = await this.workspaceService
      .assertMember(workspaceId, userId)
      .catch((err: unknown) => {
        if (err instanceof ForbiddenException) {
          throw new NotFoundException('Workspace not found');
        }
        throw err;
      });
    const { documents, hasMore } = await this.documentSearchService.search(
      workspaceId,
      query,
    );
    return {
      documents: await this.attachMeta(
        documents,
        new Map([[workspaceId, member.role]]),
        userId,
      ),
      hasMore,
    };
  }

  /**
   * The workspace's trash: every trashed document, most recently trashed
   * first, in the same row shape as the workspace list. Member-gated like
   * that list — a member could see these documents before they were trashed.
   * `canManage` says which rows the caller may restore or delete for good.
   */
  @Get('workspaces/:workspaceId/trash')
  async findTrashByWorkspace(
    @Param('workspaceId') workspaceIdOrSlug: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<DocumentListItem[]> {
    const userId = Number(req.user.id);
    const workspaceId =
      await this.workspaceService.resolveId(workspaceIdOrSlug);
    const member = await this.workspaceService.assertMember(
      workspaceId,
      userId,
    );
    const docs = await this.documentService.listTrash(workspaceId);
    return this.attachMeta(docs, new Map([[workspaceId, member.role]]), userId);
  }

  /**
   * "Remove samples": move every live sample document of the workspace (the
   * seeded welcome note, see docs/design/onboarding.md § 2) to the trash, so
   * each is restorable and emits `document.trashed` like any other trash.
   * Owner-only: a member gets 403, a non-member 404 (they may not see the
   * workspace at all). Idempotent — with nothing left it trashes nothing.
   */
  @Delete('workspaces/:workspaceId/samples')
  async removeSamples(
    @Param('workspaceId') workspaceIdOrSlug: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ removed: number }> {
    const userId = Number(req.user.id);
    const workspaceId =
      await this.workspaceService.resolveId(workspaceIdOrSlug);
    const member = await this.workspaceService
      .assertMember(workspaceId, userId)
      .catch((error: unknown) => {
        if (error instanceof ForbiddenException) {
          throw new NotFoundException('Workspace not found');
        }
        throw error;
      });
    if (member.role !== 'owner') {
      throw new ForbiddenException(
        'Only the workspace owner can remove sample documents',
      );
    }
    const samples = await this.documentService.documents({
      where: { workspaceId, sampleKey: { not: null } },
    });
    const removed = await this.documentService.trashDocuments(
      samples.map((doc) => doc.id),
      userId,
    );
    return { removed };
  }

  // --- Legacy / backward-compatible endpoints ---

  @Get('documents/:id')
  async getDocumentById(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<WithThumbnail<DocumentModel>> {
    const doc = await this.documentService.document({ id });
    if (!doc) {
      throw new NotFoundException('Document not found');
    }
    await this.workspaceService.assertMember(
      doc.workspaceId,
      Number(req.user.id),
    );
    return withThumbnail(doc);
  }

  @Get('documents')
  async getDocuments(
    @Req() req: AuthenticatedRequest,
  ): Promise<DocumentListItem[]> {
    const userId = Number(req.user.id);
    const memberships =
      await this.workspaceService.findMembershipsByUser(userId);
    const roleByWorkspace = new Map(
      memberships.map((m) => [m.workspaceId, m.role]),
    );
    const workspaceIds = memberships.map((m) => m.workspaceId);
    const docs = await this.documentService.listDocumentsWithAuthor({
      where: { workspaceId: { in: workspaceIds } },
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
    });
    return this.attachMeta(docs, roleByWorkspace, userId);
  }

  @Post('documents')
  async createDocument(
    @Req() req: AuthenticatedRequest,
    @Body() body: CreateDocumentInWorkspaceDto,
  ): Promise<WithThumbnail<DocumentModel>> {
    const userId = Number(req.user.id);
    await this.workspaceService.assertMember(body.workspaceId, userId);
    assertFileIdAllowed(body.type, body.fileId);
    // Blob metadata rides with the blob: without a fileId there is nothing for
    // it to describe, so it is dropped rather than trusted.
    const blobMeta = body.fileId
      ? { fileSize: body.fileSize, mimeType: body.mimeType }
      : {};
    if (body.folderId) {
      await this.folderService.assertSameWorkspace(
        body.folderId,
        body.workspaceId,
      );
    }
    const created = await this.documentService.createDocument(
      {
        title: body.title,
        type: body.type ?? 'sheet',
        fileId: body.fileId,
        ...blobMeta,
        author: { connect: { id: userId } },
        workspace: { connect: { id: body.workspaceId } },
        ...(body.folderId
          ? { folder: { connect: { id: body.folderId } } }
          : {}),
      },
      { actorId: userId, source: creationSource(body.fileId) },
    );
    return withThumbnail(created);
  }

  // Bulk move must be declared before `documents/:id` so the literal `move`
  // segment isn't captured as an `:id`. Atomic: any missing / non-manageable
  // id rejects the whole request before any write.
  @Patch('documents/move')
  async moveDocuments(
    @Req() req: AuthenticatedRequest,
    @Body() body: MoveDocumentsDto,
  ): Promise<{ moved: string[] }> {
    const userId = Number(req.user.id);
    if (body.ids.length === 0) {
      throw new BadRequestException('No documents specified');
    }
    const docs = await Promise.all(
      body.ids.map((id) => this.documentService.document({ id })),
    );
    const denied: string[] = [];
    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i];
      if (!doc || !(await this.resolveDocManager(doc, userId))) {
        denied.push(body.ids[i]);
      }
    }
    if (denied.length > 0) {
      throw new ForbiddenException(
        `Cannot move documents you do not manage: ${denied.join(', ')}`,
      );
    }
    if (body.workspaceId !== undefined) {
      await this.workspaceService.assertMember(body.workspaceId, userId);
    }
    const updates: Array<{ id: string; data: Prisma.DocumentUpdateInput }> = [];
    for (const doc of docs) {
      const data: Prisma.DocumentUpdateInput = {};
      if (body.workspaceId !== undefined) {
        data.workspace = { connect: { id: body.workspaceId } };
        if (
          body.workspaceId !== doc!.workspaceId &&
          body.folderId === undefined
        ) {
          data.folder = { disconnect: true };
        }
      }
      if (body.folderId !== undefined) {
        if (body.folderId === null) {
          data.folder = { disconnect: true };
        } else {
          const targetWorkspaceId = body.workspaceId ?? doc!.workspaceId;
          await this.folderService.assertSameWorkspace(
            body.folderId,
            targetWorkspaceId,
          );
          data.folder = { connect: { id: body.folderId } };
        }
      }
      updates.push({ id: doc!.id, data });
    }
    await this.documentService.moveDocuments(updates, userId);
    return { moved: updates.map((u) => u.id) };
  }

  /**
   * Duplicate a document into the same workspace and folder as
   * `<title> (copy)` — see docs/design/document-copy.md.
   *
   * Gated on workspace membership only, deliberately **not** on
   * `resolveDocManager`: a copy neither modifies, moves, nor destroys the
   * source, so anyone who can read the document can duplicate it. This is the
   * one document action where that gate diverges from move/delete.
   */
  @Post('documents/:id/copy')
  async copyDocument(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<WithThumbnail<DocumentModel>> {
    const doc = await this.documentService.document({ id });
    if (!doc) {
      throw new NotFoundException('Document not found');
    }
    const userId = Number(req.user.id);
    await this.workspaceService.assertMember(doc.workspaceId, userId);
    return withThumbnail(await this.documentCopyService.copy(doc, userId));
  }

  /**
   * Replace a document's preview (docs/design/document-thumbnails.md):
   * multipart `sm` and `lg` image renditions plus a `hash` text field (base64
   * ThumbHash). Gated like a rename — any workspace member may, since a
   * preview is derived from content they can already edit. Stores both
   * blobs, points the row at them, then deletes the ones they replaced.
   * Never advances `updatedAt`, so it does not re-sort the list.
   */
  @Put('documents/:id/thumbnail')
  @Throttle(THUMBNAIL_THROTTLE)
  // Multer caps every file at the larger rendition's limit while parsing, so
  // an oversized body is rejected before it is buffered; `sm`'s tighter cap
  // is checked after.
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'sm', maxCount: 1 },
        { name: 'lg', maxCount: 1 },
      ],
      { limits: { fileSize: MAX_THUMBNAIL_BYTES.lg, files: 2, fields: 1 } },
    ),
  )
  async putThumbnail(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @UploadedFiles()
    files: { sm?: ThumbnailUpload[]; lg?: ThumbnailUpload[] } | undefined,
    @Body('hash') hash: string | undefined,
  ): Promise<{ thumbnailVersion: string; thumbnailHash: string }> {
    const doc = await this.documentService.document({ id });
    if (!doc) {
      throw new NotFoundException('Document not found');
    }
    await this.workspaceService.assertMember(
      doc.workspaceId,
      Number(req.user.id),
    );
    const sm = thumbnailRendition('sm', files?.sm?.[0]);
    const lg = thumbnailRendition('lg', files?.lg?.[0]);
    const validHash = thumbnailHash(hash);

    const stored: string[] = [];
    let result: Awaited<ReturnType<DocumentService['setThumbnail']>>;
    try {
      for (const rendition of [sm, lg]) {
        const { id: blobId } = await this.fileService.upload(
          rendition.buffer,
          rendition.mimeType,
          rendition.name,
        );
        stored.push(blobId);
      }
      result = await this.documentService.setThumbnail(id, {
        smId: stored[0],
        lgId: stored[1],
        hash: validHash,
      });
    } catch (err) {
      await this.deleteBlobIds(stored);
      throw err;
    }
    if (!result) {
      // Trashed or deleted while the renditions were uploading.
      await this.deleteBlobIds(stored);
      throw new NotFoundException('Document not found');
    }
    await this.deleteBlobIds(result.previous);
    return {
      thumbnailVersion: result.doc.thumbnailAt!.toISOString(),
      thumbnailHash: validHash,
    };
  }

  /**
   * Replace a document's share card (docs/design/share-link-previews.md):
   * multipart `card` (PNG or JPEG, ≤ 400 KB) plus a `key` text field naming
   * what it shows. Gated and throttled like `PUT .../thumbnail`: any
   * workspace member. Stores the blob, points the row at it, then deletes
   * the one it replaced. Never advances `updatedAt`.
   */
  @Put('documents/:id/share-card')
  @Throttle(THUMBNAIL_THROTTLE)
  @UseInterceptors(
    FileFieldsInterceptor([{ name: 'card', maxCount: 1 }], {
      limits: { fileSize: MAX_SHARE_CARD_BYTES, files: 1, fields: 1 },
    }),
  )
  async putShareCard(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @UploadedFiles() files: { card?: ThumbnailUpload[] } | undefined,
    @Body('key') key: string | undefined,
  ): Promise<{ shareCardKey: string }> {
    const doc = await this.documentService.document({ id });
    if (!doc) {
      throw new NotFoundException('Document not found');
    }
    await this.workspaceService.assertMember(
      doc.workspaceId,
      Number(req.user.id),
    );
    const card = shareCardImage(files?.card?.[0]);
    const validKey = shareCardKey(key);

    let blobId: string | undefined;
    let result: Awaited<ReturnType<DocumentService['setShareCard']>>;
    try {
      ({ id: blobId } = await this.fileService.upload(
        card.buffer,
        card.mimeType,
        card.name,
      ));
      result = await this.documentService.setShareCard(id, {
        blobId,
        key: validKey,
      });
    } catch (err) {
      await this.deleteBlobIds(blobId ? [blobId] : []);
      throw err;
    }
    if (!result) {
      // Trashed or deleted while the card was uploading.
      await this.deleteBlobIds([blobId]);
      throw new NotFoundException('Document not found');
    }
    await this.deleteBlobIds(result.previous);
    return { shareCardKey: validKey };
  }

  @Patch('documents/:id')
  async updateDocument(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: UpdateDocumentDto,
  ): Promise<WithThumbnail<DocumentModel>> {
    const doc = await this.documentService.document({ id });
    if (!doc) {
      throw new NotFoundException('Document not found');
    }
    const userId = Number(req.user.id);
    // Renaming is an edit any member may do; moving is a manager-only action.
    const isManager = await this.resolveDocManager(doc, userId);

    const data: {
      title?: string;
      workspace?: { connect: { id: string } };
      folder?: { connect: { id: string } } | { disconnect: true };
    } = {};
    if (body.title !== undefined) {
      data.title = body.title;
    }
    if (body.workspaceId !== undefined) {
      if (!isManager) {
        throw new ForbiddenException(
          'Only the workspace owner or document owner can move this document',
        );
      }
      await this.workspaceService.assertMember(body.workspaceId, userId);
      data.workspace = { connect: { id: body.workspaceId } };
      // Moving to a different workspace: the current folder (if any) belongs to
      // the old workspace, so drop it — otherwise the document keeps a folderId
      // pointing across the workspace boundary. A caller that wants it filed in
      // the target workspace supplies `folderId` explicitly (handled below).
      if (body.workspaceId !== doc.workspaceId && body.folderId === undefined) {
        data.folder = { disconnect: true };
      }
    }
    if (body.folderId !== undefined) {
      if (!isManager) {
        throw new ForbiddenException(
          'Only the workspace owner or document owner can move this document',
        );
      }
      if (body.folderId === null) {
        data.folder = { disconnect: true };
      } else {
        const targetWorkspaceId = body.workspaceId ?? doc.workspaceId;
        await this.folderService.assertSameWorkspace(
          body.folderId,
          targetWorkspaceId,
        );
        data.folder = { connect: { id: body.folderId } };
      }
    }

    return withThumbnail(
      await this.documentService.updateDocument(
        { where: { id }, data },
        userId,
      ),
    );
  }

  /**
   * Move a document to the trash, or with `?permanent=true` delete it for
   * good. Both are manager-gated. Each reaches only one side of the trash: a
   * soft delete only live documents (trashing an already-trashed one is a
   * 404), a permanent delete only trashed ones (a live id is a 404). The
   * latter is what keeps a stale Trash page from destroying a document a
   * collaborator restored after it loaded — and the condition is re-checked
   * in the delete itself, so a restore that lands between the read and the
   * write still wins.
   */
  @Delete('documents/:id')
  async deleteDocument(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Query('permanent') permanent?: string,
  ): Promise<WithThumbnail<DocumentModel>> {
    const hard = isPermanent(permanent);
    const doc = hard
      ? await this.documentService.trashedDocument({ id })
      : await this.documentService.document({ id });
    if (!doc) {
      throw new NotFoundException('Document not found');
    }
    const userId = Number(req.user.id);
    if (!(await this.resolveDocManager(doc, userId))) {
      throw new ForbiddenException(
        'Only the workspace owner or document owner can delete this document',
      );
    }
    if (!hard) {
      await this.documentService.trashDocuments([id], userId);
      const trashed = await this.documentService.documentIncludingTrashed({
        id,
      });
      if (!trashed) throw new NotFoundException('Document not found');
      return withThumbnail(trashed);
    }
    if (!(await this.documentService.purgeTrashedDocument(id, userId))) {
      // Restored or purged by somebody else between the read and the write.
      throw new NotFoundException('Document not found in trash');
    }
    await this.deleteBlobs([doc]);
    return withThumbnail(doc);
  }

  /**
   * Restore a trashed document. Manager-gated, the same tier that trashed it.
   * A live or missing id is a 404. A document whose folder was deleted while
   * it sat in the trash comes back at the workspace root (`folderId` was
   * already `SetNull`ed by the folder delete).
   */
  @Post('documents/:id/restore')
  async restoreDocument(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<WithThumbnail<DocumentModel>> {
    const doc = await this.documentService.documentIncludingTrashed({ id });
    if (!doc || doc.deletedAt === null) {
      throw new NotFoundException('Document not found in trash');
    }
    const userId = Number(req.user.id);
    if (!(await this.resolveDocManager(doc, userId))) {
      throw new ForbiddenException(
        'Only the workspace owner or document owner can restore this document',
      );
    }
    const restored = await this.documentService.restoreDocument(id, userId);
    if (!restored) {
      // Restored or purged by somebody else between the read and the write.
      throw new NotFoundException('Document not found in trash');
    }
    return withThumbnail(restored);
  }

  /**
   * Bulk counterpart of `DELETE /documents/:id`: trash by default, delete for
   * good with `{ permanent: true }`. Atomic in its gate — any missing or
   * non-manageable id rejects the whole request before any write. For a
   * permanent delete a live id counts as missing: only the trash can be
   * emptied. Each destruction is then its own compare-and-set, so an id
   * restored after the gate survives, and `deleted` names only the ids that
   * were actually destroyed.
   */
  @Post('documents/delete')
  async deleteDocuments(
    @Req() req: AuthenticatedRequest,
    @Body() body: DeleteDocumentsDto,
  ): Promise<{ deleted: string[] }> {
    const userId = Number(req.user.id);
    if (body.ids.length === 0) {
      throw new BadRequestException('No documents specified');
    }
    const hard = body.permanent === true;
    const docs = await Promise.all(
      body.ids.map((id) =>
        hard
          ? this.documentService.trashedDocument({ id })
          : this.documentService.document({ id }),
      ),
    );
    const denied: string[] = [];
    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i];
      if (!doc || !(await this.resolveDocManager(doc, userId))) {
        denied.push(body.ids[i]);
      }
    }
    if (denied.length > 0) {
      throw new ForbiddenException(
        `Cannot delete documents you do not manage: ${denied.join(', ')}`,
      );
    }
    if (!hard) {
      await this.documentService.trashDocuments(body.ids, userId);
      return { deleted: body.ids };
    }
    const purged = await this.documentService.purgeTrashedDocuments(
      body.ids,
      userId,
    );
    const purgedIds = new Set(purged);
    await this.deleteBlobs(docs.filter((doc) => doc && purgedIds.has(doc.id)));
    return { deleted: purged };
  }

  /**
   * Best-effort blob cleanup after a permanent delete. A trashed document
   * keeps its blob (it can be restored), so this runs only once the row is
   * gone. A failed cleanup must not fail the delete, but is logged so an
   * orphaned object has operational visibility.
   */
  private async deleteBlobs(
    docs: Array<Pick<
      DocumentModel,
      'fileId' | 'thumbnailSmId' | 'thumbnailLgId' | 'shareCardId'
    > | null>,
  ): Promise<void> {
    for (const doc of docs) {
      if (doc) await this.deleteBlobIds(documentBlobIds(doc));
    }
  }

  /** Best-effort delete of stored blobs; failures are logged, not thrown. */
  private async deleteBlobIds(ids: string[]): Promise<void> {
    for (const id of ids) {
      await this.fileService.delete(id).catch((err) => {
        console.warn(
          `[DocumentController] Failed to delete blob ${id}:`,
          err instanceof Error ? err.message : err,
        );
      });
    }
  }
}
