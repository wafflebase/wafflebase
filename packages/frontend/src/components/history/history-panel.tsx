import { IconX } from "@tabler/icons-react";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Loader2 } from "lucide-react";
import { isImeKeyEvent, matchesCombo } from "@wafflebase/core/keymap";

import { Button } from "@/components/ui/button";
import { SIDE_PANEL_CLASS } from "@/components/side-panel-layout";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Loader } from "@/components/loader";
import { userFacingError } from "@/api/http-error";

import { usePreviewLoadingId } from "./preview-loading";
import { restoreErrorMessage, useRestoreInProgress } from "./restore-lock";
import { useRevisionHistory } from "./use-revision-history";
import type { TimelineEntry } from "./group-revisions";
import type { RevisionMeta } from "./revision-meta";
import { intlLocale } from "@/lib/i18n/format";
import { historyMessages } from "./messages";

type Props = {
  userId: number;
  onClose: () => void;
  /**
   * Omitted when this document type has no preview surface. All five CRDT
   * types now pass one — docs was the last, blocked until
   * `@yorkie-js/sdk@0.7.19` made its snapshots parsable — so the disabled
   * branch below is currently unreachable from the app. It is kept because
   * it is the honest fallback for a type added without a preview: rather
   * than a dead click (`setPreviewRevisionId` writing to state nothing
   * reads), each row renders its Preview button disabled with a reason, so a
   * user can tell preview isn't available without clicking to find out.
   */
  onPreview?: (revisionId: string) => void;
  /**
   * Called after a successful restore. Forwarded to `useRevisionHistory`
   * verbatim — a restore replaces the whole document root, so the editor
   * that mounts this panel needs the chance to drop its undo stack and
   * caret. The panel is the only thing between the editor and the hook, so
   * without this prop the callback could never be supplied.
   */
  onRestored?: () => void;
  /**
   * Bump to make the panel re-read its list. The preview overlay owns its
   * own `useRevisionHistory` instance, so a restore started from the preview
   * refreshes *that* list and leaves this one stale — missing the "Before
   * restore" entry the restore just promised. Editors pass the same
   * `historyResetToken` they already bump in `onRestored`, which closes that
   * gap without a second hook instance or a shared store.
   */
  refreshKey?: number;
};

/** Formats a `TimelineDay.dayKey` ("YYYY-MM-DD") as a section heading. */
function formatDayHeading(dayKey: string): string {
  const [year, month, day] = dayKey.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString(intlLocale(), {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/**
 * Who made a version, as far as the panel can say: "By you", or — for a
 * version an OAuth app (e.g. Claude over MCP) made — "By you via Claude", or
 * "Via Claude" when it acted for someone else. Other people's versions made
 * in the editor stay unattributed, as before.
 */
function authorLine(
  meta: RevisionMeta,
  userId: number,
  t: ReturnType<typeof historyMessages>,
): string | undefined {
  const mine = meta.by === userId;
  if (meta.via) {
    return mine ? t.byYouVia(meta.via.clientName) : t.via(meta.via.clientName);
  }
  return mine ? t.byYou : undefined;
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString(intlLocale(), {
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Right-slot version history panel: a day-grouped timeline of Yorkie
 * revisions with "Name current version", and per-entry Preview / Restore.
 * Mirrors the container markup of `CommentSidePanel`, which occupies the
 * same slot in the other panels the document header opens.
 */
export function HistoryPanel({
  userId,
  onClose,
  onPreview,
  onRestored,
  refreshKey,
}: Props) {
  const {
    days,
    hasMore,
    isLoading,
    isLoadingMore,
    error,
    refresh,
    loadMore,
    nameCurrentVersion,
    restore,
  } = useRevisionHistory({ enabled: true, userId, onRestored });
  const t = historyMessages();

  const [label, setLabel] = useState("");
  const [isNaming, setIsNaming] = useState(false);
  const [pendingRestoreId, setPendingRestoreId] = useState<string | null>(null);
  const [isRestoringHere, setIsRestoringHere] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  // A restore is two RPCs — a safety revision, then the restore itself — and
  // two of those sequences can interleave. The loser's `restoreRevision`
  // lands last and the document ends up at a version the user did not pick,
  // with the second safety revision recording a state that was never
  // current. The ref is what actually refuses the second call: `isRestoring`
  // re-renders the disabled controls, but a handler captured before that
  // render would still read the stale `false`.
  const restoreInFlight = useRef(false);

  // The preview overlay can start a restore too, and this panel stays mounted
  // and clickable behind it (so a user can switch versions from the list), so
  // the ref above only covers restores that started *here*. `restore` itself
  // refuses the cross-surface case — see `restore-lock.ts` — and this is how
  // that refusal reaches these controls before a user can trigger it.
  const isRestoringElsewhere = useRestoreInProgress();
  const isRestoring = isRestoringHere || isRestoringElsewhere;

  // Which row the user clicked Preview on and is still waiting for. The
  // overlay beside this panel owns that fetch and is a sibling, not a child,
  // so it reports through a module store — see `preview-loading.ts`.
  const previewLoadingId = usePreviewLoadingId();

  // Skip the initial value: the hook already fetches on mount, and a second
  // request for the same list would just be waste.
  const seenRefreshKey = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey === seenRefreshKey.current) return;
    seenRefreshKey.current = refreshKey;
    void refresh();
  }, [refreshKey, refresh]);

  const handleNameSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = label.trim();
    if (!trimmed || isNaming) return;
    setIsNaming(true);
    setNameError(null);
    try {
      await nameCurrentVersion(trimmed);
      setLabel("");
    } catch (err) {
      // `createRevision` is the one revision RPC a deployment is told NOT to
      // register on the auth webhook (Yorkie calls it with `attributes:
      // null`, so registering it denies everyone) — but a deployment that
      // registered it anyway makes this reject for every user. Without a
      // catch the rejection was unhandled, the spinner cleared, the label
      // stayed in the box and the user was told nothing. Every other action
      // in this panel reports its failures; so does this one now.
      // The rejection is a Yorkie RPC error ("[permission_denied] …"), which
      // is developer text — `userFacingError` yields the sentence below.
      setNameError(
        userFacingError(err, historyMessages().nameFailed),
      );
    } finally {
      setIsNaming(false);
    }
  };

  const handleLoadMore = async () => {
    setLoadMoreError(null);
    try {
      await loadMore();
    } catch (err) {
      // The pages already on screen stay: only the attempt to extend them
      // failed, and the hook deliberately leaves the timeline alone so this
      // cannot be mistaken for "the history is gone".
      setLoadMoreError(
        userFacingError(err, historyMessages().loadOlderFailed),
      );
    }
  };

  const confirmRestore = async () => {
    if (!pendingRestoreId || restoreInFlight.current) return;
    const id = pendingRestoreId;
    restoreInFlight.current = true;
    setIsRestoringHere(true);
    setPendingRestoreId(null);
    setRestoreError(null);
    try {
      await restore(id);
    } catch (err) {
      // A restore that failed and said nothing is the worst outcome this
      // feature can produce: the user believes their document was rolled
      // back. Report it the same way the list reports a failed load.
      setRestoreError(restoreErrorMessage(err));
    } finally {
      restoreInFlight.current = false;
      setIsRestoringHere(false);
    }
  };

  // Keys while focus is inside the panel. Escape closes it (an open preview
  // closes first — its window-level listener swallows that press — and the
  // restore dialog consumes its own). ↑/↓ on a row's button move to the same
  // button on the previous/next revision, so the list reads as one control.
  const handlePanelKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented || isImeKeyEvent(e.nativeEvent)) return;
    if (matchesCombo(e, { key: "Escape" })) {
      e.preventDefault();
      onClose();
      return;
    }
    const up = matchesCombo(e, { key: "ArrowUp" });
    if (!up && !matchesCombo(e, { key: "ArrowDown" })) return;
    const target = e.target as HTMLElement;
    const row = target.closest<HTMLElement>("[data-revision-row]");
    if (!row || target.tagName !== "BUTTON") return;
    const rows = Array.from(
      e.currentTarget.querySelectorAll<HTMLElement>("[data-revision-row]"),
    );
    const next = rows[rows.indexOf(row) + (up ? -1 : 1)];
    if (!next) return;
    const column = Array.from(row.querySelectorAll("button")).indexOf(
      target as HTMLButtonElement,
    );
    const buttons = Array.from(next.querySelectorAll("button"));
    const dest =
      buttons.slice(column).find((b) => !b.disabled) ??
      buttons.find((b) => !b.disabled);
    if (!dest) return;
    e.preventDefault();
    dest.focus();
  };

  return (
    // A docked column on desktop, a bottom sheet on a phone; see
    // `SIDE_PANEL_CLASS`.
    <aside
      className={SIDE_PANEL_CLASS}
      aria-label={t.title}
      onKeyDown={handlePanelKeyDown}
    >
      <header className="flex items-center justify-between border-b px-4 py-3">
        <span className="text-sm font-semibold">{t.title}</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 w-6 p-0"
          onClick={onClose}
          aria-label={t.close}
        >
          <IconX size={16} aria-hidden="true" />
        </Button>
      </header>

      <form
        onSubmit={(e) => {
          void handleNameSubmit(e);
        }}
        className="flex gap-2 border-b px-4 py-3"
      >
        <Input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={t.nameCurrent}
          aria-label={t.nameCurrent}
          disabled={isNaming}
        />
        <Button type="submit" size="sm" disabled={isNaming || !label.trim()}>
          {t.save}
        </Button>
      </form>

      {nameError && (
        <p
          role="alert"
          className="border-b bg-destructive/10 px-4 py-2 text-sm text-destructive"
        >
          {nameError}
        </p>
      )}

      {restoreError && (
        <p
          role="alert"
          className="border-b bg-destructive/10 px-4 py-2 text-sm text-destructive"
        >
          {restoreError}
        </p>
      )}

      <ScrollArea className="flex-1">
        {error && (
          <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
            <p role="alert" className="text-sm text-destructive">
              {t.loadFailed}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void refresh();
              }}
            >
              {t.tryAgain}
            </Button>
          </div>
        )}

        {!error && isLoading && <Loader />}

        {!error && !isLoading && days.length === 0 && (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            {t.empty}
          </p>
        )}

        {!error &&
          !isLoading &&
          days.map((day) => (
            <section key={day.dayKey} className="border-b last:border-0">
              <h3 className="px-4 pt-3 text-xs font-medium text-muted-foreground">
                {formatDayHeading(day.dayKey)}
              </h3>
              <ul>
                {day.entries.map((entry) => (
                  <HistoryEntryRow
                    key={entry.id}
                    entry={entry}
                    userId={userId}
                    onPreview={onPreview}
                    isPreviewLoading={previewLoadingId === entry.id}
                    isRestoring={isRestoring}
                    onRestoreRequested={() => setPendingRestoreId(entry.id)}
                  />
                ))}
              </ul>
            </section>
          ))}

        {!error && !isLoading && hasMore && (
          <div className="flex flex-col gap-2 px-4 py-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 w-full text-xs"
              disabled={isLoadingMore}
              onClick={() => {
                void handleLoadMore();
              }}
            >
              {isLoadingMore ? t.loading : t.loadOlder}
            </Button>
            {loadMoreError && (
              <p role="alert" className="text-xs text-destructive">
                {loadMoreError}
              </p>
            )}
          </div>
        )}
      </ScrollArea>

      <AlertDialog
        open={pendingRestoreId !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRestoreId(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.confirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>{t.confirmDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
            <AlertDialogAction
              disabled={isRestoring}
              onClick={() => {
                void confirmRestore();
              }}
            >
              {t.restoreThis}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </aside>
  );
}

function HistoryEntryRow({
  entry,
  userId,
  onPreview,
  isPreviewLoading,
  isRestoring,
  onRestoreRequested,
}: {
  entry: TimelineEntry;
  userId: number;
  onPreview?: (revisionId: string) => void;
  /**
   * True while *this* row's snapshot is being fetched for the preview
   * overlay. Scoped to the one row on purpose: the other rows stay clickable
   * so a user who picked the wrong version can switch mid-load.
   */
  isPreviewLoading: boolean;
  /** True while any row's restore is in flight; every row is disabled then. */
  isRestoring: boolean;
  onRestoreRequested: () => void;
}) {
  const isAutomatic = entry.meta.kind === "automatic";
  const t = historyMessages();
  const author = isAutomatic ? undefined : authorLine(entry.meta, userId, t);
  let previewTitle: string | undefined;
  if (!onPreview) previewTitle = t.previewUnavailable;
  else if (isPreviewLoading) previewTitle = t.loadingVersion;

  return (
    <li
      data-revision-row=""
      aria-busy={isPreviewLoading || undefined}
      className="flex flex-col gap-1 border-b px-4 py-3 last:border-0"
    >
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium">
          {isAutomatic ? t.automatic : entry.label}
        </span>
        <time className="text-xs text-muted-foreground">
          {formatTime(entry.createdAt)}
        </time>
      </div>
      {author && (
        <span className="text-2xs text-muted-foreground">{author}</span>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 text-xs"
          disabled={!onPreview || isPreviewLoading}
          title={previewTitle}
          aria-label={onPreview ? undefined : t.previewUnavailableLabel}
          onClick={onPreview ? () => onPreview(entry.id) : undefined}
        >
          {isPreviewLoading && (
            // `size-3`, not `h-3 w-3`: `buttonVariants` forces `size-4` on
            // any descendant svg whose class does not already match
            // `[class*='size-']`, and that compound selector outruns a bare
            // `h-3 w-3`.
            <Loader2 aria-hidden="true" className="size-3 animate-spin" />
          )}
          {t.preview}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 text-xs"
          disabled={isRestoring}
          title={isRestoring ? t.restoreInProgress : undefined}
          onClick={onRestoreRequested}
        >
          {t.restore}
        </Button>
      </div>
    </li>
  );
}
