import { BadRequestException } from '@nestjs/common';
import type { Document } from '@prisma/client';
import { VALID_FILE_ID_PATTERN } from '../file/file.constants';
import {
  type ThumbnailRendition,
  type ThumbnailUpload,
  validatedImage,
} from './document-thumbnail';

/**
 * Share cards (docs/design/share-link-previews.md): a 1200×630 branded image
 * the browser draws and uploads with `PUT /documents/:id/share-card`, served
 * to link-preview crawlers as `og:image` by `GET /s/:token/image`.
 */

/** Byte cap for a card; also the Multer per-file limit. */
export const MAX_SHARE_CARD_BYTES = 400 * 1024;

/**
 * PNG or JPEG only: WebP, which most thumbnails are, is what some unfurlers
 * fail to render — the reason share cards exist.
 */
const SHARE_CARD_TYPES = ['image/png', 'image/jpeg'] as const;

/**
 * The client's key for what the card shows. Opaque to the server; bounded
 * to a URL-safe token so the column holds nothing else.
 */
const SHARE_CARD_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Validate the uploaded card: present, ≤ 400 KB, PNG/JPEG by its bytes. */
export function shareCardImage(
  file: ThumbnailUpload | undefined,
): ThumbnailRendition {
  return validatedImage(file, {
    label: 'share card',
    maxBytes: MAX_SHARE_CARD_BYTES,
    types: SHARE_CARD_TYPES,
    baseName: 'share-card',
  });
}

/** Validate the `key` text field. */
export function shareCardKey(value: unknown): string {
  if (typeof value !== 'string' || !SHARE_CARD_KEY_PATTERN.test(value)) {
    throw new BadRequestException(
      '"key" must be 1-64 characters of A-Z, a-z, 0-9, "_" or "-"',
    );
  }
  return value;
}

/** The stored card's blob id, or null when there is none. */
export function shareCardBlobId(
  doc: Pick<Document, 'shareCardId'>,
): string | null {
  const id = doc.shareCardId;
  return id && VALID_FILE_ID_PATTERN.test(id) ? id : null;
}
