import { fetchWithAuth } from "@/api/auth";
import { clickDownload, downloadFileName } from "@/api/download-file";
import { fileUrl } from "@/api/files";
import { assertOk, userFacingError } from "@/api/http-error";

const DOWNLOAD_FAILED =
  "Couldn't download this file. Check your connection and retry.";
const SAVE_FAILED = "Couldn't save this file. Retry.";
const ZIP_FAILED = "Couldn't zip the files. Retry to save this one alone.";
const SAVE_UNCONFIRMED =
  "Couldn't confirm the save. Check your files before retrying.";

/** Files fetched at once. Enough to overlap latency without starving the tab. */
const MAX_CONCURRENCY = 3;
/** At most one progress render per this many ms, however small the chunks. */
const PROGRESS_INTERVAL_MS = 100;
/**
 * How long a shell that promised `wafflebase:download-finished` gets to send
 * it. Writing a blob already in memory takes well under this, and the shell
 * reports every download it accepts, so silence past it means the save was
 * lost somewhere: the row says so rather than claiming "Saved".
 */
const SHELL_CONFIRM_TIMEOUT_MS = 60_000;
/**
 * Revoke on a delay when nothing confirms the save: revoking synchronously
 * after click() can cancel the download before the browser has started
 * reading the blob.
 */
const REVOKE_DELAY_MS = 10_000;
/**
 * Bytes a browser batch holds before saving them as one zip part. Every file
 * of a part, plus the archive built from them, is in memory at once, so a
 * large selection is saved as several zips rather than one that runs the tab
 * out of memory.
 */
const ZIP_PART_BYTES = 512 * 1024 * 1024;
let zipPartBytes = ZIP_PART_BYTES;
/**
 * How long a batch that saved without a failure stays in the panel. Long
 * enough to read "Saved"; then it goes, so the panel stops covering the list
 * or the viewer's zoom control. A batch with a failure stays until dismissed.
 */
const SAVED_LINGER_MS = 8_000;
const lingerTimers = new Set<ReturnType<typeof setTimeout>>();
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
  /** Fetched into a zip batch: "saving" then means waiting for the rest. */
  bundled?: boolean;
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

/**
 * Whether the shell saves each file of a batch on its own. WebKit (macOS,
 * iOS) hands every `<a download>` to the shell's download hook without
 * asking; WebView2 on Windows is Chromium, whose "multiple downloads"
 * prompt the zip path exists to avoid, so it zips like a browser.
 */
function shellSavesEachFile(): boolean {
  const platform = (
    window as { __WAFFLEBASE_DESKTOP__?: { platform?: unknown } }
  ).__WAFFLEBASE_DESKTOP__?.platform;
  return platform === "macos" || platform === "ios";
}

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
  const item = items.find((it) => it.id === id);
  if (!item) throw new Error("Dismissed");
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

/**
 * Click a save of `blob` as `name` and settle `ids` — one file's row, or
 * every row a zip holds — on what the platform reports: the shell's
 * confirmation when it gives one, else "done" once the click is handed over.
 */
async function saveBlob(
  ids: string[],
  blob: Blob,
  name: string,
  done: Partial<DownloadItem> = {},
): Promise<void> {
  const url = URL.createObjectURL(blob);
  const confirmation = shellConfirmsDownloads() ? waitForShell(url) : undefined;
  clickDownload(url, name);
  if (!confirmation) {
    for (const id of ids) patch(id, { status: "done", ...done });
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
    return;
  }
  const outcome = await confirmation;
  URL.revokeObjectURL(url);
  for (const id of ids) {
    if (outcome === "saved") {
      patch(id, { status: "done", confirmed: true, ...done });
    } else {
      const reason = outcome === "failed" ? SAVE_FAILED : SAVE_UNCONFIRMED;
      patch(id, { status: "error", reason });
    }
  }
}

/** Save one blob as its own file, and follow it as far as the platform lets. */
async function saveFile(id: string, blob: Blob): Promise<void> {
  const item = items.find((it) => it.id === id);
  if (!item) return;
  patch(id, { status: "saving" });
  await saveBlob([id], blob, item.fileName);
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

/**
 * A zip entry name for `name`: path separators replaced, so a title like
 * "Q3/report.pdf" stays one file instead of a folder (or a `../` escape),
 * and repeats suffixed (`a.pdf`, `a (2).pdf`) so no entry overwrites another.
 */
function uniqueName(raw: string, used: Set<string>): string {
  const name = raw.replace(/[\\/]/g, "_");
  let candidate = name;
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let n = 2; used.has(candidate.toLowerCase()); n += 1) {
    candidate = `${base} (${n})${ext}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

type Fetched = { id: string; blob: Blob };

/** Save one zip part: a lone file directly, two or more as an archive. */
async function saveZip(files: Fetched[], part: number): Promise<void> {
  if (files.length === 1) {
    // Caught here, not left to reject: parts are saved in a chain, and a
    // rejection would leave every later part unsaved and stuck in "Saving…".
    try {
      await saveFile(files[0].id, files[0].blob);
    } catch (err) {
      fail(files[0].id, err);
    }
    return;
  }
  const suffix = part > 1 ? `-part-${part}` : "";
  const zipName = `Wafflebase-${files.length}-files${suffix}.zip`;
  let archive: Blob;
  try {
    // Loaded on demand: only a multi-file browser download needs it.
    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    const used = new Set<string>();
    for (const { id, blob } of files) {
      const item = items.find((it) => it.id === id);
      if (item) zip.file(uniqueName(item.fileName, used), blob);
    }
    // STORE, not DEFLATE: these are PDFs and images, already compressed.
    archive = await zip.generateAsync({ type: "blob", compression: "STORE" });
  } catch {
    for (const { id } of files) patch(id, { status: "error", reason: ZIP_FAILED });
    return;
  }
  // A shell that zips (WebView2) still confirms the save, like a lone file.
  // Caught for the same reason as the lone-file branch above.
  try {
    await saveBlob(files.map((f) => f.id), archive, zipName, { zipName });
  } catch (err) {
    for (const { id } of files) fail(id, err);
  }
}

/**
 * Browser batch: fetch every file, then save them as one zip. A page may
 * start one download per user gesture; every click after the first `await`
 * lands without one, and Chrome holds files 2..n behind its "multiple
 * downloads" prompt. One zip is one download. A batch past ZIP_PART_BYTES
 * is saved as several parts, each released once saved; parts after the first
 * meet that prompt once, which beats losing the tab to memory.
 */
async function downloadZipped(ids: string[]): Promise<void> {
  let part: Fetched[] = [];
  let partBytes = 0;
  let partNo = 0;
  let saving = Promise.resolve();
  const flush = () => {
    if (part.length === 0) return;
    const files = part;
    const n = ++partNo;
    part = [];
    partBytes = 0;
    saving = saving.then(() => saveZip(files, n));
  };
  await pool(ids, async (id) => {
    try {
      const blob = await fetchFile(id);
      patch(id, { status: "saving", bundled: true });
      part.push({ id, blob });
      partBytes += blob.size;
      if (partBytes >= zipPartBytes) flush();
    } catch (err) {
      fail(id, err);
    }
  });
  flush();
  await saving;
}

/**
 * Download blob-backed documents with per-file progress in the upload panel.
 *
 * In a browser, two or more files are zipped into one save (see
 * `downloadZipped`). The macOS and iOS shells save every download without
 * asking, so there each file is saved on its own as it arrives
 * (`shellSavesEachFile`). Resolves when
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
  if (ids.length === 1 || shellSavesEachFile()) {
    await pool(ids, downloadOne);
  } else {
    await downloadZipped(ids);
  }
  dismissWhenSaved(ids);
}

/** Drop a batch's rows a little after it saved cleanly (SAVED_LINGER_MS). */
function dismissWhenSaved(ids: string[]): void {
  const batch = new Set(ids);
  const rows = items.filter((it) => batch.has(it.id));
  if (rows.length === 0 || rows.some((it) => it.status !== "done")) return;
  const timer = setTimeout(() => {
    lingerTimers.delete(timer);
    replace(items.filter((it) => !(batch.has(it.id) && it.status === "done")));
  }, SAVED_LINGER_MS);
  lingerTimers.add(timer);
}

/** Re-run a failed row on its own: one file, saved directly. */
export async function retry(id: string): Promise<void> {
  const item = items.find((it) => it.id === id);
  if (!item || item.status !== "error") return;
  patch(id, {
    status: "pending",
    reason: undefined,
    zipName: undefined,
    bundled: undefined,
  });
  await downloadOne(id);
}

/** Test-only: a small part size, so a test can split a batch. */
export function __setZipPartBytesForTest(bytes: number): void {
  zipPartBytes = bytes;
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
  zipPartBytes = ZIP_PART_BYTES;
  for (const timer of lingerTimers) clearTimeout(timer);
  lingerTimers.clear();
  if (listening) {
    window.removeEventListener(SHELL_DOWNLOAD_EVENT, onShellDownloadFinished);
    listening = false;
  }
}
