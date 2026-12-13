/**
 * Document-list previews (docs/design/document-thumbnails.md).
 *
 * Every document carries two stored renditions — `sm` for list rows, `lg`
 * for grid cards and quick look — plus a ThumbHash painted while they load.
 * The backend has no renderer, so this module makes them in the browser from
 * whatever picture the caller has: a just-uploaded `File`, an editor capture
 * (`thumbnail-capture.ts`), or a blob document's original fetched on demand.
 *
 * Like `thumbnail-capture.ts`, everything here degrades to `null` rather than
 * throwing: a preview is decoration, and failing to make one must never fail
 * the upload, the edit or the list it rides along with.
 */
import { rgbaToThumbHash } from "thumbhash";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { PDFDocumentProxy } from "pdfjs-dist";
// The same legacy build and worker the PDF viewer uses (see the note there:
// the modern build throws on browsers without `Uint8Array.prototype.toHex`).
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { fetchWithAuth } from "@/api/auth";
import { fileUrl } from "@/api/files";
import { HttpError } from "@/api/http-error";
import { uploadThumbnail, type ThumbnailState } from "@/api/thumbnails";
import type { Document } from "@/types/documents";

export type { ThumbnailState };

/** Longest edge of the list-row rendition, in pixels. */
export const SM_EDGE = 160;
/** Longest edge of the grid-card / quick-look rendition, in pixels. */
export const LG_EDGE = 800;
/** Longest edge of the image a ThumbHash is computed from (its own limit). */
export const HASH_EDGE = 100;

/** The backend's per-rendition upload limits. */
export const SM_MAX_BYTES = 64 * 1024;
export const LG_MAX_BYTES = 512 * 1024;

/** Originals past this are not downloaded just to make a preview. */
export const BACKFILL_MAX_BYTES = 25 * 1024 * 1024;
/**
 * Backfills downloading and rendering at once, across the whole app. The
 * queue behind them needs no cap of its own: a request waits only while its
 * tile is on screen (leaving aborts it), so it is bounded by the viewport —
 * and a cap would leave the visible tiles it turned away as icons until they
 * were scrolled off and back.
 */
export const BACKFILL_CONCURRENCY = 2;

/** WebP qualities tried in turn until a rendition fits its byte limit. */
const WEBP_QUALITIES = [0.82, 0.65, 0.45];
const JPEG_QUALITIES = [0.85, 0.7, 0.5];

export type ThumbnailInput = Blob | HTMLCanvasElement | ImageBitmap;

export type Renditions = { sm: Blob; lg: Blob; hash: string };

/**
 * The size `width × height` takes to fit a `maxEdge` square, keeping its
 * aspect ratio. Never enlarges, and never rounds a side down to zero. Pure.
 */
export function fitWithin(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Both renditions and the ThumbHash of `source`, or `null` when it cannot be
 * decoded, read back (a tainted canvas) or encoded within the byte limits.
 */
export async function makeRenditions(
  source: ThumbnailInput,
): Promise<Renditions | null> {
  let bitmap: ImageBitmap | null = null;
  try {
    let image: HTMLCanvasElement | ImageBitmap;
    if (source instanceof Blob) {
      bitmap = await decodeBounded(source);
      image = bitmap;
    } else {
      image = source;
    }
    const { width, height } = image;
    if (!(width > 0) || !(height > 0)) return null;

    // Each smaller picture is drawn from the one above it: cheaper than
    // three passes over a 4000px photo, and the halving chain in `downscale`
    // keeps the quality.
    const lg = downscale(image, width, height, LG_EDGE);
    const sm = downscale(lg, lg.width, lg.height, SM_EDGE);
    const tiny = downscale(sm, sm.width, sm.height, HASH_EDGE);
    const hash = thumbHashOf(tiny);
    const [lgBlob, smBlob] = await Promise.all([
      encodeWithin(lg, LG_MAX_BYTES),
      encodeWithin(sm, SM_MAX_BYTES),
    ]);
    if (!lgBlob || !smBlob) return null;
    return { sm: smBlob, lg: lgBlob, hash };
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

/**
 * `blob` decoded straight to {@link LG_EDGE} when the browser can, so a
 * 50-megapixel photo never becomes a 200MB bitmap on the main thread just to
 * be shrunk. Falls back to a full decode where the size cannot be read first
 * or `createImageBitmap` ignores resize options.
 */
async function decodeBounded(blob: Blob): Promise<ImageBitmap> {
  const natural = await deps.probe(blob);
  if (natural) {
    const target = fitWithin(natural.width, natural.height, LG_EDGE);
    if (target.width < natural.width) {
      try {
        return await createImageBitmap(blob, {
          resizeWidth: target.width,
          resizeHeight: target.height,
          resizeQuality: "high",
        });
      } catch {
        // Resize options unsupported: decode at full size below.
      }
    }
  }
  return createImageBitmap(blob);
}

/** How long {@link probeImageSize} waits for the header before giving up. */
const PROBE_TIMEOUT_MS = 3000;

/**
 * An image's intrinsic size, read by an off-DOM `<img>`: browsers report
 * `naturalWidth` once the header is parsed and decode pixels only when the
 * image is painted, which this one never is. `null` when it cannot be read.
 */
function probeImageSize(
  blob: Blob,
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    let url: string;
    try {
      url = URL.createObjectURL(blob);
    } catch {
      resolve(null);
      return;
    }
    const img = new Image();
    const done = (size: { width: number; height: number } | null) => {
      clearTimeout(timer);
      img.onload = img.onerror = null;
      URL.revokeObjectURL(url);
      resolve(size);
    };
    const timer = setTimeout(() => done(null), PROBE_TIMEOUT_MS);
    img.onload = () =>
      done(
        img.naturalWidth > 0 && img.naturalHeight > 0
          ? { width: img.naturalWidth, height: img.naturalHeight }
          : null,
      );
    img.onerror = () => done(null);
    img.src = url;
  });
}

function newCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
}

/**
 * `image` fit within `maxEdge`. A single bilinear draw from far above the
 * target size skips most source pixels and shimmers (text in a page capture,
 * fine detail in a photo), so large reductions halve step by step first.
 */
function downscale(
  image: CanvasImageSource,
  width: number,
  height: number,
  maxEdge: number,
): HTMLCanvasElement {
  const target = fitWithin(width, height, maxEdge);
  let current = image;
  let w = width;
  let h = height;
  while (w / 2 >= target.width * 1.5 && h / 2 >= target.height * 1.5) {
    w = Math.round(w / 2);
    h = Math.round(h / 2);
    const step = newCanvas(w, h);
    step.ctx.drawImage(current, 0, 0, w, h);
    current = step.canvas;
  }
  const out = newCanvas(target.width, target.height);
  out.ctx.drawImage(current, 0, 0, target.width, target.height);
  return out.canvas;
}

/** Base64 ThumbHash of a canvas already within {@link HASH_EDGE}. */
function thumbHashOf(canvas: HTMLCanvasElement): string {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  // Throws on a tainted canvas, which is the right answer: no preview.
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const bytes = rgbaToThumbHash(canvas.width, canvas.height, data);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Encode `canvas` within `limit` bytes. WebP first, at falling quality; a
 * browser that cannot encode WebP answers `null` or — Safari — quietly hands
 * back a PNG, so the type is checked, not trusted. Then PNG (keeps alpha),
 * then JPEG over white for a photo too busy for PNG.
 */
async function encodeWithin(
  canvas: HTMLCanvasElement,
  limit: number,
): Promise<Blob | null> {
  for (const quality of WEBP_QUALITIES) {
    const blob = await toBlob(canvas, "image/webp", quality);
    if (!blob || blob.type !== "image/webp") break;
    if (blob.size <= limit) return blob;
  }
  const png = await toBlob(canvas, "image/png");
  if (png && png.size <= limit) return png;
  const opaque = newCanvas(canvas.width, canvas.height);
  opaque.ctx.fillStyle = "#ffffff";
  opaque.ctx.fillRect(0, 0, canvas.width, canvas.height);
  opaque.ctx.drawImage(canvas, 0, 0);
  for (const quality of JPEG_QUALITIES) {
    const blob = await toBlob(opaque.canvas, "image/jpeg", quality);
    if (blob && blob.size <= limit) return blob;
  }
  return null;
}

function toBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), type, quality);
    } catch {
      resolve(null);
    }
  });
}

// ---------------------------------------------------------------------------
// Publishing
// ---------------------------------------------------------------------------

/**
 * Documents this session was refused for (403: not an editor; 404: gone).
 * Asking again would be refused again, so it is not asked — an idle editor
 * open for an hour would otherwise PUT every thirty seconds.
 */
const refused = new Set<string>();

let boundClient: QueryClient | null = null;

/**
 * Let published thumbnails reach the documents lists already in the react-query
 * cache, so a card changes as soon as its thumbnail lands instead of on the
 * next poll. Called by the editors' auto-capture hook and the file viewers.
 */
export function bindThumbnailQueryClient(client: QueryClient | null): void {
  boundClient = client;
}

/**
 * Make and store `source`'s renditions as `documentId`'s thumbnail. Resolves
 * to the new version and hash, or `null` on any failure. Never throws.
 *
 * Uses the signed-in session: callers must not call it for an anonymous
 * share-link viewer, whom `fetchWithAuth` would send to the login page.
 */
export async function publishThumbnail(
  documentId: string,
  source: ThumbnailInput,
): Promise<ThumbnailState | null> {
  if (refused.has(documentId)) return null;
  const renditions = await makeRenditions(source);
  return renditions ? publishRenditions(documentId, renditions) : null;
}

/**
 * {@link publishThumbnail} for renditions already made — the editors' auto
 * capture makes them first so it can skip an unchanged picture by its `sm`
 * bytes. Same contract: the new state or `null`, never throws.
 */
export async function publishRenditions(
  documentId: string,
  renditions: Renditions,
): Promise<ThumbnailState | null> {
  if (refused.has(documentId)) return null;
  try {
    const state = await deps.upload(documentId, renditions);
    if (boundClient) applyToCache(boundClient, documentId, state);
    return state;
  } catch (err) {
    if (err instanceof HttpError && (err.status === 403 || err.status === 404)) {
      refused.add(documentId);
    }
    return null;
  }
}

/** Whether `key` names a cached query holding documents (lists, search, one). */
function holdsDocuments(key: QueryKey, documentId: string): boolean {
  if (key[0] === "documents") return true;
  if (key[0] === "workspaces") return key[2] === "documents";
  return key[0] === "document" && key[1] === documentId;
}

/** Write `state` into every cached copy of `documentId`. */
export function applyToCache(
  client: QueryClient,
  documentId: string,
  state: ThumbnailState,
): void {
  client.setQueriesData(
    { predicate: (query) => holdsDocuments(query.queryKey, documentId) },
    (data: unknown) => patchDocuments(data, documentId, state),
  );
}

function isDocument(value: unknown, documentId: string): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    "type" in value &&
    String((value as { id?: unknown }).id) === documentId
  );
}

/**
 * `data` with `documentId`'s entry carrying `state`, or `data` itself when it
 * holds no such entry (so untouched queries keep their identity). Handles a
 * plain list, a single document and a wrapper whose fields are lists (search).
 */
function patchDocuments(
  data: unknown,
  documentId: string,
  state: ThumbnailState,
): unknown {
  if (Array.isArray(data)) {
    let changed = false;
    const next = data.map((item: unknown) => {
      if (!isDocument(item, documentId)) return item;
      changed = true;
      return { ...(item as object), ...state };
    });
    return changed ? next : data;
  }
  if (!data || typeof data !== "object") return data;
  if (isDocument(data, documentId)) return { ...data, ...state };
  let changed = false;
  const next: Record<string, unknown> = { ...data };
  for (const [key, value] of Object.entries(data)) {
    if (!Array.isArray(value)) continue;
    const patched = patchDocuments(value, documentId, state);
    if (patched !== value) {
      next[key] = patched;
      changed = true;
    }
  }
  return changed ? next : data;
}

// ---------------------------------------------------------------------------
// Backfill for blob documents uploaded before thumbnails existed
// ---------------------------------------------------------------------------

/** What each document's backfill came to this session, success or not. */
const settled = new Map<string, ThumbnailState | null>();

/**
 * An attempt in progress, shared by every caller asking about its document.
 * It owns its cancellation: `interest` counts the callers whose signal has
 * not aborted, and only when the last of them goes is it cancelled — one
 * tile scrolling away must not cancel the download another tile, still on
 * screen, joined. A caller with no signal (an upload, a viewer) never loses
 * interest, so nothing cancels an attempt it is part of.
 */
type Attempt = {
  promise: Promise<ThumbnailState | null>;
  controller: AbortController;
  interest: number;
};
const inflight = new Map<string, Attempt>();
let running = 0;
const waiting: Array<() => void> = [];

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError";
}

function abortError(): DOMException {
  return new DOMException("Thumbnail backfill aborted", "AbortError");
}

/**
 * Run `task` for `documentId` at most once per session: concurrent callers
 * share the attempt, later ones get its outcome. Remembering failures is the
 * point — a list re-rendering every poll must not retry a broken file forever.
 * An aborted attempt (every interested row left the screen) is the
 * exception: it is not an outcome, so it is forgotten and the next caller
 * starts afresh.
 */
function once(
  documentId: string,
  task: (signal: AbortSignal) => Promise<ThumbnailState | null>,
  signal?: AbortSignal,
): Promise<ThumbnailState | null> {
  if (settled.has(documentId)) {
    return Promise.resolve(settled.get(documentId) ?? null);
  }
  let attempt = inflight.get(documentId);
  if (!attempt) {
    const controller = new AbortController();
    const forget = () => {
      if (inflight.get(documentId) === current) inflight.delete(documentId);
    };
    const current: Attempt = {
      controller,
      interest: 0,
      promise: task(controller.signal).then(
        (result) => {
          settled.set(documentId, result);
          forget();
          return result;
        },
        (err: unknown) => {
          if (!isAbort(err)) settled.set(documentId, null);
          forget();
          return null;
        },
      ),
    };
    inflight.set(documentId, current);
    attempt = current;
  }
  join(documentId, attempt, signal);
  return attempt.promise;
}

/** Count `signal` as interest in `attempt`, cancelling it when all is gone. */
function join(documentId: string, attempt: Attempt, signal?: AbortSignal) {
  if (!signal) {
    attempt.interest = Infinity;
    return;
  }
  attempt.interest += 1;
  signal.addEventListener(
    "abort",
    () => {
      attempt.interest -= 1;
      if (attempt.interest > 0) return;
      // Off the map now, not when the rejection lands, so a tile coming
      // back into view meanwhile starts afresh instead of joining the
      // attempt being cancelled.
      if (inflight.get(documentId) === attempt) inflight.delete(documentId);
      attempt.controller.abort();
    },
    { once: true },
  );
}

/**
 * Run `task` once fewer than {@link BACKFILL_CONCURRENCY} others are. An
 * abort while it waits drops it from the queue without ever starting it.
 */
async function withSlot<T>(
  task: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) throw abortError();
  if (running >= BACKFILL_CONCURRENCY) {
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        signal?.removeEventListener("abort", cancel);
        resolve();
      };
      const cancel = () => {
        const at = waiting.indexOf(start);
        if (at >= 0) waiting.splice(at, 1);
        reject(abortError());
      };
      signal?.addEventListener("abort", cancel, { once: true });
      waiting.push(start);
    });
  }
  running += 1;
  try {
    return await task();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

/**
 * Make the missing thumbnail of an image or PDF document from its original:
 * downloaded, decoded (a PDF's first page), published. Resolves to the new
 * state or `null` (not a blob type, already has one, too large, failed).
 *
 * `signal` is the caller's interest. Once every caller sharing the attempt
 * has aborted (their rows scrolled away or unmounted), a queued attempt
 * leaves the queue and a download in progress is cancelled, and the document
 * is asked about afresh next time.
 */
export function backfillBlobThumbnail(
  doc: Document,
  signal?: AbortSignal,
): Promise<ThumbnailState | null> {
  if (doc.thumbnailVersion) return Promise.resolve(null);
  if (doc.type !== "image" && doc.type !== "pdf") return Promise.resolve(null);
  if ((doc.fileSize ?? 0) > BACKFILL_MAX_BYTES) return Promise.resolve(null);
  if (signal?.aborted) return Promise.resolve(null);
  const id = String(doc.id);
  return once(
    id,
    (shared) =>
      withSlot(async () => {
        const source = await deps.render(doc, shared);
        return source ? publishThumbnail(id, source) : null;
      }, shared),
    signal,
  );
}

/**
 * {@link backfillBlobThumbnail} for a viewer that already holds the picture
 * (the image viewer's downloaded blob), so nothing is fetched twice. Shares
 * the same once-per-session memory.
 */
export function backfillThumbnailFrom(
  documentId: string,
  source: ThumbnailInput,
): Promise<ThumbnailState | null> {
  return once(documentId, () => publishThumbnail(documentId, source));
}

/**
 * The preview of a just-uploaded (or shared) image or PDF, made from the
 * bytes in hand. The attempt is registered synchronously in the same
 * once-per-session memory as the list backfill, so a list that refreshes
 * while it is still encoding joins it rather than downloading the original
 * back. A PDF is drawn from its first page; files past
 * {@link BACKFILL_MAX_BYTES} are skipped as the backfill would skip them.
 */
export function thumbnailFromLocalFile(
  documentId: string,
  file: Blob,
  kind: "image" | "pdf",
): Promise<ThumbnailState | null> {
  return once(documentId, async () => {
    if (file.size > BACKFILL_MAX_BYTES) return null;
    const source =
      kind === "pdf"
        ? await deps.renderPdf(await file.arrayBuffer())
        : file;
    return source ? publishThumbnail(documentId, source) : null;
  });
}

/**
 * {@link backfillThumbnailFrom} for the PDF viewer, which has already
 * downloaded and parsed the document: page 1 is drawn from its proxy rather
 * than fetched a second time (the file route sends no cache headers).
 */
export function backfillThumbnailFromPdf(
  documentId: string,
  pdf: PDFDocumentProxy,
): Promise<ThumbnailState | null> {
  return once(documentId, async () => {
    let canvas: HTMLCanvasElement;
    try {
      canvas = await drawPdfFirstPage(pdf);
    } catch (err) {
      // The proxy is the viewer's: closing it mid-render destroys its
      // loading task. That says nothing about the file, so it is forgotten
      // like an abort rather than remembered as a failure.
      if (pdf.loadingTask?.destroyed) throw abortError();
      throw err;
    }
    return publishThumbnail(documentId, canvas);
  });
}

/** The picture a blob document's thumbnail is made from. */
async function renderBlobDocument(
  doc: Document,
  signal?: AbortSignal,
): Promise<ThumbnailInput | null> {
  const res = await fetchWithAuth(fileUrl(String(doc.id)), { signal });
  if (!res.ok) return null;
  // `fileSize` may be absent on the document; refuse an oversized body from
  // its header before reading it rather than after.
  const length = Number(res.headers.get("Content-Length"));
  if (length > BACKFILL_MAX_BYTES) {
    void res.body?.cancel().catch(() => undefined);
    return null;
  }
  const blob = await res.blob();
  // `fileSize` is absent on some responses; the bytes are the real answer.
  if (blob.size > BACKFILL_MAX_BYTES) return null;
  if (doc.type === "image") return blob;
  return renderPdfFirstPage(await blob.arrayBuffer());
}

/** Page 1 of a PDF at {@link LG_EDGE} on its longest edge, over white. */
export async function renderPdfFirstPage(
  data: ArrayBuffer,
): Promise<HTMLCanvasElement | null> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({
    data,
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
  });
  try {
    return await drawPdfFirstPage(await task.promise);
  } finally {
    void task.destroy().catch(() => undefined);
  }
}

/** Page 1 of an opened PDF at {@link LG_EDGE} on its longest edge, over white. */
async function drawPdfFirstPage(
  pdf: PDFDocumentProxy,
): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(1);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({
    scale: LG_EDGE / Math.max(base.width, base.height),
  });
  const { canvas, ctx } = newCanvas(
    Math.max(1, Math.round(viewport.width)),
    Math.max(1, Math.round(viewport.height)),
  );
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  return canvas;
}

interface ThumbnailDeps {
  upload: typeof uploadThumbnail;
  render: (
    doc: Document,
    signal?: AbortSignal,
  ) => Promise<ThumbnailInput | null>;
  renderPdf: (data: ArrayBuffer) => Promise<ThumbnailInput | null>;
  probe: (blob: Blob) => Promise<{ width: number; height: number } | null>;
}

const defaultDeps: ThumbnailDeps = {
  upload: uploadThumbnail,
  render: renderBlobDocument,
  renderPdf: renderPdfFirstPage,
  probe: probeImageSize,
};

let deps: ThumbnailDeps = defaultDeps;

/** Test-only: replace the network/render edges and forget session memory. */
export function __resetForTest(overrides: Partial<ThumbnailDeps> = {}): void {
  deps = { ...defaultDeps, ...overrides };
  refused.clear();
  settled.clear();
  inflight.clear();
  running = 0;
  waiting.length = 0;
  boundClient = null;
}
