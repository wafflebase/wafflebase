import { open } from 'fs/promises';
import { type EmojiMimeType, sniffEmojiType } from '../chat/chat-emoji';
import { safeExtension } from '../file/file-extension.util';

/** The extensions an `image` document accepts (`FILE_ID_EXT.image`). */
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);
const EXTENSION_FOR: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
};
/** Enough for every signature below (WebP's is the longest, 12 bytes). */
const HEADER_BYTES = 12;

/** The image type `bytes` holds by magic number, JPEG included. */
export function sniffImageType(
  bytes: Buffer,
): 'image/jpeg' | EmojiMimeType | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  return sniffEmojiType(bytes);
}

/**
 * `file` named and typed by its bytes when its name carries no image
 * extension but its content is a PNG, JPEG, GIF or WebP. Some apps hand the
 * share sheet a bare `public.image`, which reaches us as `image` with
 * `application/octet-stream`; the type of a blob document comes from the
 * stored name's extension, so without this it lands as a generic file.
 * Anything else is returned unchanged.
 */
export async function withSniffedImageType(
  file: Express.Multer.File,
): Promise<Express.Multer.File> {
  const ext = safeExtension(file.originalname);
  if (ext !== null && IMAGE_EXTENSIONS.has(ext)) return file;
  const mimeType = sniffImageType(await header(file));
  if (!mimeType) return file;
  const base = file.originalname.trim() || 'image';
  return {
    ...file,
    originalname: `${base}.${EXTENSION_FOR[mimeType]}`,
    mimetype: mimeType,
  };
}

/** The first bytes of an upload, from disk when it was spooled there. */
async function header(file: Express.Multer.File): Promise<Buffer> {
  if (!file.path)
    return (file.buffer ?? Buffer.alloc(0)).subarray(0, HEADER_BYTES);
  const handle = await open(file.path, 'r');
  try {
    const buffer = Buffer.alloc(HEADER_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEADER_BYTES, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
