import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CUSTOM_EMOJI_NAME, customEmojiKey } from '@wafflebase/core/emoji';
import { readFileSync } from 'fs';
import { PrismaService } from '../database/prisma.service';
import { ImageService } from '../image/image.service';
import { ChatBus } from './chat-bus';
import { ChatChannelService } from './chat-channel.service';

/**
 * Workspace custom emoji (`docs/design/chat-custom-emoji.md`): a named image
 * any member uploads, used as `:name:` in bodies and `custom:<id>` in
 * reactions. The image lives under `{workspaceId}/emoji/`, a prefix no
 * generic image route can address (their ids are bare `<uuid>.<ext>`), so
 * only this module reads or deletes it: a member cannot remove someone
 * else's emoji through `DELETE /api/v1/workspaces/:wid/images/:id`.
 */

/** Emoji one workspace may hold; past it an upload is a 409. */
export const MAX_WORKSPACE_EMOJI = 500;
/** The byte cap of one emoji image. */
export const MAX_EMOJI_BYTES = 256 * 1024;
/**
 * The Multer `fileSize` for the upload route: busboy trips at
 * `fileSize === limit`, so `+ 1` admits an image of exactly the cap (see
 * `IMAGE_UPLOAD_MULTER_LIMIT_BYTES`). Past it Nest answers 413.
 */
export const EMOJI_UPLOAD_MULTER_LIMIT_BYTES = MAX_EMOJI_BYTES + 1;

/**
 * The largest width or height an emoji may declare. 256 KB of compressed
 * pixels can still declare a canvas every member's browser must allocate
 * to decode, so the header is read and bounded before the image is kept.
 */
export const MAX_EMOJI_DIMENSION = 1024;

export type EmojiMimeType = 'image/png' | 'image/gif' | 'image/webp';

/** Where a workspace's emoji images live in the image store. */
export function emojiKeyPrefix(workspaceId: string): string {
  return `${workspaceId}/emoji`;
}

export interface CustomEmojiDto {
  id: string;
  /** Without colons. */
  name: string;
  /** `/workspaces/<workspaceId>/chat/emoji/<id>/image`, member-gated. */
  url: string;
  createdBy: { id: number; username: string } | null;
  createdAt: string;
}

const NAME_TAKEN = 'An emoji with that name already exists';
const LIMIT_REACHED = `This workspace already has ${MAX_WORKSPACE_EMOJI} emoji`;
const BAD_TYPE = 'Emoji must be a PNG, GIF or WebP image';
const TOO_LARGE = `Emoji must be at most ${MAX_EMOJI_BYTES / 1024} KB`;
const TOO_WIDE = `Emoji must be at most ${MAX_EMOJI_DIMENSION}×${MAX_EMOJI_DIMENSION} pixels`;

/**
 * The image type `bytes` actually holds, by magic number: the multipart
 * MIME is whatever the client said, so it is never trusted.
 */
export function sniffEmojiType(bytes: Buffer): EmojiMimeType | null {
  const ascii = (from: number, to: number) =>
    bytes.subarray(from, to).toString('latin1');
  if (
    bytes.length >= 8 &&
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 6 &&
    (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')
  ) {
    return 'image/gif';
  }
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/**
 * The canvas size an image's header declares, or null when the header is
 * cut short or unknown. PNG reads IHDR, GIF the logical screen, WebP its
 * `VP8 ` / `VP8L` / `VP8X` chunk.
 *
 * The same three headers are read by `imageNaturalSize`
 * (`packages/slides/src/export/pptx/image-size.ts`) for the PPTX exporter,
 * which neither slides entry point re-exports, so the upload path reads them
 * here. The two must accept the same bytes: each WebP payload's fixed
 * signature is checked rather than read out of an unexpected layout, as
 * `imageNaturalSize` does.
 */
export function emojiDimensions(
  bytes: Buffer,
  type: EmojiMimeType,
): { width: number; height: number } | null {
  if (type === 'image/png') {
    if (bytes.length < 24 || bytes.toString('latin1', 12, 16) !== 'IHDR') {
      return null;
    }
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (type === 'image/gif') {
    if (bytes.length < 10) return null;
    return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  }
  const chunk = bytes.toString('latin1', 12, 16);
  if (chunk === 'VP8 ' && bytes.length >= 30) {
    // The key-frame start code precedes the two 14-bit fields.
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return null;
    }
    return {
      width: bytes.readUInt16LE(26) & 0x3fff,
      height: bytes.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunk === 'VP8L' && bytes.length >= 25) {
    if (bytes[20] !== 0x2f) return null;
    const [b0, b1, b2, b3] = bytes.subarray(21, 25);
    return {
      width: 1 + (((b1 & 0x3f) << 8) | b0),
      height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
    };
  }
  if (chunk === 'VP8X' && bytes.length >= 30) {
    return {
      width: 1 + bytes.readUIntLE(24, 3),
      height: 1 + bytes.readUIntLE(27, 3),
    };
  }
  return null;
}

let standard: Set<string> | null = null;

/**
 * Every iamcal shortcode of the pinned `emojibase-data`, loaded once. A
 * custom name may not be one, so `:smile:` always means the Unicode emoji.
 * Read through `fs` like `emojiIndex()`.
 */
export function standardShortcodes(): Set<string> {
  if (!standard) {
    const path = require.resolve('emojibase-data/en/shortcodes/iamcal.json');
    const data = JSON.parse(readFileSync(path, 'utf8')) as Record<
      string,
      string | string[]
    >;
    standard = new Set(Object.values(data).flat());
  }
  return standard;
}

/** `name` as stored, or a 400 saying why it cannot be one. */
export function validateEmojiName(name: unknown): string {
  if (typeof name !== 'string' || !CUSTOM_EMOJI_NAME.test(name)) {
    throw new BadRequestException(
      'Emoji names are 2-32 lowercase letters, digits, - or _',
    );
  }
  if (standardShortcodes().has(name)) {
    throw new BadRequestException(`:${name}: is already a standard emoji`);
  }
  return name;
}

const EMOJI_SELECT = {
  id: true,
  name: true,
  imageId: true,
  createdAt: true,
  createdBy: { select: { id: true, username: true } },
} satisfies Prisma.WorkspaceEmojiSelect;

type EmojiRow = Prisma.WorkspaceEmojiGetPayload<{
  select: typeof EMOJI_SELECT;
}>;

function toDto(workspaceId: string, row: EmojiRow): CustomEmojiDto {
  return {
    id: row.id,
    name: row.name,
    url: `/workspaces/${workspaceId}/chat/emoji/${row.id}/image`,
    createdBy: row.createdBy
      ? { id: row.createdBy.id, username: row.createdBy.username }
      : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
  );
}

@Injectable()
export class ChatEmojiService {
  private readonly logger = new Logger(ChatEmojiService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChatChannelService,
    private readonly images: ImageService,
    private readonly bus: ChatBus,
  ) {}

  /** The workspace's emoji, by name. */
  async list(
    userId: number,
    workspaceIdOrSlug: string,
  ): Promise<CustomEmojiDto[]> {
    const { workspaceId } = await this.channels.assertWorkspaceMember(
      userId,
      workspaceIdOrSlug,
    );
    const rows = await this.prisma.workspaceEmoji.findMany({
      where: { workspaceId },
      orderBy: { name: 'asc' },
      select: EMOJI_SELECT,
    });
    return rows.map((row) => toDto(workspaceId, row));
  }

  /**
   * Store `file` as the workspace's `:name:`. The cheap refusals (name,
   * type, size, count, a taken name) come before the image is stored; a
   * name taken by a racing upload is caught on insert and the stored image
   * deleted again.
   */
  async create(
    userId: number,
    workspaceIdOrSlug: string,
    rawName: unknown,
    file: Buffer | undefined,
  ): Promise<CustomEmojiDto> {
    const { workspaceId } = await this.channels.assertWorkspaceMember(
      userId,
      workspaceIdOrSlug,
    );
    const name = validateEmojiName(rawName);
    if (!file || file.length === 0) {
      throw new BadRequestException('No file uploaded');
    }
    if (file.length > MAX_EMOJI_BYTES) {
      throw new PayloadTooLargeException(TOO_LARGE);
    }
    const mimeType = sniffEmojiType(file);
    if (!mimeType) throw new BadRequestException(BAD_TYPE);
    const size = emojiDimensions(file, mimeType);
    if (!size) throw new BadRequestException(BAD_TYPE);
    if (
      size.width === 0 ||
      size.height === 0 ||
      size.width > MAX_EMOJI_DIMENSION ||
      size.height > MAX_EMOJI_DIMENSION
    ) {
      throw new BadRequestException(TOO_WIDE);
    }

    const [count, taken] = await Promise.all([
      this.prisma.workspaceEmoji.count({ where: { workspaceId } }),
      this.prisma.workspaceEmoji.findUnique({
        where: { workspaceId_name: { workspaceId, name } },
        select: { id: true },
      }),
    ]);
    if (taken) throw new ConflictException(NAME_TAKEN);
    if (count >= MAX_WORKSPACE_EMOJI) {
      throw new ConflictException(LIMIT_REACHED);
    }

    const image = await this.images.upload(
      file,
      mimeType,
      name,
      emojiKeyPrefix(workspaceId),
    );
    let row: EmojiRow;
    try {
      row = await this.prisma.workspaceEmoji.create({
        data: { workspaceId, name, imageId: image.id, createdById: userId },
        select: EMOJI_SELECT,
      });
    } catch (err) {
      await this.deleteImage(workspaceId, image.id);
      if (isUniqueViolation(err)) throw new ConflictException(NAME_TAKEN);
      throw err;
    }
    await this.bus.notifyEmoji(workspaceId);
    return toDto(workspaceId, row);
  }

  /** An emoji's image, for any member of its workspace. */
  async image(
    userId: number,
    workspaceIdOrSlug: string,
    id: string,
  ): Promise<{ body: Uint8Array; contentType: string }> {
    const { workspaceId } = await this.channels.assertWorkspaceMember(
      userId,
      workspaceIdOrSlug,
    );
    const emoji = await this.prisma.workspaceEmoji.findFirst({
      where: { id, workspaceId },
      select: { imageId: true },
    });
    if (!emoji) throw new NotFoundException('Emoji not found');
    try {
      return await this.images.getObject(
        `${emojiKeyPrefix(workspaceId)}/${emoji.imageId}`,
      );
    } catch {
      throw new NotFoundException('Emoji not found');
    }
  }

  /**
   * Delete an emoji: its uploader or the workspace owner only. The row goes
   * first, so a reaction add holding it `FOR SHARE` (`ChatReactionService`)
   * either commits before and its row is swept here, or waits and finds the
   * emoji gone. The image is deleted after commit, best effort.
   */
  async remove(
    userId: number,
    workspaceIdOrSlug: string,
    id: string,
  ): Promise<void> {
    const { workspaceId, role } = await this.channels.assertWorkspaceMember(
      userId,
      workspaceIdOrSlug,
    );
    const emoji = await this.prisma.workspaceEmoji.findFirst({
      where: { id, workspaceId },
      select: { id: true, imageId: true, createdById: true },
    });
    if (!emoji) throw new NotFoundException('Emoji not found');
    if (emoji.createdById !== userId && role !== 'owner') {
      throw new ForbiddenException(
        'Only its uploader or the workspace owner can delete an emoji',
      );
    }
    const key = customEmojiKey(emoji.id);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.workspaceEmoji.deleteMany({
        where: { id: emoji.id, workspaceId },
      });
      if (count === 0) throw new NotFoundException('Emoji not found');
      await tx.chatMessageReaction.deleteMany({ where: { emoji: key } });
      await tx.chatEmojiRecent.deleteMany({ where: { emoji: key } });
    });
    await this.deleteImage(workspaceId, emoji.imageId);
    await this.bus.notifyEmoji(workspaceId);
  }

  /** Delete a stored image, logging rather than throwing. */
  private async deleteImage(workspaceId: string, imageId: string) {
    try {
      await this.images.delete(`${emojiKeyPrefix(workspaceId)}/${imageId}`);
    } catch (err) {
      this.logger.warn(
        `emoji image delete failed for ${emojiKeyPrefix(workspaceId)}/${imageId}: ${String(err)}`,
      );
    }
  }
}
