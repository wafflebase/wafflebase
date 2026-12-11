import { fetchWithAuth } from "@/api/auth";
import { clickDownload, downloadFileName } from "@/api/download-file";
import { fileUrl } from "@/api/files";
import { assertOk, userFacingError } from "@/api/http-error";
import { isDesktopShell } from "@/lib/service-worker";

const DOWNLOAD_FAILED =
  "Couldn't download this file. Check your connection and retry.";
const SAVE_FAILED = "Couldn't save this file. Retry.";
const ZIP_FAILED = "Couldn't zip the files. Retry to save this one alone.";

/** Files fetched at once. Enough to overlap latency without starving the tab. */
const MAX_CONCURRENCY = 3;
/** At most one progress render per this many ms, however small the chunks. */
const PROGRESS_INTERVAL_MS = 100;
/**
 * How long a shell that promised `wafflebase:download-finished` gets to send
 * it. Past this the row reads as saved, not failed: the click was handed over,
 * and a save that is merely slow to report is far likelier than a lost one.
 */
const SHELL_CONFIRM_TIMEOUT_MS = 60_000;
/**
 * Revoke on a delay when nothing confirms the save: revoking synchronously
 * after click() can cancel the download before the browser has started
 * reading the blob.
 */
const REVOKE_DELAY_MS = 10_000;
export const SHELL_DOWNLOAD_EVENT = "wafflebase:download-finished";

export type DownloadStatus =
  | "pending"
  | "downloading"
  | "saving"
  | "done"
  | "error";

export interface DownloadDoc {
  id: string;
  title: string;
  fileId?: string;
}

export interface DownloadItem {
  id: string;
  doc: DownloadDoc;
  fileName: string;
  status: DownloadStatus;
  /** Bytes received so far. */
  loaded: number;
  /** Bytes expected, from `Content-Length`; 0 while unknown. */
  total: number;
  reason?: string;
  /** The desktop/iOS shell reported the file saved (`downloadEvents`). */
  confirmed?: boolean;
  /** The browser zip this file was saved inside, for a 2+ file batch. */
  zipName?: string;
}

let seq = 0;
let items: DownloadItem[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const cb of listeners) cb();
}

function replace(next: DownloadItem[]) {
  items = next;
  emit();
}

export function getSnapshot(): readonly DownloadItem[] {
  return items;
}

export function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

// Byte counts arrive per stream chunk (often 64 KB), so they are buffered here
// and folded into the snapshot at most every PROGRESS_INTERVAL_MS rather than
// re-rendering the panel per chunk.
const pendingProgress = new Map<string, number>();
let progressTimer: ReturnType<typeof setTimeout> | undefined;

function reportProgress(id: string, loaded: number): void {
  pendingProgress.set(id, loaded);
  progressTimer ??= setTimeout(flushProgress, PROGRESS_INTERVAL_MS);
}

function flushProgress(): void {
  progressTimer = undefined;
  if (pendingProgress.size === 0) return;
  const next = new Map(pendingProgress);
  pendingProgress.clear();
  replace(
    items.map((it) =>
      next.has(it.id) ? { ...it, loaded: next.get(it.id)! } : it,
    ),
  );
}

function patch(id: string, p: Partial<DownloadItem>): void {
  // Fold in this row's buffered byte count first, so a later flush cannot
  // roll `loaded` back over the value this patch sets.
  const buffered = pendingProgress.get(id);
  pendingProgress.delete(id);
  replace(
    items.map((it) =>
      it.id === id
        ? { ...it, ...(buffered === undefined ? {} : { loaded: buffered }), ...p }
        : it,
    ),
  );
}

export function dismissItem(id: string): void {
  replace(items.filter((it) => it.id !== id));
}

export function clearFinished(): void {
  replace(items.filter((it) => it.status !== "done"));
}

// ---------------------------------------------------------------------------
// Shell confirmation. A shell whose marker carries `downloadEvents: true`
// dispatches `wafflebase:download-finished` with the URL it was handed once
// the file is on disk (packages/desktop, docs/tasks contract). Older shells
// and browsers say nothing, so a click is as far as the page can follow.
// ---------------------------------------------------------------------------

function shellConfirmsDownloads(): boolean {
  const marker = (
    window as { __WAFFLEBASE_DESKTOP__?: { downloadEvents?: unknown } }
  ).__WAFFLEBASE_DESKTOP__;
  return marker?.downloadEvents === true;
}

type SaveOutcome = "saved" | "failed" | "timeout";
const shellWaiters = new Map<string, (success: boolean) => void>();
let listening = false;

function onShellDownloadFinished(event: Event): void {
  const detail = (event as CustomEvent<{ url?: unknown; success?: unknown }>)
    .detail;
  if (typeof detail?.url !== "string") return;
  const waiter = shellWaiters.get(detail.url);
  if (!waiter) return;
  shellWaiters.delete(detail.url);
  waiter(detail.success === true);
}

function waitForShell(url: string): Promise<SaveOutcome> {
  if (!listening) {
    window.addEventListener(SHELL_DOWNLOAD_EVENT, onShellDownloadFinished);
    listening = true;
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      shellWaiters.delete(url);
      resolve("timeout");
    }, SHELL_CONFIRM_TIMEOUT_MS);
    shellWaiters.set(url, (success) => {
      clearTimeout(timer);
      resolve(success ? "saved" : "failed");
    });
  });
}

// ---------------------------------------------------------------------------
// Worker
// ---------------------------------------------------------------------------

/** Stream a file's bytes through the authed endpoint, reporting progress. */
async function fetchFile(id: string): Promise<Blob> {
  const item = items.find((it) => it.id === id)!;
  patch(id, { status: "downloading", loaded: 0, total: 0, reason: undefined });
  const res = await fetchWithAuth(fileUrl(item.doc.id));
  await assertOk(res, DOWNLOAD_FAILED, {
    statusMessages: {
      403: "You no longer have access to this file.",
      404: "This file no longer exists.",
    },
  });
  // Drop MIME parameters (`; charset=…`) so the extension lookup matches.
  const type = (res.headers.get("Content-Type") ?? "").split(";")[0].trim();
  const total = Number(res.headers.get("Content-Length")) || 0;
  patch(id, { total });

  let blob: Blob;
  if (res.body) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      reportProgress(id, loaded);
    }
    blob = new Blob(chunks as BlobPart[], { type });
  } else {
    blob = await res.blob();
  }
  // A compressed response's `Content-Length` counts the wire bytes, not the
  // decoded ones read here, so the finished row reports what actually arrived.
  patch(id, {
    loaded: blob.size,
    total: blob.size,
    fileName: downloadFileName(item.doc.title, item.doc.fileId, blob.type || type),
  });
  return blob;
}

/** Save one blob as its own file, and follow it as far as the platform lets. */
async function saveFile(id: string, blob: Blob): Promise<void> {
  const item = items.find((it) => it.id === id)!;
  patch(id, { status: "saving" });
  const url = URL.createObjectURL(blob);
  const confirmation = shellConfirmsDownloads() ? waitForShell(url) : undefined;
  clickDownload(url, item.fileName);
  if (!confirmation) {
    patch(id, { status: "done" });
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
    return;
  }
  const outcome = await confirmation;
  URL.revokeObjectURL(url);
  if (outcome === "failed") {
    patch(id, { status: "error", reason: SAVE_FAILED });
  } else {
    patch(id, { status: "done", confirmed: outcome === "saved" });
  }
}

function fail(id: string, err: unknown): void {
  patch(id, { status: "error", reason: userFacingError(err, DOWNLOAD_FAILED) });
}

async function downloadOne(id: string): Promise<void> {
  try {
    await saveFile(id, await fetchFile(id));
  } catch (err) {
    fail(id, err);
  }
}

/** Run `task` over `ids`, at most MAX_CONCURRENCY at a time. */
async function pool(
  ids: string[],
  task: (id: string) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < ids.length) await task(ids[next++]);
  };
  await Promise.all(
    Array.from({ length: Math.min(MAX_CONCURRENCY, ids.length) }, lane),
  );
}

/** Suffix repeats (`a.pdf`, `a (2).pdf`) so no zip entry overwrites another. */
function uniqueName(name: string, used: Set<string>): string {
  let candidate = name;
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let n = 2; used.has(candidate.toLowerCase()); n += 1) {
    candidate = `${base} (${n})${ext}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Browser batch: fetch every file, then save them as one zip. A page may
 * start one download per user gesture; every click after the first `await`
 * lands without one, and Chrome holds files 2..n behind its "multiple
 * downloads" prompt. One zip is one download.
 */
async function downloadZipped(ids: string[]): Promise<void> {
  const blobs = new Map<string, Blob>();
  await pool(ids, async (id) => {
    try {
      blobs.set(id, await fetchFile(id));
      patch(id, { status: "saving" });
    } catch (err) {
      fail(id, err);
    }
  });

  const fetched = ids.filter((id) => blobs.has(id));
  if (fetched.length === 0) return;
  if (fetched.length === 1) {
    await saveFile(fetched[0], blobs.get(fetched[0])!);
    return;
  }

  const zipName = `Wafflebase-${fetched.length}-files.zip`;
  try {
    // Loaded on demand: only a multi-file browser download needs it.
    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    const used = new Set<string>();
    for (const id of fetched) {
      const item = items.find((it) => it.id === id)!;
      zip.file(uniqueName(item.fileName, used), blobs.get(id)!);
    }
    // STORE, not DEFLATE: these are PDFs and images, already compressed.
    const archive = await zip.generateAsync({ type: "blob", compression: "STORE" });
    const url = URL.createObjectURL(archive);
    clickDownload(url, zipName);
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
    for (const id of fetched) patch(id, { status: "done", zipName });
  } catch {
    for (const id of fetched) patch(id, { status: "error", reason: ZIP_FAILED });
  }
}

/**
 * Download blob-backed documents with per-file progress in the upload panel.
 *
 * In a browser, two or more files are zipped into one save (see
 * `downloadZipped`). The desktop and iOS shells save every download without
 * asking, so there each file is saved on its own as it arrives. Resolves when
 * every row has settled; callers normally fire and forget.
 */
export async function downloadDocuments(docs: DownloadDoc[]): Promise<void> {
  if (docs.length === 0) return;
  const created: DownloadItem[] = docs.map((doc) => ({
    id: `d${++seq}`,
    doc,
    fileName: downloadFileName(doc.title, doc.fileId),
    status: "pending",
    loaded: 0,
    total: 0,
  }));
  replace([...items, ...created]);
  const ids = created.map((it) => it.id);
  if (ids.length === 1 || isDesktopShell()) {
    await pool(ids, downloadOne);
  } else {
    await downloadZipped(ids);
  }
}

/** Re-run a failed row on its own: one file, saved directly. */
export async function retry(id: string): Promise<void> {
  const item = items.find((it) => it.id === id);
  if (!item || item.status !== "error") return;
  patch(id, { status: "pending", reason: undefined, zipName: undefined });
  await downloadOne(id);
}

/** Test-only reset of module state. */
export function __resetForTest(): void {
  items = [];
  listeners.clear();
  seq = 0;
  pendingProgress.clear();
  if (progressTimer !== undefined) clearTimeout(progressTimer);
  progressTimer = undefined;
  shellWaiters.clear();
  if (listening) {
    window.removeEventListener(SHELL_DOWNLOAD_EVENT, onShellDownloadFinished);
    listening = false;
  }
}
