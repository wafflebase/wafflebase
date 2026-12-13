import { BadRequestException } from '@nestjs/common';
import type { Document } from '@prisma/client';
import { VALID_FILE_ID_PATTERN } from '../file/file.constants';

/**
 * Document list previews (docs/design/document-thumbnails.md). Clients render
 * two renditions — `sm` (longest edge ≤160px) and `lg` (≤800px) — plus a
 * ThumbHash placeholder and upload them with `PUT /documents/:id/thumbnail`;
 * `GET /documents/:id/thumbnail?size=` serves them back.
 */
export type ThumbnailSize = 'sm' | 'lg';

/**
 * Rate limit for both thumbnail routes. A documents grid requests one
 * preview per visible card at once, and a list backfilling previews uploads
 * them in a burst; the global 120/min would 429 a large folder. Matches the
 * image and file routes.
 */
export const THUMBNAIL_THROTTLE = {
  default: { limit: 600, ttl: 60_000 },
} as const;

/** Per-rendition byte caps. `lg` is also the Multer per-file limit. */
export const MAX_THUMBNAIL_BYTES: Record<ThumbnailSize, number> = {
  sm: 64 * 1024,
  lg: 512 * 1024,
};

/**
 * A base64 ThumbHash. Real ones are ~25–35 characters; 64 leaves room for
 * padding and any aspect ratio without letting the column hold anything else.
 */
const THUMBHASH_PATTERN = /^[A-Za-z0-9+/]{1,62}={0,2}$/;
const MAX_THUMBHASH_LENGTH = 64;

/**
 * The image formats a rendition may be, keyed by the MIME type it is stored
 * and served as, with the magic bytes that identify it. The upload's own
 * `Content-Type` is client-supplied, so the bytes must agree with it: a
 * "png" that is really HTML never gets stored.
 */
const THUMBNAIL_FORMATS: Record<
  string,
  { ext: string; matches: (b: Buffer) => boolean }
> = {
  'image/webp': {
    ext: 'webp',
    matches: (b) =>
      b.length >= 12 &&
      b.toString('latin1', 0, 4) === 'RIFF' &&
      b.toString('latin1', 8, 12) === 'WEBP',
  },
  'image/png': {
    ext: 'png',
    matches: (b) =>
      b.length >= 8 &&
      b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  },
  'image/jpeg': {
    ext: 'jpg',
    matches: (b) =>
      b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
};

export type ThumbnailUpload = Pick<
  Express.Multer.File,
  'buffer' | 'mimetype' | 'size'
>;

/** A validated rendition, ready for `FileService.upload`. */
export type ThumbnailRendition = {
  buffer: Buffer;
  mimeType: string;
  /** Synthetic upload name; only its extension reaches the blob id. */
  name: string;
};

/**
 * Validate one uploaded rendition: present, within its cap, and an image of
 * an allowed format whose bytes match its declared type.
 */
export function thumbnailRendition(
  size: ThumbnailSize,
  file: ThumbnailUpload | undefined,
): ThumbnailRendition {
  if (!file) {
    throw new BadRequestException(`Missing "${size}" thumbnail`);
  }
  const cap = MAX_THUMBNAIL_BYTES[size];
  if (file.buffer.length > cap) {
    throw new BadRequestException(
      `"${size}" thumbnail too large (max ${cap / 1024} KB)`,
    );
  }
  const mimeType = (file.mimetype ?? '').toLowerCase();
  const format = THUMBNAIL_FORMATS[mimeType];
  if (!format) {
    throw new BadRequestException(
      `"${size}" thumbnail must be image/webp, image/png or image/jpeg`,
    );
  }
  if (!format.matches(file.buffer)) {
    throw new BadRequestException(
      `"${size}" thumbnail is not a valid ${mimeType}`,
    );
  }
  return {
    buffer: file.buffer,
    mimeType,
    name: `thumbnail-${size}.${format.ext}`,
  };
}

/** Validate the ThumbHash text field, returning it trimmed. */
export function thumbnailHash(value: unknown): string {
  const hash = typeof value === 'string' ? value.trim() : '';
  if (
    hash.length === 0 ||
    hash.length > MAX_THUMBHASH_LENGTH ||
    !THUMBHASH_PATTERN.test(hash)
  ) {
    throw new BadRequestException('"hash" must be a base64 ThumbHash');
  }
  return hash;
}

export function isThumbnailSize(value: unknown): value is ThumbnailSize {
  return value === 'sm' || value === 'lg';
}

type ThumbnailColumns = Pick<
  Document,
  'thumbnailSmId' | 'thumbnailLgId' | 'thumbnailHash' | 'thumbnailAt'
>;

/**
 * The type a stored rendition is served as, derived from the extension of
 * the blob id we minted — never echoed from storage — or null for one that
 * is not a rendition format.
 */
export function thumbnailContentType(blobId: string): string | null {
  const ext = blobId.split('.').pop()?.toLowerCase();
  const entry = Object.entries(THUMBNAIL_FORMATS).find(
    ([, format]) => format.ext === ext,
  );
  return entry ? entry[0] : null;
}

/** The stored blob id of one rendition, or null when there is none. */
export function thumbnailBlobId(
  doc: Pick<Document, 'thumbnailSmId' | 'thumbnailLgId'>,
  size: ThumbnailSize,
): string | null {
  const id = size === 'sm' ? doc.thumbnailSmId : doc.thumbnailLgId;
  return id && VALID_FILE_ID_PATTERN.test(id) ? id : null;
}

/**
 * A document row as the API returns it: the internal thumbnail columns are
 * replaced by the two fields clients use — `thumbnailVersion`, an opaque
 * cache-busting token (the ISO time of the last write; null = no preview),
 * and `thumbnailHash`, the base64 ThumbHash placeholder.
 */
export type WithThumbnail<T extends ThumbnailColumns> = Omit<
  T,
  'thumbnailSmId' | 'thumbnailLgId' | 'thumbnailHash' | 'thumbnailAt'
> & {
  thumbnailVersion: string | null;
  thumbnailHash: string | null;
};

export function withThumbnail<T extends ThumbnailColumns>(
  doc: T,
): WithThumbnail<T> {
  const {
    thumbnailSmId: smId,
    thumbnailLgId: lgId,
    thumbnailAt,
    thumbnailHash,
    ...rest
  } = doc;
  const hasPreview = !!thumbnailAt && !!smId && !!lgId;
  return {
    ...rest,
    thumbnailVersion: hasPreview ? thumbnailAt.toISOString() : null,
    thumbnailHash: hasPreview ? thumbnailHash : null,
  };
}
