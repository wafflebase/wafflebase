import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { OptionalJwtAuthGuard } from 'src/auth/optional-jwt-auth.guard';
import { DocumentService } from './document.service';
import { WorkspaceService } from '../workspace/workspace.service';
import { ShareLinkService } from '../share-link/share-link.service';
import { FileService } from '../file/file.service';
import { VALID_FILE_ID_PATTERN } from '../file/file.constants';
import { fileResponseHeaders } from './file-response.util';
import { isThumbnailSize, thumbnailBlobId } from './document-thumbnail';

// A documents grid requests one preview per visible card at once; the global
// 120/min would 429 a large folder. Matches the image read routes.
const THUMBNAIL_THROTTLE = { default: { limit: 600, ttl: 60_000 } } as const;

/**
 * The formats `PUT /documents/:id/thumbnail` accepts, by the extension it
 * gives the stored blob. The response type is derived from the id we minted,
 * never echoed from storage.
 */
const THUMBNAIL_CONTENT_TYPES: Record<string, string> = {
  webp: 'image/webp',
  png: 'image/png',
  jpg: 'image/jpeg',
};

/**
 * The one document route that serves both workspace members (JWT) and
 * anonymous share-link viewers (`?token=`). It lives in its own controller
 * so the rest of `DocumentController` stays strictly JWT-gated at the class
 * level; here we resolve access manually.
 */
@Controller()
@UseGuards(OptionalJwtAuthGuard)
export class DocumentFileController {
  constructor(
    private readonly documentService: DocumentService,
    private readonly workspaceService: WorkspaceService,
    private readonly shareLinkService: ShareLinkService,
    private readonly fileService: FileService,
  ) {}

  @Get('documents/:id/file')
  async getDocumentFile(
    @Param('id') id: string,
    @Query('token') token: string | undefined,
    @Req() req: { user?: { id: number | string } },
    @Res() res: Response,
  ): Promise<void> {
    const doc = await this.documentService.document({ id });
    if (!doc) {
      throw new NotFoundException('Document not found');
    }

    await this.assertCanRead(doc.workspaceId, id, req.user?.id, token);

    if (!doc.fileId || !VALID_FILE_ID_PATTERN.test(doc.fileId)) {
      throw new NotFoundException('Document has no file');
    }
    const { body, contentType } = await this.fileService.getObject(doc.fileId);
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

  /**
   * A document's preview rendition (docs/design/document-thumbnails.md), with
   * the same access rule as its file. The URL carries `v=<thumbnailVersion>`,
   * which changes on every upload, so the response is cacheable forever: a
   * remounted list row is served from the browser cache, not refetched.
   */
  @Get('documents/:id/thumbnail')
  @Throttle(THUMBNAIL_THROTTLE)
  async getDocumentThumbnail(
    @Param('id') id: string,
    @Query('size') size: string | undefined,
    @Query('token') token: string | undefined,
    @Req() req: { user?: { id: number | string } },
    @Res() res: Response,
  ): Promise<void> {
    const rendition = size ?? 'sm';
    if (!isThumbnailSize(rendition)) {
      throw new BadRequestException('size must be "sm" or "lg"');
    }
    const doc = await this.documentService.document({ id });
    if (!doc) {
      throw new NotFoundException('Document not found');
    }

    await this.assertCanRead(doc.workspaceId, id, req.user?.id, token);

    const blobId = thumbnailBlobId(doc, rendition);
    const contentType = blobId
      ? THUMBNAIL_CONTENT_TYPES[blobId.split('.').pop()!.toLowerCase()]
      : undefined;
    if (!blobId || !contentType) {
      throw new NotFoundException('Document has no thumbnail');
    }
    const { body } = await this.fileService.getObject(blobId);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(Buffer.from(body));
  }

  /**
   * Read access = workspace member (via JWT) OR a valid, unexpired share
   * token whose `documentId` matches this document. Share role is irrelevant
   * for viewing the bytes; it only gates comment writes (client-side).
   */
  private async assertCanRead(
    workspaceId: string,
    documentId: string,
    userId: number | string | undefined,
    token: string | undefined,
  ): Promise<void> {
    if (userId !== undefined) {
      try {
        await this.workspaceService.assertMember(workspaceId, Number(userId));
        return;
      } catch {
        // Fall through to the share-token path.
      }
    }
    if (token) {
      // findByToken throws NotFoundException / GoneException(410) itself.
      const link = await this.shareLinkService.findByToken(token);
      if (link.documentId === documentId) return;
    }
    throw new ForbiddenException('Not allowed to read this document');
  }
}
