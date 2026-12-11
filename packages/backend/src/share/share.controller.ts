import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { tmpdir } from 'os';
import { MAX_FILE_UPLOAD_BYTES } from '../file/file.constants';
import { UserThrottlerGuard } from '../notification/user-throttler.guard';
import { RemoveUploadedFilesInterceptor } from './remove-uploaded-files.interceptor';
import { ShareUploadDto } from './share.dto';
import { ShareRequest, ShareTokenGuard } from './share-token.guard';
import {
  MAX_SHARE_FILES,
  ShareChannel,
  ShareFolder,
  ShareMe,
  ShareResult,
  ShareService,
} from './share.service';

/**
 * The share extension's routes (docs/design/ios-share-extension.md § API),
 * and the only ones a share token opens. Throttled per user: the guard runs
 * first, so `UserThrottlerGuard` keys on the token's owner.
 */
@Controller('share')
@UseGuards(ShareTokenGuard, UserThrottlerGuard)
@Throttle({ default: { ttl: 60_000, limit: 120 } })
export class ShareController {
  constructor(private readonly share: ShareService) {}

  @Get('me')
  me(@Req() req: ShareRequest): Promise<ShareMe> {
    return this.share.me(req.user);
  }

  @Get('workspaces/:workspaceId/channels')
  channels(
    @Param('workspaceId') workspaceId: string,
    @Req() req: ShareRequest,
  ): Promise<ShareChannel[]> {
    return this.share.channelsOf(req.user.id, workspaceId);
  }

  @Get('workspaces/:workspaceId/folders')
  folders(
    @Param('workspaceId') workspaceId: string,
    @Req() req: ShareRequest,
  ): Promise<ShareFolder[]> {
    return this.share.foldersOf(req.user.id, workspaceId);
  }

  /**
   * Multipart. A share is a person's action from the share sheet, so the
   * bound is a human pace. Multer caps each file at the generic-file limit
   * while parsing, and the count at one message's cards; the per-kind
   * (image) cap is the service's, checked before anything is stored.
   *
   * Ten files of up to 100 MB would be a gigabyte in memory, so multer
   * spools them to the temp directory under random names (`dest`), the
   * service reads them one at a time, and
   * `RemoveUploadedFilesInterceptor` deletes them when the request ends,
   * however it ends.
   */
  @Post('workspaces/:workspaceId/uploads')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @UseInterceptors(
    // `limits.files` as well as `maxCount`: past the count, multer 2 raises
    // a message Nest's error mapping no longer recognizes (a 500), while
    // busboy's file limit trips first and maps to a 400.
    FilesInterceptor('files', MAX_SHARE_FILES, {
      dest: tmpdir(),
      limits: { fileSize: MAX_FILE_UPLOAD_BYTES, files: MAX_SHARE_FILES },
    }),
    RemoveUploadedFilesInterceptor,
  )
  upload(
    @Param('workspaceId') workspaceId: string,
    @Req() req: ShareRequest,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
    @Body() body: ShareUploadDto,
  ): Promise<ShareResult> {
    return this.share.upload(req.user.id, workspaceId, files ?? [], body);
  }
}
