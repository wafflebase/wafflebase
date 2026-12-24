import {
  Controller,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { FONT_UPLOAD_OPTIONS, storeFont } from '../../image/font-upload';
import { ImageService } from '../../image/image.service';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';

/**
 * Stores a font embedded in a deck the CLI imports; the web app uses
 * `POST /fonts`. Guarded and throttled like `ApiV1ImagesController`. The
 * workspace only authorizes the upload: the font is stored, and read back,
 * under the public `/fonts/:id`, the one `src` that `meta.fonts` accepts.
 */
@Controller('api/v1/workspaces/:workspaceId/fonts')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
@Throttle({ default: { limit: 600, ttl: 60_000 } })
export class ApiV1FontsController {
  constructor(private readonly imageService: ImageService) {}

  @Post()
  @UseInterceptors(FileInterceptor('file', FONT_UPLOAD_OPTIONS))
  upload(
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ id: string; url: string }> {
    return storeFont(this.imageService, file);
  }
}
