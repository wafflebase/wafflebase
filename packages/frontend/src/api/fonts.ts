import { isStoredFontSrc } from "@wafflebase/slides";
import { fetchWithAuth } from "@/api/auth";

const backendBase = () => (import.meta.env.VITE_BACKEND_API_URL ?? "").replace(/\/$/, "");

/**
 * Store a font embedded in an imported deck. Returns the relative
 * `/fonts/<id>` path that `meta.fonts` keeps; {@link fontUrl} resolves it.
 */
export async function postFont(bytes: Uint8Array, mime: string): Promise<string> {
  const form = new FormData();
  form.append(
    "file",
    new Blob([bytes as BlobPart], { type: mime }),
    mime === "font/otf" ? "font.otf" : "font.ttf",
  );
  const res = await fetchWithAuth(`${backendBase()}/fonts`, { method: "POST", body: form });
  if (!res.ok) throw new Error(`Font upload failed: ${res.status} ${res.statusText}`);
  return ((await res.json()) as { url: string }).url;
}

/**
 * The URL to fetch a stored font from, or `null` for anything but our own
 * font route. SECURITY: `src` comes from the CRDT, so a collaborator could
 * otherwise make every viewer request a URL of their choice.
 */
export function fontUrl(src: string): string | null {
  return isStoredFontSrc(src) ? `${backendBase()}${src}` : null;
}
