import { NotFoundException } from '@nestjs/common';
import { MEDIA_TYPES, mediaFileId } from '@wafflebase/slides';
import type { Response } from 'express';
import { pipeline } from 'stream/promises';
import type { FileService } from '../file/file.service';
import type { DocumentService } from './document.service';

/** The extension of a stored video or sound, or null for any other blob id. */
export function mediaContentType(fileId: string): string | null {
  const id = mediaFileId(`/media/${fileId}`);
  return (
    (id && MEDIA_TYPES.get(id.slice(id.lastIndexOf('.') + 1).toLowerCase())) ||
    null
  );
}

/**
 * Stream a video or sound that a deck plays, to a caller who may read the deck.
 *
 * As with images there is no DB link from the blob to the deck that shows it
 * (the reference lives in the CRDT), and the id is an unguessable UUID. So that
 * this is not a way around a document's own access rule, a blob that *is* a
 * document (an uploaded .mp4) is refused, and so is every type that is not
 * audio or video. The type is pinned by the id, never echoed from storage.
 */
export async function sendDocumentMedia(
  documents: Pick<DocumentService, 'ownsFile'>,
  files: Pick<FileService, 'openObject'>,
  fileId: string,
  range: string | undefined,
  res: Response,
): Promise<void> {
  const contentType = mediaContentType(fileId);
  if (!contentType || (await documents.ownsFile(fileId))) {
    throw new NotFoundException('Media not found');
  }
  const object = await files.openObject(fileId, range);
  res.status(object.contentRange ? 206 : 200);
  res.setHeader('Content-Type', contentType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (object.contentLength !== undefined) {
    res.setHeader('Content-Length', String(object.contentLength));
  }
  if (object.contentRange) res.setHeader('Content-Range', object.contentRange);
  // A viewer who seeks or leaves drops the connection: an ordinary outcome.
  await pipeline(object.body, res).catch(() => undefined);
}
