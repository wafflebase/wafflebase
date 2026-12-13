import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { DocumentService } from '../../document/document.service';
import {
  blobDocumentTitle,
  createBlobDocument,
} from '../../document/blob-document';
import { fileResponseHeaders } from '../../document/file-response.util';
import { withThumbnail } from '../../document/document-thumbnail';
import { FileService } from '../../file/file.service';
import { FolderService } from '../../folder/folder.service';
import {
  MAX_FILE_UPLOAD_BYTES,
  VALID_FILE_ID_PATTERN,
} from '../../file/file.constants';
import { AuthenticatedRequest } from '../../auth/auth.types';

/**
 * Blob documents over the API-key-capable v1 surface — the CLI's equivalent of
 * dropping a file on the documents list.
 *
 * The browser uploads the blob and creates the document in two calls, because
 * its queue must survive a reload and resume without orphaning a second blob.
 * A CLI invocation has no resumable state, so upload here is one call that does
 * both and cleans up the blob if the document row fails — no orphan, and no
 * two-phase protocol for clients to get wrong.
 */
@Controller('api/v1/workspaces/:workspaceId/files')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
// Match the inline-image routes' raised bucket: a scripted upload loop bursts
// past the global 120/min default.
@Throttle({ default: { limit: 600, ttl: 60_000 } })
export class ApiV1FilesController {
  constructor(
    private readonly fileService: FileService,
    private readonly documentService: DocumentService,
    private readonly folderService: FolderService,
  ) {}

  @Post()
  // Cap at the Multer layer so an oversized body is rejected during parsing
  // rather than being fully buffered into memory first.
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_FILE_UPLOAD_BYTES } }),
  )
  async upload(
    @Param('workspaceId') workspaceId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { title?: string; folderId?: string },
    @Req() req: AuthenticatedRequest,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded');
    }
    // The API key `write` scope is enforced by `ApiKeyWriteScopeGuard` on the
    // controller, so a read-scoped key never reaches this handler and no
    // upload is stored for it.

    // Resolve the title before storing anything: a rejected title should not
    // cost an upload, even though `createBlobDocument`'s cleanup would
    // cover it.
    const title = blobDocumentTitle(body?.title, file.originalname);
    // Same reasoning as the title: resolve before storing anything, so a
    // folder from another workspace costs no upload. `assertSameWorkspace` is
    // the check `document.controller.ts` already applies on its create path —
    // without it, a workspace-scoped caller could file a document into a
    // folder they cannot otherwise reach.
    const folderId = body?.folderId?.trim() || undefined;
    if (folderId) {
      await this.folderService.assertSameWorkspace(folderId, workspaceId);
    }
    return withThumbnail(
      await createBlobDocument(this.fileService, this.documentService, {
        file,
        title,
        workspaceId,
        userId: Number(req.user.id),
        folderId,
      }),
    );
  }

  @Get(':documentId')
  async download(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Res() res: Response,
  ): Promise<void> {
    const doc = await this.documentService.getDocumentOrThrow({
      id: documentId,
      workspaceId,
    });
    if (!doc.fileId || !VALID_FILE_ID_PATTERN.test(doc.fileId)) {
      throw new NotFoundException('Document has no file');
    }

    const { body, contentType } = await this.fileService.getObject(doc.fileId);
    // Same derived-not-echoed rule as `GET /documents/:id/file`; reusing the
    // helper keeps one serving policy rather than two that can drift.
    const headers = fileResponseHeaders(
      doc.type,
      contentType,
      doc.title,
      doc.fileId,
    );
    res.setHeader('Content-Type', headers.contentType);
    res.setHeader('Content-Disposition', headers.disposition);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(Buffer.from(body));
  }
}
