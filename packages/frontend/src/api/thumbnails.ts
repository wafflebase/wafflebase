import { documentsApiMessages } from "./documents.messages";
import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";
import { seg } from "./url";

const BACKEND_BASE = import.meta.env.VITE_BACKEND_API_URL ?? "";

/**
 * Two stored renditions per document (docs/design/document-thumbnails.md):
 * `sm` (≤160px longest edge) for list rows, `lg` (≤800px) for grid cards and
 * quick look. Both keep the source aspect ratio.
 */
export type ThumbnailSize = "sm" | "lg";

export type ThumbnailState = {
  thumbnailVersion: string;
  thumbnailHash: string;
};

/**
 * Stable, immutably cached URL of a document's thumbnail. `version` is the
 * document's `thumbnailVersion`: a new write changes the URL instead of
 * invalidating a cache, so list polls never reload an unchanged image. Pass a
 * share `token` when the viewer is anonymous.
 */
export function thumbnailUrl(
  documentId: string,
  size: ThumbnailSize,
  version: string,
  token?: string,
): string {
  const params = new URLSearchParams({ size, v: version });
  if (token) params.set("token", token);
  return `${BACKEND_BASE}/documents/${seg(documentId)}/thumbnail?${params}`;
}

/** Upload name for a rendition; the server keys the stored type off the
 *  part's content type (checked against its bytes), not this name. */
function renditionName(size: ThumbnailSize, blob: Blob): string {
  const ext =
    blob.type === "image/png" ? "png" : blob.type === "image/jpeg" ? "jpg" : "webp";
  return `${size}.${ext}`;
}

/** Store both renditions plus the ThumbHash, replacing any previous ones. */
export async function uploadThumbnail(
  documentId: string,
  renditions: { sm: Blob; lg: Blob; hash: string },
): Promise<ThumbnailState> {
  const form = new FormData();
  form.append("sm", renditions.sm, renditionName("sm", renditions.sm));
  form.append("lg", renditions.lg, renditionName("lg", renditions.lg));
  form.append("hash", renditions.hash);
  const res = await fetchWithAuth(
    `${BACKEND_BASE}/documents/${seg(documentId)}/thumbnail`,
    { method: "PUT", body: form },
  );
  await assertOk(res, documentsApiMessages().thumbnailUploadFailed);
  return (await res.json()) as ThumbnailState;
}
