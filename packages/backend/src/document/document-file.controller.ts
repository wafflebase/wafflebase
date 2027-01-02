import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Param,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { parseFieldList, type FieldList } from '@wafflebase/docs';
import type { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { OptionalJwtAuthGuard } from 'src/auth/optional-jwt-auth.guard';
import { DocumentService } from './document.service';
import { WorkspaceService } from '../workspace/workspace.service';
import { ShareLinkService } from '../share-link/share-link.service';
import { FileService } from '../file/file.service';
import { VALID_FILE_ID_PATTERN } from '../file/file.constants';
import { sendDocumentMedia } from './document-media';
import { fileResponseHeaders } from './file-response.util';
import {
  THUMBNAIL_THROTTLE,
  isThumbnailSize,
  thumbnailBlobId,
  thumbnailContentType,
} from './document-thumbnail';

/**
 * The one document route that serves both workspace members (JWT) and
 * anonymous share-link viewers (`?token=`). It lives in its own controller
 * so the rest of `DocumentController` stays strictly JWT-gated at the class
 * level; here we resolve access manually.
 */
@Controller()
@UseGuards(OptionalJwtAuthGuard)
export class DocumentFileController {
  private readonly logger = new Logger(DocumentFileController.name);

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
   * A video or sound the deck `id` plays, with the same access rule as its
   * file and byte ranges, which browsers need to seek. A 401 rather than a 403
   * without any credential lets the web app renew a lapsed session.
   */
  @Get('documents/:id/media/:fileId')
  @Throttle(THUMBNAIL_THROTTLE)
  async getDocumentMedia(
    @Param('id') id: string,
    @Param('fileId') fileId: string,
    @Query('token') token: string | undefined,
    @Headers('range') range: string | undefined,
    @Req() req: { user?: { id: number | string } },
    @Res() res: Response,
  ): Promise<void> {
    if (req.user?.id === undefined && !token) throw new UnauthorizedException();
    const doc = await this.documentService.document({ id });
    if (!doc) {
      throw new NotFoundException('Document not found');
    }
    await this.assertCanRead(doc.workspaceId, id, req.user?.id, token);
    await sendDocumentMedia(
      this.documentService,
      this.fileService,
      fileId,
      range,
      res,
    );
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
    const contentType = blobId ? thumbnailContentType(blobId) : null;
    if (!blobId || !contentType) {
      throw new NotFoundException('Document has no thumbnail');
    }
    // A blob replaced by a concurrent upload since the row was read is gone:
    // `getObject` answers that 404 itself.
    const { body } = await this.fileService.getObject(blobId);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(Buffer.from(body));
  }

  /**
   * Where the answers of a form go, for filling it in the editor
   * (docs/design/docs/docs-fillable-forms.md), or null for a document that is
   * no form. Whoever may read the document may read it: it describes the form
   * and holds no answer. One that is not valid is an error and not null: the
   * editor keeps pictures of its page only of what is known to be no form.
   */
  @Get('documents/:id/field-list')
  @Throttle(THUMBNAIL_THROTTLE)
  async getFieldList(
    @Param('id') id: string,
    @Query('token') token: string | undefined,
    @Req() req: { user?: { id: number | string } },
  ): Promise<{ fieldList: FieldList | null }> {
    if (req.user?.id === undefined && !token) throw new UnauthorizedException();
    const doc = await this.documentService.document({ id });
    if (!doc) {
      throw new NotFoundException('Document not found');
    }
    try {
      await this.assertCanRead(doc.workspaceId, id, req.user?.id, token);
    } catch (e) {
      // Not 403, which would tell that the document exists.
      if (e instanceof ForbiddenException) {
        throw new NotFoundException('Document not found');
      }
      throw e;
    }
    const stored =
      doc.type === 'doc' ? await this.documentService.fieldList(id) : null;
    if (stored === null) return { fieldList: null };
    try {
      return { fieldList: parseFieldList(stored) };
    } catch (e) {
      // The list holds no answers, so its error is safe to log.
      this.logger.error(`invalid field list on ${id}: ${e}`);
      throw new InternalServerErrorException(
        'The field list stored with this document is not valid',
      );
    }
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
