import { classifyUploadKind, type UploadKind } from "./upload-kind";
import { uploadSizeError } from "./file-meta";
import { readNoteFile } from "./note-import";
import { getDocumentPath as getDocumentPathDefault } from "./document-list-utils";
import { sheetImportBaseName } from "@/app/spreadsheet/sheet-import-name";
import type { importSheetFile } from "@/app/spreadsheet/sheet-import-actions";
import type { importDocx } from "@/app/docs/docx-actions";
import type { importHwpFile } from "@/app/docs/hwp-actions";
import type { importPptxFile } from "@/app/slides/pptx-actions";
import { uploadFile } from "@/api/files";
import { HttpError, userFacingError } from "@/api/http-error";
import { isChunkLoadError } from "@/lib/chunk-load-error";
import { createDocument, discardDocument } from "@/api/documents";
import { createWorkspaceDocument } from "@/api/workspaces";
import type { applyImportedContent as applyImportedContentDefault } from "./apply-imported-content";
import { registerUnsavedWorkProbe } from "@/lib/unsaved-work";
import type { Document, DocumentType } from "@/types/documents";
import { transfersMessages } from "./transfers.messages";
import { intlLocale } from "@/lib/i18n/format";


/**
 * The reason shown on a failed row. A plain `Error` is what the importers
 * throw on purpose ("Invalid NDJSON at line 2"), so its text is kept; an HTTP
 * failure goes through `userFacingError`; anything else — a `TypeError` from
 * `fetch` ("Failed to fetch") or from a parser bug, a `SyntaxError` — is
 * developer text and yields the generic reason.
 */
export function uploadFailureReason(err: unknown): string {
  const t = transfersMessages().upload;
  if (err instanceof HttpError) return userFacingError(err, t.failed);
  const hwp = hwpFailureReason(err);
  if (hwp) return hwp;
  // The importers load on demand; after a deploy the chunk this tab knows
  // about may be gone, and retrying in place fetches the same missing URL.
  if (isChunkLoadError(err)) return t.chunkStale;
  if (err instanceof Error && err.name === "Error" && err.message) {
    return err.message;
  }
  return t.failed;
}

/**
 * The reason for a Hangul import the importer refused on purpose. Matched by
 * name and code rather than `instanceof HwpImportError`: the class lives in
 * the docs engine, which this module must not import statically (see the
 * note above `defaultDeps`). Its English developer message is not shown.
 */
function hwpFailureReason(err: unknown): string | undefined {
  if (!(err instanceof Error) || err.name !== "HwpImportError") return undefined;
  const t = transfersMessages().upload;
  switch ((err as { code?: unknown }).code) {
    case "encrypted":
      return t.hwpEncrypted;
    case "limit":
      return t.hwpLimit;
    case "unsupported":
      return t.hwpUnsupported;
    default:
      return t.hwpInvalid;
  }
}

/** File extensions the doc branch routes to the Hangul importer. */
function isHwpFileName(name: string): boolean {
  return /\.hwpx?$/i.test(name);
}

export type UploadStatus =
  | "pending"
  | "parsing"
  | "uploading"
  | "done"
  | "error";

export interface UploadItem {
  id: string;
  file?: File; // retained for the worker; omitted from public reasoning
  fileName: string;
  kind: UploadKind;
  workspaceId?: string;
  /** Folder the list was viewing when the file was enqueued (null = workspace
   *  root). Threaded into createDoc so a dropped file lands where the user is,
   *  matching the manual "New …" path. */
  folderId?: string | null;
  status: UploadStatus;
  done: number;
  total: number;
  /**
   * Progress wording chosen by whatever drives the item, shown in place of the
   * `done/total` fraction. Only externally driven items set it: not every one
   * of their stages is countable ("Reading board… 1,250 items" has no
   * denominator), and a bare spinner is what got a working import reported as
   * stuck in the first place.
   */
  detail?: string;
  docId?: string;
  docPath?: string;
  /** Uploaded blob id (pdf/image/file). Set before createDoc so a retry
   *  reuses the blob instead of re-uploading/orphaning it. */
  fileId?: string;
  /** Blob size/MIME, set alongside `fileId` so a retry or 429 re-entry still
   *  has them to pass into createDoc (see the note in runItem). */
  fileSize?: number;
  mimeType?: string;
  reason?: string;
  /** Non-fatal note surfaced on success (e.g. lossy PPTX import fallbacks). */
  warning?: string;
}

let seq = 0;
let items: UploadItem[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const cb of listeners) cb();
}

function replace(next: UploadItem[]) {
  items = next;
  emit();
}

export function getSnapshot(): readonly UploadItem[] {
  return items;
}

export function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function enqueue(
  files: File[],
  workspaceId?: string,
  folderId?: string | null,
): UploadItem[] {
  const created: UploadItem[] = files.map((file) => {
    const kind = classifyUploadKind(file.name);
    // Fail over-cap files here rather than after uploading the whole body.
    const reason = uploadSizeError(kind, file.size, file.type);
    return {
      id: `u${++seq}`,
      // An item that will never run should not pin its File blob in memory.
      file: reason ? undefined : file,
      fileName: file.name,
      kind,
      workspaceId,
      folderId,
      status: reason ? "error" : "pending",
      done: 0,
      total: 0,
      reason,
    };
  });
  replace([...items, ...created]);
  return created;
}

/**
 * Register a row for work this queue does NOT run itself, and hand back its
 * id so the caller can drive it with `patchItem`.
 *
 * The panel is just a view over this list, so anything that wants to report
 * long-running progress there needs a row — even when there is no `File` and
 * no upload. The Miro import is the first such caller: its work is a single
 * streamed request whose credential must stay in the caller's closure, so the
 * queue cannot (and must not) be able to run or re-run it.
 *
 * Created in `"parsing"`, never `"pending"`, and that is load-bearing:
 * `nextPendingId` only ever selects `"pending"`, so the file worker can never
 * pick this row up and dereference the `file` it does not have. `"parsing"`
 * also makes `activeCount()` count it, which is correct — it IS active work,
 * and it should hold a concurrency slot against file uploads.
 */
export function enqueueExternal(input: {
  fileName: string;
  kind: UploadKind;
  workspaceId?: string;
  folderId?: string | null;
}): string {
  const item: UploadItem = {
    id: `u${++seq}`,
    fileName: input.fileName,
    kind: input.kind,
    workspaceId: input.workspaceId,
    folderId: input.folderId,
    status: "parsing",
    done: 0,
    total: 0,
  };
  replace([...items, item]);
  return item.id;
}

export function patchItem(id: string, patch: Partial<UploadItem>): void {
  replace(items.map((it) => (it.id === id ? { ...it, ...patch } : it)));
}

export function removeItem(id: string): void {
  replace(items.filter((it) => it.id !== id));
}

/**
 * Remove a row from the panel, cleaning up any remote resource it orphaned.
 *
 * An errored item may have already created its backend document (docId set)
 * before failing to apply content — an empty orphan. Deleting the document
 * also releases any blob it referenced. Dropping the row without this would
 * leak an empty "Imported …" document into the workspace. Best-effort: a
 * failed delete still removes the local row (the user asked to dismiss it).
 */
export function dismissItem(id: string): void {
  const item = items.find((it) => it.id === id);
  if (item && item.status === "error" && item.docId) {
    void activeDeps.deleteDoc(item.docId).catch(() => {});
  }
  removeItem(id);
}

export function clearFinished(): void {
  replace(items.filter((it) => it.status !== "done"));
}

export function nextPendingId(): string | undefined {
  return items.find((it) => it.status === "pending")?.id;
}

export function activeCount(): number {
  return items.filter(
    (it) => it.status === "parsing" || it.status === "uploading",
  ).length;
}

/**
 * An upload that has not finished exists only in this tab: the bytes come from
 * a `File` handle the browser hands us once, and nothing outside this module
 * remembers the queue. Replacing the document loses it with no way to ask for
 * it back — the user would have to find the files and drop them again.
 *
 * Registered unconditionally at module load rather than from a component,
 * because the queue outlives every view of it (that is the point of the fixed
 * upload panel) and a probe scoped to the panel's lifetime would answer "no"
 * for a queue still running behind a route change. Reads module state only;
 * the chunk-load recovery in `lib/lazy-with-retry.ts` is the caller.
 */
registerUnsavedWorkProbe(() =>
  items.some(
    (it) =>
      it.status === "pending" ||
      it.status === "parsing" ||
      it.status === "uploading" ||
      // A FAILED upload counts too, as long as it can still be retried. The
      // worker's catch sets `status: "error"` without clearing `file`, so the
      // row keeps its Retry button and `retry()` re-runs from the same handle
      // — a reload would take that away and make the user find the file
      // again. `isRetryable` is the panel's own rule, so the two cannot drift:
      // a row whose blob was dropped (an over-cap file, an externally driven
      // import) has nothing left to lose and stays reloadable.
      (it.status === "error" && isRetryable(it)),
  ),
);

/** Test-only reset of module state. */
export function __resetForTest(): void {
  items = [];
  listeners.clear();
  seq = 0;
  activeDeps = defaultDeps;
  onItemSettledCb = undefined;
}

// ---------------------------------------------------------------------------
// Worker: drives pending items through parse/upload -> create document ->
// stash -> done, with a concurrency cap and per-item error isolation.
// ---------------------------------------------------------------------------

const MAX_CONCURRENCY = 2;

/** Minimal ref to a created document, enough to route + stash. */
interface DocRef {
  id: string;
  type: DocumentType;
}

export interface UploadDeps {
  importSheetFile: typeof importSheetFile;
  importDocx: typeof importDocx;
  importHwpFile: typeof importHwpFile;
  importPptxFile: typeof importPptxFile;
  uploadFile: typeof uploadFile;
  createDoc: (
    workspaceId: string | undefined,
    payload: {
      title: string;
      type: DocumentType;
      fileId?: string;
      fileSize?: number;
      mimeType?: string;
      folderId?: string | null;
    },
  ) => Promise<Document>;
  getDocumentPath: (doc: DocRef) => string;
  applyContent: typeof applyImportedContentDefault;
  deleteDoc: typeof discardDocument;
  sleep: (ms: number) => Promise<void>;
  /** Fire-and-forget: make an image/PDF document's preview from the local
   *  file, so the list never downloads the original back to draw it. */
  publishThumbnail: (
    documentId: string,
    file: File,
    kind: "image" | "pdf",
  ) => void;
}

// The importers and the content writer reach every editor engine, and the
// upload panel that imports this module is mounted in the signed-in Layout.
// Static imports here put the sheets, docs and slides engines on every
// signed-in route; loading them on the first upload that needs them does not.
const defaultDeps: UploadDeps = {
  importSheetFile: async (...args) =>
    (await import("@/app/spreadsheet/sheet-import-actions")).importSheetFile(
      ...args,
    ),
  importDocx: async (...args) =>
    (await import("@/app/docs/docx-actions")).importDocx(...args),
  importHwpFile: async (...args) =>
    (await import("@/app/docs/hwp-actions")).importHwpFile(...args),
  importPptxFile: async (...args) =>
    (await import("@/app/slides/pptx-actions")).importPptxFile(...args),
  uploadFile,
  createDoc: (ws, payload) =>
    ws ? createWorkspaceDocument(ws, payload) : createDocument(payload),
  getDocumentPath: getDocumentPathDefault,
  applyContent: async (...args) =>
    (await import("./apply-imported-content")).applyImportedContent(...args),
  deleteDoc: discardDocument,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  publishThumbnail: (documentId, file, kind) => {
    void import("@/lib/document-thumbnail")
      .then((m) => m.thumbnailFromLocalFile(documentId, file, kind))
      .catch(() => undefined);
  },
};

let activeDeps: UploadDeps = defaultDeps;
// Fired once per item when it reaches a terminal state (done or error) so the
// host can refresh the list, surface a failure, or warn about a lossy import.
let onItemSettledCb: ((item: UploadItem) => void) | undefined;

/**
 * Strip the extension off a filename by index, not by building a RegExp out
 * of it — `ext` can be arbitrary user text (e.g. `c++`), and `+ ? * [ (`
 * right after the last dot make an unescaped-regex approach throw. `dot > 0`
 * (not `>= 0`) so a dotfile like `.env` keeps its full name instead of
 * being stripped down to the fallback.
 */
function stripExt(name: string, fallback: string): string {
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name) || fallback;
}

/**
 * Resolves the document to stash/finish against. If the item already has a
 * `docId` (a prior attempt on this same item created the document but failed
 * on a later step, e.g. stash), reuse it instead of calling `createDoc`
 * again — retrying an item must never create a second document.
 */
async function getOrCreateDoc(
  item: UploadItem,
  payload: {
    title: string;
    type: DocumentType;
    fileId?: string;
    fileSize?: number;
    mimeType?: string;
  },
): Promise<DocRef> {
  if (item.docId) {
    return { id: item.docId, type: payload.type };
  }
  // Route the document into the folder the list was viewing at enqueue time
  // (null/undefined = workspace root), mirroring the manual "New …" path.
  const created = await activeDeps.createDoc(item.workspaceId, {
    ...payload,
    folderId: item.folderId,
  });
  const id = String(created.id);
  // Persist the docId as soon as the document exists, *before* the stash
  // step runs. If stash throws, the item lands in "error" with docId
  // already set, so a subsequent retry() will skip createDoc via the
  // check above instead of creating a duplicate document.
  patchItem(item.id, { docId: id });
  return { id, type: created.type };
}

function finish(id: string, created: DocRef, warning?: string): void {
  patchItem(id, {
    status: "done",
    docId: created.id,
    docPath: activeDeps.getDocumentPath(created),
    warning,
    // Release the retained File once the upload has succeeded — only
    // error items need to keep it around for retry().
    file: undefined,
  });
  settle(id);
}

/** Notify the host that an item reached a terminal (done/error) state. */
function settle(id: string): void {
  const item = items.find((it) => it.id === id);
  if (item && onItemSettledCb) onItemSettledCb(item);
}

/**
 * Fire the host's settled callback for an externally driven item.
 *
 * An `enqueueExternal` row reaches its terminal state through `patchItem`
 * rather than through the worker, so it has to announce itself. Without this
 * the host would never refresh the documents list or report the failure — the
 * two things that make a finished background import visible at all.
 */
export function settleExternal(id: string): void {
  settle(id);
}

const MAX_RATE_RETRIES = 6;

/** Backoff (ms) for a rate-limited (429) request, or null if not a 429. */
function rateLimitBackoffMs(err: unknown, attempt: number): number | null {
  const status = (err as { status?: number } | null | undefined)?.status;
  if (status !== 429) return null;
  const retryAfter = (err as { retryAfterMs?: number }).retryAfterMs;
  if (typeof retryAfter === "number" && retryAfter >= 0) return retryAfter;
  // Exponential backoff capped at 15s: 1s, 2s, 4s, 8s, 15s, 15s.
  return Math.min(1000 * 2 ** attempt, 15000);
}

async function runItem(item: UploadItem): Promise<void> {
  const d = activeDeps;
  const file = item.file!;
  let attempt = 0;
  try {
    // Retry loop: a 429 (bulk-upload rate limit) backs off and retries the
    // same item. Re-entry is safe because fileId/docId are persisted before
    // the failing step, so uploadFile/getOrCreateDoc never duplicate work.
    for (;;) {
      // patchItem replaces items immutably, so the captured `item` goes stale
      // after a persist. Re-read it each attempt so a retry sees the fileId/
      // docId a prior attempt already persisted (idempotent re-entry).
      item = items.find((it) => it.id === item.id) ?? item;
      try {
        if (item.kind === "sheet") {
          patchItem(item.id, { status: "parsing" });
          const {
            document,
            truncated,
            rowCount,
            skippedCharts,
            skippedConditionalFormats,
            skippedHyperlinks,
            skippedFormulas,
            skippedDataValidations,
            skippedFilters,
            skippedComments,
          } = await d.importSheetFile(file, { workspaceId: item.workspaceId });
          const title = sheetImportBaseName(item.fileName);
          const created = await getOrCreateDoc(item, { title, type: "sheet" });
          // Persist the parsed content into the Yorkie doc now (see
          // apply-imported-content.ts) so "done" means it is actually saved —
          // not merely stashed in memory awaiting an editor mount.
          patchItem(item.id, { status: "uploading" });
          await d.applyContent(created.id, { type: "sheet", document });
          // A file past the import budget yields a partial sheet rather than a
          // failure, so say which part arrived — silently dropping rows is the
          // worse outcome. Only the CSV path has a budget; the other sheet
          // formats report neither field.
          //
          // The count is the imported sheet's row extent, so it is one the user
          // can check: it is the last row of the sheet they are about to open.
          const t = transfersMessages().upload;
          const skipped = [
            skippedCharts && t.skippedCharts(skippedCharts),
            skippedConditionalFormats &&
              t.skippedConditionalFormats(skippedConditionalFormats),
            skippedHyperlinks && t.skippedHyperlinks(skippedHyperlinks),
            skippedFormulas && t.skippedFormulas(skippedFormulas),
            skippedDataValidations &&
              t.skippedDataValidations(skippedDataValidations),
            skippedFilters && t.skippedFilters(skippedFilters),
            skippedComments && t.skippedComments(skippedComments),
          ].filter(Boolean);
          const warnings = [
            truncated &&
              t.truncated((rowCount ?? 0).toLocaleString(intlLocale())),
            skipped.join(", "),
          ].filter(Boolean);
          finish(item.id, created, warnings.join(" ") || undefined);
        } else if (item.kind === "doc") {
          patchItem(item.id, { status: "parsing" });
          const onProgress = ({ done, total }: { done: number; total: number }) =>
            patchItem(item.id, { status: "uploading", done, total });
          // Routed by extension; the Hangul importer then sniffs the bytes.
          const { doc, warning } = isHwpFileName(item.fileName)
            ? await d.importHwpFile(file, onProgress).then((r) => ({
                doc: r.doc,
                // Lossy conversions (equations as text, dropped shapes…),
                // worded in the UI language by the report itself.
                warning: r.report.hasNotices() ? r.report.summary() : undefined,
              }))
            : await d.importDocx(file, onProgress).then((r) => ({
                doc: r.doc,
                warning: r.imagesSkipped
                  ? transfersMessages().upload.unsupportedImages(r.imagesSkipped)
                  : undefined,
              }));
          const title = stripExt(
            item.fileName,
            transfersMessages().upload.importedDocument,
          );
          const created = await getOrCreateDoc(item, { title, type: "doc" });
          patchItem(item.id, { status: "uploading" });
          await d.applyContent(created.id, { type: "doc", document: doc });
          finish(item.id, created, warning);
        } else if (item.kind === "slides") {
          patchItem(item.id, { status: "parsing" });
          const { document, comments, report } = await d.importPptxFile(
            file,
            ({ done, total }) =>
              patchItem(item.id, { status: "uploading", done, total }),
          );
          const title = stripExt(
            item.fileName,
            transfersMessages().upload.importedPresentation,
          );
          const created = await getOrCreateDoc(item, { title, type: "slides" });
          patchItem(item.id, { status: "uploading" });
          await d.applyContent(created.id, { type: "slides", document, comments });
          // Surface lossy-conversion fallbacks the same way the old flow did.
          finish(
            item.id,
            created,
            report.hasNotices() ? report.summary() : undefined,
          );
        } else if (item.kind === "note") {
          patchItem(item.id, { status: "parsing" });
          // Read before the document exists: the fallback creates another type.
          const markdown = await readNoteFile(file);
          if (markdown === null) {
            // Not something a note can hold, but still a file worth keeping:
            // store it, as every other unconvertible upload is.
            patchItem(item.id, { kind: "file" });
            continue;
          }
          const title = stripExt(
            item.fileName,
            transfersMessages().upload.importedNote,
          );
          const created = await getOrCreateDoc(item, { title, type: "note" });
          patchItem(item.id, { status: "uploading" });
          const applied = await d.applyContent(created.id, {
            type: "note",
            markdown,
          });
          finish(
            item.id,
            created,
            applied.keptExisting
              ? transfersMessages().upload.noteKeptExisting
              : undefined,
          );
        } else if (
          item.kind === "pdf" ||
          item.kind === "image" ||
          item.kind === "file"
        ) {
          patchItem(item.id, { status: "uploading" });
          const names = transfersMessages().upload;
          const fallback =
            item.kind === "pdf"
              ? names.untitledPdf
              : item.kind === "image"
              ? names.untitledImage
              : names.untitledFile;
          // A blob document *is* the file, so its title is the whole
          // filename. Unlike the converted branches above (an imported .xlsx
          // becomes a native sheet named "Budget"), stripping here made
          // `report.{zip,pdf,png}` indistinguishable in the list — and it
          // discarded the only copy of an extension the backend's
          // `safeExtension` rejects, which the download filename then could
          // not restore.
          const title = item.fileName.trim() || fallback;
          // Upload the blob at most once per item: persist the returned fileId
          // immediately so a retry whose earlier failure was in createDoc reuses
          // the blob instead of orphaning it with a second upload. fileSize/
          // mimeType are persisted alongside it for the same reason — a 429
          // backoff re-entry or an explicit retry() re-reads `item` from the
          // store (see the loop-top re-read above), so without this they'd be
          // dropped (undefined) on any attempt after the first.
          let fileId = item.fileId;
          let size = item.fileSize;
          let mimeType = item.mimeType;
          if (!fileId) {
            const uploaded = await d.uploadFile(file);
            fileId = uploaded.id;
            size = uploaded.size;
            mimeType = uploaded.mimeType;
            patchItem(item.id, { fileId, fileSize: size, mimeType });
          }
          const created = await getOrCreateDoc(item, {
            title,
            type: item.kind,
            fileId,
            fileSize: size,
            mimeType,
          });
          // Started before `finish` refreshes the list. The new row arrives
          // with no thumbnail yet, and its backfill must join this attempt
          // rather than download the original: the list reaches the same
          // module through a later `import()` (after a refetch, a render and
          // an intersection), whose continuation runs after this one's, so
          // the attempt is always registered first.
          if (item.kind !== "file") {
            d.publishThumbnail(created.id, file, item.kind);
          }
          // A markdown file stored here is one the note branch handed over.
          const keptAsFile =
            item.kind === "file" && classifyUploadKind(item.fileName) === "note";
          finish(
            item.id,
            created,
            keptAsFile ? transfersMessages().upload.noteKeptAsFile : undefined,
          );
        }
        break;
      } catch (err) {
        const backoff =
          attempt < MAX_RATE_RETRIES ? rateLimitBackoffMs(err, attempt) : null;
        if (backoff === null) throw err;
        attempt += 1;
        await d.sleep(backoff);
      }
    }
  } catch (err) {
    patchItem(item.id, {
      status: "error",
      reason: uploadFailureReason(err),
      // Clear any warning the same way retry() clears `reason`. Unreachable
      // today — `finish()` is the only writer of `warning` and a "done" item
      // never re-enters the worker — but `finish()` calls `settle()`, whose
      // host callback runs inside the try. If that ever threw, the throw
      // would unwind to here and patch an error over an item that had just
      // been given a warning, rendering the red reason and the amber warning
      // together with no Open link.
      warning: undefined,
    });
    settle(item.id);
  } finally {
    pump();
  }
}

function pump(): void {
  while (activeCount() < MAX_CONCURRENCY) {
    const id = nextPendingId();
    if (!id) return;
    const item = items.find((it) => it.id === id);
    if (!item) return;
    patchItem(id, { status: "parsing" }); // claim the slot before await
    void runItem(item);
  }
}

export function startUploads(
  onItemSettled?: (item: UploadItem) => void,
  deps?: Partial<UploadDeps>,
): void {
  onItemSettledCb = onItemSettled ?? onItemSettledCb;
  activeDeps = { ...defaultDeps, ...deps };
  pump();
}

/**
 * Whether `retry(id)` can actually re-run this item.
 *
 * The worker replays an item from its retained `File`, so a row without one
 * has nothing to replay: `retry` would move it back to `"pending"` and the
 * worker would dereference a `file` that is not there. Externally driven rows
 * (Miro) are the case that matters — re-running one would need the access
 * token, which is deliberately not kept anywhere after the request goes out.
 * The UI asks this rather than testing a kind, so any future externally driven
 * row is covered by construction.
 */
export function isRetryable(item: UploadItem): boolean {
  return item.file !== undefined;
}

export function retry(id: string): void {
  const item = items.find((it) => it.id === id);
  // Defensive, not decorative: the panel already hides the control, and this
  // makes a stray programmatic call a no-op instead of parking an
  // unprocessable row in "pending" forever.
  if (item && !isRetryable(item)) return;
  patchItem(id, { status: "pending", reason: undefined, done: 0, total: 0 });
  pump();
}
