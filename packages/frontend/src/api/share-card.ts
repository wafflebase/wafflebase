import { fetchWithAuth } from "./auth";
import { assertOk } from "./http-error";
import { seg } from "./url";

const BACKEND_BASE = import.meta.env.VITE_BACKEND_API_URL ?? "";

/**
 * Store `card` as the document's share card (docs/design/share-link-previews.md
 * § Share cards), replacing any previous one. `key` is the `shareCardKey()` it
 * was drawn from; the document payload echoes it back so the client redraws
 * only when what the card shows has changed.
 */
export async function putShareCard(
  documentId: string,
  card: Blob,
  key: string,
): Promise<void> {
  const form = new FormData();
  form.append("card", card, "share-card.jpg");
  form.append("key", key);
  const res = await fetchWithAuth(
    `${BACKEND_BASE}/documents/${seg(documentId)}/share-card`,
    { method: "PUT", body: form },
  );
  await assertOk(res, "Share card upload failed");
}
