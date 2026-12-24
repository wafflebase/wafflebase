import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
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
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { FONT_UPLOAD_OPTIONS, storeFont } from './font-upload';
import { VALID_FONT_ID_PATTERN, isMissingObject } from './image.constants';
import { ImageService } from './image.service';

/**
 * Fonts embedded in imported decks (`meta.fonts`). Same model as
 * `ImageController`: a session uploads, and anyone holding the unguessable
 * id reads, which is what lets a share-link viewer see the deck's fonts.
 * `storeFont` validates uploads. `fsType` is the font's own embedding
 * declaration, not proof of a licence (docs/design/slides/slides-fonts.md).
 */
@Controller('fonts')
@Throttle({ default: { limit: 600, ttl: 60_000 } })
export class FontController {
  constructor(private readonly imageService: ImageService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(FileInterceptor('file', FONT_UPLOAD_OPTIONS))
  upload(
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ id: string; url: string }> {
    return storeFont(this.imageService, file);
  }

  @Get(':id')
  async get(@Param('id') id: string, @Res() res: Response): Promise<void> {
    if (!VALID_FONT_ID_PATTERN.test(id)) {
      throw new BadRequestException('Invalid font id');
    }
    const { body } = await this.imageService.getFont(id).catch((err) => {
      if (isMissingObject(err)) throw new NotFoundException('Font not found');
      throw err;
    });
    // From the id, never from storage: see `EXT_CONTENT_TYPE` in
    // `image.controller.ts`.
    res.setHeader(
      'Content-Type',
      id.toLowerCase().endsWith('.otf') ? 'font/otf' : 'font/ttf',
    );
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(Buffer.from(body));
  }
}
