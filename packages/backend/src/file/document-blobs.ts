import { Prisma } from '@prisma/client';
import type { Document } from '@prisma/client';
import { VALID_FILE_ID_PATTERN } from './file.constants';

/**
 * The blobs a document row owns in file storage — its file (pdf/image/file
 * documents), its two preview renditions (docs/design/document-thumbnails.md)
 * and its share card (docs/design/share-link-previews.md).
 * Here rather than in `src/document` so every layer that deletes documents
 * (the document routes, workspace deletion, account deletion) can share it.
 */
type BlobColumns = Partial<
  Pick<Document, 'fileId' | 'thumbnailSmId' | 'thumbnailLgId' | 'shareCardId'>
>;

/** Every blob `doc` owns, filtered to well-formed blob ids. */
export function documentBlobIds(doc: BlobColumns): string[] {
  return [
    doc.fileId,
    doc.thumbnailSmId,
    doc.thumbnailLgId,
    doc.shareCardId,
  ].filter((id): id is string => !!id && VALID_FILE_ID_PATTERN.test(id));
}

/**
 * The blobs owned by every document (live or trashed) in `workspaceIds`,
 * read with the rows locked — for a transaction about to delete those
 * workspaces, whose cascade removes the rows but not the blobs. The caller
 * deletes the blobs once it has committed.
 *
 * The lock is what makes the list exact. `PUT /documents/:id/thumbnail`
 * swaps a row's rendition ids under the same row lock
 * (`DocumentService.setThumbnail`), as does `PUT .../share-card`
 * (`DocumentService.setShareCard`): one already in progress is waited for
 * and its new ids read here, and one arriving later waits for this
 * transaction, finds the row gone and discards what it stored. A plain read
 * would miss the first and leak its renditions.
 */
export async function lockWorkspaceBlobIds(
  tx: Prisma.TransactionClient,
  workspaceIds: string[],
): Promise<string[]> {
  if (workspaceIds.length === 0) return [];
  const rows = await tx.$queryRaw<Required<BlobColumns>[]>`
    SELECT "fileId", "thumbnailSmId", "thumbnailLgId", "shareCardId"
    FROM "Document"
    WHERE "workspaceId" IN (${Prisma.join(workspaceIds)})
    FOR UPDATE`;
  return rows.flatMap(documentBlobIds);
}
