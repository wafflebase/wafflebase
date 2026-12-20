import { imageNaturalSize } from '@wafflebase/core/image-size';
import { sniffImageType } from '../../share/shared-image-type';

/**
 * Image type and size from the bytes themselves (docs/design/chat-link-
 * previews.md § Fetch): a Content-Type header is never trusted, so a page
 * cannot get HTML or SVG stored as an "image". The type comes from the
 * shared magic-number sniff, the size from `@wafflebase/core/image-size`
 * (EXIF-oriented, as the browser reports it).
 */

export interface SniffedImage {
  mime: NonNullable<ReturnType<typeof sniffImageType>>;
  /** Null when the header could not be read cheaply. */
  width: number | null;
  height: number | null;
}

/**
 * The image's type by magic bytes, with its size when the header gives it.
 * Null for anything that is not png/jpeg/gif/webp.
 */
export function sniffImage(bytes: Buffer): SniffedImage | null {
  const mime = sniffImageType(bytes);
  if (!mime) return null;
  const size = imageNaturalSize(bytes);
  return { mime, width: size?.w ?? null, height: size?.h ?? null };
}
