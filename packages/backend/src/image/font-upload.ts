import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { inspectSfnt, isEmbeddableFsType } from '@wafflebase/slides';
import { MAX_FONT_UPLOAD_BYTES } from './image.constants';
import type { ImageService } from './image.service';

/**
 * Multer options of both font upload routes. Bounds the buffer; `storeFont`
 * decides the exact cap, as for images (`IMAGE_UPLOAD_MULTER_LIMIT_BYTES`).
 */
export const FONT_UPLOAD_OPTIONS = {
  limits: { fileSize: MAX_FONT_UPLOAD_BYTES + 1 },
};

/**
 * Validate and store an uploaded font. Shared by `POST /fonts` (session) and
 * `POST /api/v1/workspaces/:workspaceId/fonts` (API key), so neither accepts
 * a file the other refuses. The bytes decide everything; the client's
 * filename and MIME type are ignored.
 */
export async function storeFont(
  images: ImageService,
  file: Express.Multer.File | undefined,
): Promise<{ id: string; url: string }> {
  if (!file) throw new BadRequestException('No file uploaded');
  if (file.buffer.length > MAX_FONT_UPLOAD_BYTES) {
    throw new PayloadTooLargeException('File too large');
  }
  const font = inspectSfnt(file.buffer);
  if (!font) {
    throw new BadRequestException('Not a TrueType or OpenType font');
  }
  if (!isEmbeddableFsType(font.fsType)) {
    throw new BadRequestException('The font does not permit embedding');
  }
  return images.putFont(file.buffer, font.mime);
}
