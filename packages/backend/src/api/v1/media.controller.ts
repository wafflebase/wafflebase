import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import {
  mediaContentType,
  sendDocumentMedia,
} from '../../document/document-media';
import { DocumentService } from '../../document/document.service';
import { safeExtension } from '../../file/file-extension.util';
import { MAX_FILE_UPLOAD_BYTES } from '../../file/file.constants';
import { FileService } from '../../file/file.service';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';

/**
 * The videos and sounds of a deck the CLI imports or exports; the web app uses
 * `POST /files` and `GET /documents/:id/media/:fileId`. Same store, same limits.
 */
@Controller('api/v1/workspaces/:workspaceId')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
@Throttle({ default: { limit: 600, ttl: 60_000 } })
export class ApiV1MediaController {
  constructor(
    private readonly fileService: FileService,
    private readonly documentService: DocumentService,
  ) {}

  @Post('media')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_FILE_UPLOAD_BYTES } }),
  )
  async upload(
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ id: string; url: string }> {
    if (!file) throw new BadRequestException('No file uploaded');
    const ext = safeExtension(file.originalname);
    const type = mediaContentType(
      `00000000-0000-0000-0000-000000000000.${ext}`,
    );
    if (!type) throw new BadRequestException('Not an audio or video file');
    const { id } = await this.fileService.upload(
      file.buffer,
      type,
      file.originalname,
    );
    return { id, url: `/media/${id}` };
  }

  @Get('documents/:documentId/media/:fileId')
  async get(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Param('fileId') fileId: string,
    @Headers('range') range: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    await this.documentService.getDocumentOrThrow({
      id: documentId,
      workspaceId,
    });
    await sendDocumentMedia(
      this.documentService,
      this.fileService,
      fileId,
      range,
      res,
    );
  }
}
