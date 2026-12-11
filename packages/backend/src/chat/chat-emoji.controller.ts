import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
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
import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UserThrottlerGuard } from '../notification/user-throttler.guard';
import {
  ChatEmojiService,
  CustomEmojiDto,
  EMOJI_UPLOAD_MULTER_LIMIT_BYTES,
} from './chat-emoji';

/** Emoji uploads per user: 10 a minute (chat-custom-emoji.md § Limits). */
const EMOJI_UPLOAD_THROTTLE = { default: { ttl: 60_000, limit: 10 } };

/**
 * A workspace's custom emoji (`docs/design/chat-custom-emoji.md` § REST).
 * Any member lists and uploads; the uploader or the owner deletes. A
 * non-member gets 404, like every chat route.
 */
@Controller('workspaces/:workspaceId/chat/emoji')
@UseGuards(JwtAuthGuard)
export class ChatCustomEmojiController {
  constructor(private readonly emoji: ChatEmojiService) {}

  @Get()
  async list(
    @Param('workspaceId') workspaceId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<{ emoji: CustomEmojiDto[] }> {
    return {
      emoji: await this.emoji.list(Number(req.user.id), workspaceId),
    };
  }

  /**
   * Multipart `name` and `file`. Multer stops reading past the byte cap
   * (413); the type is sniffed from the bytes by the service, so the part's
   * declared MIME is ignored.
   */
  @Post()
  @UseGuards(UserThrottlerGuard)
  @Throttle(EMOJI_UPLOAD_THROTTLE)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: EMOJI_UPLOAD_MULTER_LIMIT_BYTES, files: 1 },
    }),
  )
  create(
    @Param('workspaceId') workspaceId: string,
    @Body('name') name: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() req: AuthenticatedRequest,
  ): Promise<CustomEmojiDto> {
    return this.emoji.create(
      Number(req.user.id),
      workspaceId,
      name,
      file?.buffer,
    );
  }

  /**
   * The emoji's image. Cached privately and for good: an emoji's image never
   * changes under its id (a new image is a new emoji).
   */
  @Get(':id/image')
  async image(
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const { body, contentType } = await this.emoji.image(
      Number(req.user.id),
      workspaceId,
      id,
    );
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(Buffer.from(body));
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<void> {
    await this.emoji.remove(Number(req.user.id), workspaceId, id);
  }
}
