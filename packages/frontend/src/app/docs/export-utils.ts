import type { ImageFetcher, ImageUploader } from "@wafflebase/docs";
import { fetchWithAuth } from "@/api/auth";
import { toast } from "sonner";
import { docsMessages } from "./messages";

const BACKEND_BASE = import.meta.env.VITE_BACKEND_API_URL ?? "";

/**
 * Resolve a possibly-relative image URL (e.g. "/images/<id>") against the
 * backend base URL so the browser can fetch it from a different origin /
 * port than the frontend.
 */
export function resolveImageUrl(url: string): string {
  // Preserve any absolute URL — http(s):, data:, blob:, file:, etc.
  // Only relative paths get prefixed with the backend base.
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
  // Board stickers are served by the frontend, not the backend.
  if (url.startsWith("/stickers/")) return url;
  if (!BACKEND_BASE) return url;
  return `${BACKEND_BASE.replace(/\/$/, "")}${url.startsWith("/") ? url : `/${url}`}`;
}

/**
 * Uploads an image blob to the backend ImageModule and returns
 * the absolute URL the docs canvas can render. Used by both DOCX
 * import and any future direct image-insertion path.
 */
export const docsImageUploader: ImageUploader = async (
  blob: Blob,
  filename: string,
): Promise<string> => {
  const formData = new FormData();
  formData.append("file", blob, filename);
  const res = await fetchWithAuth(`${BACKEND_BASE}/images`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    throw new Error(`Image upload failed: ${res.status} ${res.statusText}`);
  }
  const { url } = (await res.json()) as { id: string; url: string };
  return resolveImageUrl(url);
};

const IMAGE_TIMEOUT_MS = 30_000;

/**
 * Whether cookies go with a request. Another host has no use for them, and a
 * public image (`Access-Control-Allow-Origin: *`) cannot be read with them.
 */
function isOwnOrigin(url: string): boolean {
  // Not `window`: some callers are tested without a DOM.
  const page = globalThis.location?.href;
  try {
    const { origin } = new URL(url, page);
    return [page, BACKEND_BASE].some(
      (own) => own && origin === new URL(own, page).origin,
    );
  } catch {
    return false;
  }
}

/**
 * Downloads an image blob referenced by a docs image inline. Sends
 * cookies so backend-hosted (per-workspace) images are reachable.
 */
export const docsImageFetcher: ImageFetcher = async (
  url: string,
): Promise<Blob> => {
  const resolved = resolveImageUrl(url);
  const res = await fetch(resolved, {
    credentials: isOwnOrigin(resolved) ? "include" : "omit",
    // Also ends the read of a body that never does, and with it the export.
    signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Image fetch failed: ${res.status} ${res.statusText}`);
  }
  return res.blob();
};

/**
 * Trigger a browser download for the given blob with the given filename.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Defer revocation so Safari has a chance to start the download.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Lazily create (first tick) or update the export progress toast, mirroring
 * the import toast. `unit` is the exporter's phase string ("slides" | "pages"
 * | "images"). Returns the toast id so the caller can thread it to
 * success/error. Returns `undefined` when there is nothing to show yet (a
 * zero-unit export, e.g. an image-less DOCX) so the caller falls back to a
 * fresh success/error toast instead of flashing a descriptionless spinner.
 */
export function updateExportToast(
  toastId: string | number | undefined,
  title: string,
  done: number,
  total: number,
  unit: string,
): string | number | undefined {
  const t = docsMessages().export;
  const description =
    total > 0
      ? t.progress(Math.min(done, total), total, t.units[unit] ?? unit)
      : undefined;
  if (toastId === undefined) {
    // Nothing to report yet (total 0) — don't create a loading toast that
    // would immediately be replaced by success, producing a visible flash.
    if (total === 0) return undefined;
    return toast.loading(t.exporting(title), { description });
  }
  toast.loading(t.exporting(title), { id: toastId, description });
  return toastId;
}

/**
 * Build a filesystem-safe filename for export downloads.
 * Adds the extension if not already present.
 */
export function safeFilename(
  title: string,
  ext:
    | "docx"
    | "hwpx"
    | "pdf"
    | "pptx"
    | "xlsx"
    | "csv"
    | "md"
    | "txt"
    | "png",
): string {
  // Strip filesystem-unsafe characters; if nothing usable is left,
  // fall back to "document" so we don't return a hidden file like ".pdf".
  const sanitized = (title || "").replace(/[\\/:*?"<>|]+/g, "_").trim();
  const safe = sanitized || "document";
  return safe.toLowerCase().endsWith(`.${ext}`) ? safe : `${safe}.${ext}`;
}
