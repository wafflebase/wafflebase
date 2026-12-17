/**
 * Keeps a shared document's stored share card in step with what it would
 * show (docs/design/share-link-previews.md § Share cards). Called by the
 * Share dialog once the document has a live link; loaded on demand, so the
 * drawing code stays out of the editor chunks.
 */
import { fetchWithAuth } from "@/api/auth";
import { fetchDocument } from "@/api/documents";
import { putShareCard } from "@/api/share-card";
import { thumbnailUrl } from "@/api/thumbnails";
import {
  canRenderShareCard,
  renderShareCard,
  shareCardKey,
} from "@/lib/share-card";

/**
 * Redraw and upload the document's share card when its key (title, type,
 * thumbnail version) differs from the stored one. Resolves to whether a card
 * was uploaded. May reject; the caller ignores failures, since the card is
 * an enhancement and the preview falls back to the generic image.
 *
 * The document is read fresh rather than from the editor's query cache: the
 * stored key changes underneath the cache with every upload, and a stale one
 * would redraw the card on every dialog open.
 */
export async function syncShareCard(documentId: string): Promise<boolean> {
  if (!canRenderShareCard()) return false;
  const doc = await fetchDocument(documentId);
  // A backend that predates share cards does not send the field and has no
  // route to store one.
  if (doc.shareCardKey === undefined) return false;
  const key = shareCardKey(doc.title, doc.type, doc.thumbnailVersion);
  if (doc.shareCardKey === key) return false;

  let thumbnail: ImageBitmap | null = null;
  if (doc.thumbnailVersion) {
    thumbnail = await loadThumbnail(documentId, doc.thumbnailVersion);
    // Not drawn as layout D: the key names the thumbnail, so that card would
    // stick until the next thumbnail. The next dialog open retries instead.
    if (!thumbnail) return false;
  }
  try {
    const card = await renderShareCard({
      title: doc.title,
      type: doc.type,
      thumbnail: thumbnail ?? undefined,
    });
    await putShareCard(documentId, card, key);
    return true;
  } finally {
    thumbnail?.close();
  }
}

/**
 * The document's `lg` thumbnail, decoded; `null` when it cannot be fetched
 * or decoded. Fetched through `fetchWithAuth` into a blob, so the
 * cross-origin image cannot taint the canvas.
 */
async function loadThumbnail(
  documentId: string,
  version: string,
): Promise<ImageBitmap | null> {
  try {
    const res = await fetchWithAuth(thumbnailUrl(documentId, "lg", version));
    if (!res.ok) return null;
    return await createImageBitmap(await res.blob());
  } catch {
    return null;
  }
}
