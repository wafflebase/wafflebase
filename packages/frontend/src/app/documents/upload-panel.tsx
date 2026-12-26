import { useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RotateCw,
  X,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { isIosShell } from "@/lib/ios-shell";
import { useUploadQueue } from "./use-upload-queue";
import { useDownloadQueue } from "./use-download-queue";
import { formatFileSize } from "./file-meta";
import {
  retry,
  dismissItem,
  clearFinished,
  isRetryable,
  type UploadItem,
} from "./upload-queue";
import * as downloads from "./download-queue";
import type { DownloadItem } from "./download-queue";
import { transfersMessages } from "./transfers.messages";

function StatusCell({ item }: { item: UploadItem }) {
  const t = transfersMessages().panel;
  if (item.status === "done")
    return item.docPath ? (
      <Link to={item.docPath} className="text-xs text-primary hover:underline">
        {t.open}
      </Link>
    ) : (
      <CheckCircle2 className="h-4 w-4 text-primary" />
    );
  if (item.status === "error")
    // An item with nothing to replay from (an externally driven import, whose
    // credential is deliberately not kept) gets a plain failure marker. A
    // retry button that cannot possibly work is worse than none.
    return isRetryable(item) ? (
      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        onClick={() => retry(item.id)}
        title={item.reason}
        aria-label={t.retryUpload(item.fileName)}
      >
        <RotateCw className="h-3.5 w-3.5 text-destructive" />
      </Button>
    ) : (
      <AlertCircle
        className="h-4 w-4 text-destructive"
        aria-label={t.failedItem(item.fileName)}
      />
    );
  // `detail` wins when the driver supplied wording: an import's early stages
  // have a running count but no denominator, so the fraction alone would show
  // nothing at all and read as a hung row.
  const label =
    item.detail ??
    (item.total > 0 ? `${Math.min(item.done, item.total)}/${item.total}` : "");
  return (
    <span className="flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground">
      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
      {label}
    </span>
  );
}

/** Where a confirmed save landed: the iOS app saves into its Files folder. */
function savedLabel(item: DownloadItem): string {
  const t = transfersMessages().panel;
  if (!item.confirmed) return t.saved;
  return isIosShell() ? t.savedToFiles : t.savedToDownloads;
}

function DownloadStatusCell({ item }: { item: DownloadItem }) {
  const t = transfersMessages().panel;
  if (item.status === "done")
    return (
      <span
        className="flex items-center gap-1 whitespace-nowrap text-xs text-muted-foreground"
        title={item.zipName ? t.savedIn(item.zipName) : undefined}
      >
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" />
        {savedLabel(item)}
      </span>
    );
  if (item.status === "error")
    return (
      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        onClick={() => void downloads.retry(item.id)}
        title={item.reason}
        aria-label={t.retryDownload(item.fileName)}
      >
        <RotateCw className="h-3.5 w-3.5 text-destructive" />
      </Button>
    );
  return (
    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
  );
}

/**
 * Bytes so far, as a bar and a caption. With no `Content-Length` the total is
 * unknown, so the bar pulses at full width instead of claiming a fraction.
 */
function DownloadProgress({ item }: { item: DownloadItem }) {
  const known = item.total > 0;
  const pct = known ? Math.min(100, (item.loaded / item.total) * 100) : 100;
  const t = transfersMessages().panel;
  const caption =
    item.status === "pending"
      ? t.waiting
      : item.status === "saving"
        ? item.bundled
          ? t.waitingForRest
          : t.saving
        : known
          ? t.progress(formatFileSize(item.loaded), formatFileSize(item.total))
          : formatFileSize(item.loaded);
  return (
    <div className="mt-1">
      <div
        className="h-1 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={t.downloadingFile(item.fileName)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={known ? Math.round(pct) : undefined}
      >
        <div
          className={`h-full rounded-full bg-primary transition-[width] ${known ? "" : "animate-pulse"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">{caption}</p>
    </div>
  );
}

function DownloadRow({ item }: { item: DownloadItem }) {
  const finished = item.status === "done" || item.status === "error";
  return (
    <li className="px-3 py-1.5">
      <div className="flex items-center gap-2">
        <span className="flex-1 truncate text-sm" title={item.fileName}>
          {item.fileName}
        </span>
        <DownloadStatusCell item={item} />
        {finished && (
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={() => downloads.dismissItem(item.id)}
            aria-label={transfersMessages().panel.removeDownload(item.fileName)}
          >
            <X className="h-3.5 w-3.5 text-muted-foreground" />
          </Button>
        )}
      </div>
      {!finished && <DownloadProgress item={item} />}
      {item.status === "error" && item.reason && (
        <p className="mt-0.5 text-xs text-destructive">{item.reason}</p>
      )}
    </li>
  );
}

/** Header wording for the panel, covering whichever transfers it holds. */
function panelTitle(
  uploads: readonly UploadItem[],
  downloadItems: readonly DownloadItem[],
): string {
  // Intentionally includes "pending" (queued but not yet started), unlike
  // the store's activeCount() which counts only in-flight (parsing |
  // uploading) items — this header count is meant to read as "work left
  // in this batch", not strictly "currently running".
  const uploading = uploads.filter(
    (i) => i.status === "pending" || i.status === "parsing" || i.status === "uploading",
  ).length;
  const t = transfersMessages().panel;
  if (uploading > 0) return t.uploading(uploading);
  // The files in flight, not an ordinal: in a zipped batch the fetched ones
  // wait in "Saving…" for the rest, and "1 of 3" read as one file done.
  const active = downloadItems.filter(
    (i) => i.status === "pending" || i.status === "downloading" || i.status === "saving",
  );
  if (active.some((i) => i.status !== "saving"))
    return t.downloading(active.length);
  if (active.length > 0) return t.saving;
  if (downloadItems.length === 0) return t.uploads;
  return uploads.length === 0 ? t.downloads : t.both;
}

export function UploadPanel() {
  const items = useUploadQueue();
  const downloadItems = useDownloadQueue();
  const [collapsed, setCollapsed] = useState(false);
  if (items.length === 0 && downloadItems.length === 0) return null;
  const t = transfersMessages().panel;

  return (
    // Fixed to the viewport, so it steps in by the safe area itself (the
    // `#root` inset doesn't reach it), and capped at the screen width less
    // its 16px gutters so a narrow phone never clips it. It also clears the
    // phone's tab bar, or the keyboard, which hides that bar.
    <div className="fixed right-[calc(1rem+var(--safe-right))] bottom-[calc(1rem+var(--safe-bottom)+var(--keyboard-inset))] max-md:not-in-data-keyboard:bottom-[calc(1rem+var(--safe-bottom)+var(--tab-bar-height,0px))] z-50 w-80 max-w-[calc(100vw-2rem-var(--safe-left)-var(--safe-right))] rounded-lg border bg-background shadow-lg">
      <div className="flex items-center justify-between border-b px-3 py-2">
        <span className="text-sm font-medium">
          {panelTitle(items, downloadItems)}
        </span>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? t.expand : t.collapse}
          >
            {collapsed ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={() => {
              clearFinished();
              downloads.clearFinished();
            }}
            aria-label={t.clearFinished}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {!collapsed && (
        <ul className="max-h-72 overflow-y-auto py-1" aria-live="polite">
          {items.map((item) => (
            <li key={item.id} className="px-3 py-1.5">
              <div className="flex items-center gap-2">
                <span className="flex-1 truncate text-sm" title={item.fileName}>
                  {item.fileName}
                </span>
                <StatusCell item={item} />
                {(item.status === "done" || item.status === "error") && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    onClick={() => dismissItem(item.id)}
                    aria-label={t.removeUpload(item.fileName)}
                  >
                    <X className="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                )}
              </div>
              {item.status === "error" && item.reason && (
                // Render the failure reason as visible text, not just the
                // retry button's title tooltip, so it's available to keyboard
                // and screen-reader users. When the row cannot be retried in
                // place, say what the user has to do instead — otherwise the
                // absence of a retry control just reads as a missing feature.
                <p className="mt-0.5 text-xs text-destructive">
                  {isRetryable(item)
                    ? item.reason
                    : t.notRetryable(item.reason)}
                </p>
              )}
              {item.warning && (
                // The item succeeded — its document exists and the row keeps
                // its Open link — but it arrived qualified: rows past the CSV
                // budget were dropped, or a PPTX lost fidelity. The toast that
                // says so is transient, so a user who missed it would read the
                // bare Open link as unqualified success. Amber and a warning
                // triangle, not the destructive red a failure gets.
                //
                // Not gated on `status === "done"`: only `finish()` sets the
                // field today, and a producer that later sets it elsewhere
                // should not have it silently swallowed again.
                //
                // `text-warning`, not a raw amber stop with a `dark:` variant:
                // the per-theme split this needs (no single amber stop clears
                // 4.5:1 on both backgrounds — in fact no colour does) now lives
                // in the token, which is where the contrast derivation is
                // recorded — see `packages/core/src/tokens/semantic.ts`.
                <p className="mt-0.5 flex items-start gap-1 text-xs text-warning">
                  <AlertTriangle
                    className="mt-[0.15rem] h-3 w-3 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{item.warning}</span>
                </p>
              )}
            </li>
          ))}
          {downloadItems.map((item) => (
            <DownloadRow key={item.id} item={item} />
          ))}
        </ul>
      )}
    </div>
  );
}
