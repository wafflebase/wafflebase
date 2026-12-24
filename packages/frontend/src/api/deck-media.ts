import { MEDIA_TYPES, mediaFileId } from "@wafflebase/slides";
import { documentsApiMessages } from "./documents.messages";
import { fetchWithAuth } from "./auth";
import { uploadFile } from "./files";
import { assertOk } from "./http-error";
import { seg } from "./url";

const BACKEND_BASE = import.meta.env.VITE_BACKEND_API_URL ?? "";

/** Upload a deck's video or sound; returns the `src` the deck stores. */
export async function uploadMedia(bytes: Uint8Array, mime: string): Promise<string> {
  const ext = [...MEDIA_TYPES].find(([, type]) => type === mime)?.[0] ?? "bin";
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const { id } = await uploadFile(new File([blob], `media.${ext}`, { type: mime }));
  return `/media/${id}`;
}

/**
 * Where a deck's stored medium is read from: only through its document, so
 * that whoever may open the deck may play it. A stored `src` that is no file
 * of ours is refused.
 */
export function mediaUrl(documentId: string, src: string): string {
  const id = mediaFileId(src);
  if (!id) throw new Error("Not a stored medium");
  return `${BACKEND_BASE}/documents/${seg(documentId)}/media/${seg(id)}`;
}

/** The bytes of a deck's stored medium. */
export async function fetchMedia(documentId: string, src: string): Promise<Uint8Array> {
  const res = await fetchWithAuth(mediaUrl(documentId, src));
  await assertOk(res, documentsApiMessages().fileUploadFailed);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * The same address once the session is good for it: a `<video>` sends the
 * session cookie but cannot renew it, and a talk may outlast one.
 */
export async function playableMediaUrl(documentId: string, src: string): Promise<string> {
  const url = mediaUrl(documentId, src);
  const res = await fetchWithAuth(url, { headers: { Range: "bytes=0-0" } });
  await res.body?.cancel();
  await assertOk(res, documentsApiMessages().fileUploadFailed);
  return url;
}
