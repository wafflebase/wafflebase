import { BadRequestException } from '@nestjs/common';
import type { Document } from '@prisma/client';
import type { FileService } from '../file/file.service';
import type { DocumentService } from './document.service';
import {
  assertFileIdAllowed,
  blobDocumentTypeFor,
} from './document-file-id.util';

/** `CreateDocumentDto`'s limits, enforced by hand on the multipart paths. */
const MAX_TITLE_LENGTH = 200;
const MAX_MIME_TYPE_LENGTH = 255;

/**
 * Stores one uploaded file and the pdf/image/file document that holds it, in
 * one step: the server-side twin of the browser's `POST /files` + document
 * create, for callers with no resumable queue (`/api/v1` uploads, the iOS
 * share extension). Nothing is converted; the type comes from the stored id.
 *
 * Cleans up the blob if the document row fails — a blob is only reachable
 * through its document, so without one it is garbage nothing would collect.
 * The caller resolves `title` and checks `folderId` before calling, so a
 * rejected request costs no upload.
 */
export async function createBlobDocument(
  fileService: FileService,
  documentService: DocumentService,
  input: {
    file: Express.Multer.File;
    title: string;
    workspaceId: string;
    userId: number;
    folderId?: string;
  },
): Promise<Document> {
  const { file, title, workspaceId, userId, folderId } = input;
  // Client-supplied and advisory only, but it is persisted, so hold it to
  // the same length the DTO path enforces.
  const mimeType = (file.mimetype ?? '').slice(0, MAX_MIME_TYPE_LENGTH);

  const uploaded = await fileService.upload(
    file.buffer,
    mimeType,
    file.originalname,
  );
  // Derive the type from the *stored* id, whose extension has already been
  // sanitized — so the pairing can never fail the guard below.
  const type = blobDocumentTypeFor(uploaded.id);

  try {
    assertFileIdAllowed(type, uploaded.id);
    return await documentService.createDocument(
      {
        title,
        type,
        fileId: uploaded.id,
        fileSize: uploaded.size,
        mimeType: uploaded.mimeType,
        workspace: { connect: { id: workspaceId } },
        author: { connect: { id: userId } },
        ...(folderId ? { folder: { connect: { id: folderId } } } : {}),
      },
      { actorId: userId, source: { kind: 'upload' } },
    );
  } catch (err) {
    // Best-effort delete — the original failure is what the caller needs.
    await fileService.delete(uploaded.id).catch(() => undefined);
    throw err;
  }
}

/**
 * Document title for an uploaded blob: the caller's `title` field, else the
 * filename.
 *
 * A multipart body carries no DTO validation, so `CreateDocumentDto`'s
 * `@Length(1, 200)` is applied by hand. The two sources are treated
 * differently on purpose: an over-long explicit title is a mistake worth
 * reporting, while an over-long *filename* should still upload — the title is
 * a display label, and truncating it loses nothing the bytes depend on.
 */
export function blobDocumentTitle(
  title: string | undefined,
  fileName: string,
): string {
  const explicit = title?.trim();
  if (explicit) {
    if (explicit.length > MAX_TITLE_LENGTH) {
      throw new BadRequestException(
        `title must be at most ${MAX_TITLE_LENGTH} characters`,
      );
    }
    return explicit;
  }
  // The whole basename, extension included: a blob document *is* the file, so
  // its title is the filename. Dropping the extension made four uploads of
  // `report.{zip,pdf,png,c++}` indistinguishable in the list, and it was also
  // the only surviving copy of an extension that `safeExtension` rejects — a
  // `.c++` blob is stored under a bare uuid, so `attachmentFilename` has
  // nothing to re-append and the download loses it for good.
  const base = (fileName.split(/[\\/]/).pop() ?? fileName).trim();
  if (base.length <= MAX_TITLE_LENGTH) return base || 'Untitled File';

  // Truncating has to keep the extension, or the cap reintroduces exactly the
  // loss this function was changed to prevent: for an extension the key
  // sanitizer rejects, the title is the only copy, so a 300-character `.c++`
  // name would come back extension-less. `dot > 0` leaves dotfiles alone.
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot) : '';
  if (ext && ext.length < MAX_TITLE_LENGTH) {
    return `${base.slice(0, MAX_TITLE_LENGTH - ext.length)}${ext}`;
  }
  return base.slice(0, MAX_TITLE_LENGTH) || 'Untitled File';
}
