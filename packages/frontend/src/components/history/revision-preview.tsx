import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { isImeKeyEvent } from '@wafflebase/core/keymap';
import { useRevisions, type RevisionSummary } from '@yorkie-js/react';
import {
  initialize as initializeSheet,
  MemStore,
  type SpreadsheetDocument,
} from '@wafflebase/sheets';
import {
  deckSlideHeight,
  initializeEditor,
  MemSlidesStore,
  SLIDE_WIDTH,
  type SlidesDocument,
  type SlidesEditor,
  type Viewport,
} from '@wafflebase/slides';
import {
  initialize as initializeNote,
  MemNoteStore,
} from '@wafflebase/notes';
import {
  initialize as initializeDocs,
  MemDocStore,
  type Document as DocsDocument,
} from '@wafflebase/docs';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useTheme } from '@/components/theme-provider';
import { attachDocsPreviewZoom } from '@/app/docs/docs-zoom';
import { ensureDeckFonts } from '@/app/slides/deck-fonts';
import '@/app/spreadsheet/sheet-fonts';

import {
  parseBoardSnapshot,
  parseDocsSnapshot,
  parseNoteSnapshot,
  parseSheetSnapshot,
  parseSlidesSnapshot,
} from './snapshot-adapters';
import { boardPreviewViewport } from './board-preview-viewport';
import { firstWorksheetTabId } from './first-worksheet-tab';
import { setPreviewLoadingId } from './preview-loading';
import { readRevisionMeta } from './revision-meta';
import { restoreErrorMessage, useRestoreInProgress } from './restore-lock';
import { useRevisionHistory } from './use-revision-history';
import { intlLocale } from '@/lib/i18n/format';
import { historyMessages } from './messages';

export type RevisionPreviewType =
  | 'sheet'
  | 'slides'
  | 'board'
  | 'note'
  | 'doc';

type Props = {
  revisionId: string;
  type: RevisionPreviewType;
  onRestore: () => void;
  onBack: () => void;
  /** Rendered in the banner when a restore started from here failed. */
  restoreError?: string | null;
  /** Disables the Restore button while one is already in flight. */
  isRestoring?: boolean;
};

/**
 * The parsed content, tagged by which adapter produced it. `slides` and
 * `board` end up in the same shape — the board adapter builds one via
 * `boardToSlidesDocument`, from a wire format that is *not* a
 * `SlidesDocument` (see `snapshot-adapters.ts`) — but are kept as distinct
 * tags so the mount effect below can pass `suppressSlideChrome`/a full-plane
 * `viewport` for board without the sheet/note branches needing to know that
 * distinction exists.
 */
type ParsedContent =
  | { kind: 'sheet'; doc: SpreadsheetDocument }
  | { kind: 'slides'; doc: SlidesDocument }
  | { kind: 'board'; doc: SlidesDocument }
  | { kind: 'note'; text: string }
  | { kind: 'doc'; doc: DocsDocument };

function parseByType(type: RevisionPreviewType, snapshot: string): ParsedContent {
  switch (type) {
    case 'sheet':
      return { kind: 'sheet', doc: parseSheetSnapshot(snapshot) };
    case 'slides':
      return { kind: 'slides', doc: parseSlidesSnapshot(snapshot) };
    case 'board':
      return { kind: 'board', doc: parseBoardSnapshot(snapshot) };
    case 'note':
      return { kind: 'note', text: parseNoteSnapshot(snapshot) };
    case 'doc':
      return { kind: 'doc', doc: parseDocsSnapshot(snapshot) };
  }
}

/**
 * The one way a preview is allowed to show nothing.
 *
 * Every canvas mount below used to swallow its failure into `console.error`
 * and leave an empty container behind, which is how the YSON-wrapper bug
 * reached a user as a silent black rectangle rather than as an error. A blank
 * render is a lie about the user's data — the same rule the
 * unreadable-snapshot branch already follows — so a mount that throws says so,
 * in the same `role="alert"` treatment. The engine's own message is developer
 * text, so it goes to the console at each mount site rather than on screen.
 *
 * It renders as an opaque overlay *above* the still-mounted container rather
 * than in place of it. Replacing the container would tear out the `ref` the
 * mount effect targets, and the effect only re-runs when its deps change — so
 * paging to another revision after one failure would find no container to
 * mount into and stay stuck on the error for a document that reads fine.
 */
function MountErrorOverlay({
  what,
}: {
  what: keyof ReturnType<typeof historyMessages>["preview_"]["mountFailed"];
}) {
  return (
    <div
      role="alert"
      className="absolute inset-0 z-10 flex items-center justify-center bg-background p-6 text-center text-sm text-destructive"
    >
      {historyMessages().preview_.mountFailed[what]}
    </div>
  );
}

/**
 * Stands in for the document while its snapshot is being fetched.
 *
 * Deliberately generic rather than per-type: the five engines paint a grid, a
 * deck, an unbounded plane, a page and prose, and a skeleton that guessed
 * wrong would be a worse lie than one that guesses nothing. Its job is only
 * to say "content is coming here" — the banner above it is what actually
 * announces the load, which is why this carries `aria-hidden` and adds
 * nothing for a screen reader to read out.
 */
function PreviewSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex h-full w-full flex-col gap-3 p-6"
      data-testid="revision-preview-skeleton"
    >
      <Skeleton className="h-6 w-1/3" />
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="min-h-0 flex-1 w-full" />
    </div>
  );
}

function formatRevisionTime(date: Date): string {
  return date.toLocaleString(intlLocale(), {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Read-only preview of one past revision, rendered as a banner over the
 * document's own viewer rather than a modal: four of the five engines are
 * Canvas-based, and a Canvas mounted inside a dialog loses the scroll, zoom
 * and pan the live viewer already implements.
 *
 * All five document types are supported. Docs was the last to arrive: its
 * snapshot was unparsable until `@yorkie-js/sdk@0.7.19` rewrote
 * `preprocessYSON` as a string-aware scanner — see `snapshot-adapters.ts`.
 */
export function RevisionPreview({
  revisionId,
  type,
  onRestore,
  onBack,
  restoreError,
  isRestoring = false,
}: Props) {
  const { getRevision } = useRevisions();
  const [meta, setMeta] = useState<{ createdAt: Date; title: string } | null>(null);
  const [content, setContent] = useState<ParsedContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Which slide of a previewed deck is shown. Lives here rather than in
  // `SlidesPreview` because the control that moves it is in the banner, and
  // the banner is this component. Reset whenever the content changes, so
  // switching to a shorter revision cannot leave the index past its end.
  const [slideIndex, setSlideIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const slideCount = content?.kind === 'slides' ? content.doc.slides.length : 0;
  // The fetch is in flight. Keyed on `error` as well as `meta` so a
  // `getRevision` that rejects — which sets `error` and never sets `meta` —
  // leaves the banner reporting the failure rather than spinning forever.
  const isLoading = !meta && !error;
  // The fetch itself failed, so no revision ever arrived. Distinct from the
  // *parse* failure above, which sets `error` with `meta` already in hand:
  // there the version exists and was identified in the banner, here there is
  // nothing but the error. `meta` is therefore the honest test for "a
  // revision was actually fetched".
  const loadFailed = !meta && error !== null;

  // The overlay is a sibling of the live editor, which stays mounted and
  // fully wired, and both engines bind their primary keyboard handler on
  // `document` — `worksheet.ts`'s `addEventListener(document, 'keydown', …)`
  // (whose `isExternalInput` guard passes `document.body` and a focused
  // `<button>` straight through) and `editor.ts`'s `on(document, 'keydown',
  // …)` (whose undo/redo rules have no editable-target guard at all). With a
  // preview open and nothing suppressing them, `Cmd+Z` undoes a real change
  // in the live document and syncs it to peers, and `Delete` deletes the
  // still-selected live element.
  //
  // The listener therefore sits on `window` in the **capture** phase, which
  // is the one position that runs before every `document` listener no matter
  // what order they were registered in (the live view mounts first, so
  // registration order is not ours to win). Stopping propagation there never
  // reaches the engines — and does not suppress default actions, so the
  // overlay's own buttons still activate on Enter/Space and Tab still moves
  // focus.
  //
  // `Escape` is the deliberate exception: it closes this preview — the
  // innermost surface — and is swallowed so the history panel beside it does
  // not close on the same press. An Escape aimed at a dialog or menu (the
  // panel's restore confirmation, a dropdown) is left alone for that layer to
  // dismiss, as is one that cancels an IME composition. Escape is
  // non-destructive in both engines, so not suppressing those is safe.
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });

    const suppress = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.type !== 'keydown' || isImeKeyEvent(e)) return;
        const target = e.target as Element | null;
        if (target?.closest?.('[role="dialog"], [role="alertdialog"], [role="menu"]')) {
          return;
        }
        e.stopPropagation();
        e.preventDefault();
        onBackRef.current();
        return;
      }
      e.stopPropagation();
    };
    window.addEventListener('keydown', suppress, true);
    window.addEventListener('keyup', suppress, true);
    return () => {
      window.removeEventListener('keydown', suppress, true);
      window.removeEventListener('keyup', suppress, true);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setMeta(null);
    setContent(null);
    setError(null);
    setSlideIndex(0);
    // Published for the `HistoryPanel` beside this overlay, which is where
    // the user clicked but has no other way to learn that the fetch is still
    // running — see `preview-loading.ts`.
    setPreviewLoadingId(revisionId);

    getRevision(revisionId)
      .then((revision: RevisionSummary) => {
        if (cancelled) return;
        const revMeta = readRevisionMeta(revision);
        setMeta({
          createdAt: revision.createdAt,
          title:
            revMeta.kind === 'automatic'
              ? historyMessages().automaticVersion
              : revision.label,
        });
        try {
          setContent(parseByType(type, revision.snapshot));
        } catch (err) {
          // A snapshot this build cannot parse must say so — rendering an
          // empty document would read as "this version was blank," which
          // is a lie about the user's data.
          // The parser's message is developer text. The restore runs
          // server-side and does not need our parser, so it stays possible.
          console.error('Failed to parse the revision snapshot', err);
          setError(historyMessages().preview_.parseFailed);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Failed to load the revision', err);
        setError(historyMessages().preview_.fetchFailed);
      })
      .finally(() => {
        // Not when `cancelled`: the cleanup below has already cleared it and
        // the next effect run may have published its own id by now.
        if (!cancelled) setPreviewLoadingId(null);
      });

    return () => {
      cancelled = true;
      setPreviewLoadingId(null);
    };
  }, [getRevision, revisionId, type]);

  return (
    <div
      ref={rootRef}
      // Focused on mount so the first keystroke after opening a preview
      // lands here rather than on whatever the live editor left focused.
      tabIndex={-1}
      aria-label={historyMessages().preview_.region}
      className="absolute inset-0 z-20 flex flex-col bg-background outline-none"
    >
      {/* Unconditional, where this was once gated on `meta`. A snapshot
          grows with the document, so on the documents history matters most
          for, the gate meant seconds of blank `bg-background` with no
          spinner and — worse — no "Back to current version", which is the
          only exit a preview has. See issue #1093. */}
      <div
        role="status"
        aria-busy={isLoading || undefined}
        className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted px-4 py-2 text-sm"
      >
        <span className="flex min-w-0 items-center gap-2">
          {meta ? (
            historyMessages().preview_.viewing(
              meta.title,
              formatRevisionTime(meta.createdAt),
            )
          ) : isLoading ? (
            <>
              <Loader2
                aria-hidden="true"
                className="h-4 w-4 animate-spin text-muted-foreground"
              />
              {historyMessages().loadingVersion}
            </>
          ) : loadFailed ? (
            // Without this the banner is an empty bar on the one path where
            // it has the most to say: the fetch failed, so there is no
            // version title or time to show, and a silent banner over an
            // error body reads as a UI that lost track of itself.
            historyMessages().preview_.notLoaded
          ) : null}
        </span>
        {/* Wraps: on a phone the two buttons alone are ~340px, and with the
            slide pager they would run past the banner's edge. */}
        <div className="flex flex-wrap items-center gap-2">
          {slideCount > 1 && (
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={historyMessages().preview_.previousSlide}
                disabled={slideIndex === 0}
                onClick={() => setSlideIndex((i) => Math.max(0, i - 1))}
              >
                ‹
              </Button>
              <span
                className="min-w-14 text-center tabular-nums text-muted-foreground"
                aria-label={historyMessages().preview_.slidePosition}
              >
                {slideIndex + 1} / {slideCount}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={historyMessages().preview_.nextSlide}
                disabled={slideIndex >= slideCount - 1}
                onClick={() =>
                  setSlideIndex((i) => Math.min(slideCount - 1, i + 1))
                }
              >
                ›
              </Button>
            </div>
          )}
          <Button type="button" variant="outline" size="sm" onClick={onBack}>
            {historyMessages().preview_.back}
          </Button>
          {/* Gated on `meta` — "a revision actually came back" — not on the
              spinner. While the fetch is in flight there is nothing to
              restore *to* yet, and a fetch that *failed* is the same
              absence: the preview is the confirmation here (there is no
              second confirm dialog), so restoring a version the user was
              never shown would be a blind write to their document.

              A snapshot that arrived but this build cannot parse keeps it
              enabled, as it always did: the version was identified in the
              banner, and the restore is performed server-side and does not
              depend on our parser. */}
          <Button
            type="button"
            size="sm"
            onClick={onRestore}
            disabled={isRestoring || !meta}
          >
            {isRestoring ? historyMessages().restoring : historyMessages().restoreThis}
          </Button>
        </div>
      </div>
      {restoreError && (
        <p
          role="alert"
          className="border-b bg-destructive/10 px-4 py-2 text-sm text-destructive"
        >
          {restoreError}
        </p>
      )}
      {content?.kind === 'sheet' && (
        <p className="border-b bg-muted/50 px-4 py-1 text-xs text-muted-foreground">
          {historyMessages().preview_.chartsHidden}
        </p>
      )}
      <div className="relative min-h-0 flex-1">
        {isLoading && <PreviewSkeleton />}
        {error && (
          <div
            role="alert"
            className="flex h-full items-center justify-center p-6 text-center text-sm text-destructive"
          >
            {error}
          </div>
        )}
        {!error && content?.kind === 'sheet' && <SheetPreview doc={content.doc} />}
        {!error && content?.kind === 'slides' && (
          <SlidesPreview doc={content.doc} slideIndex={slideIndex} />
        )}
        {!error && content?.kind === 'board' && <SlidesPreview doc={content.doc} board />}
        {!error && content?.kind === 'note' && <NotePreview text={content.text} />}
        {!error && content?.kind === 'doc' && <DocsPreview doc={content.doc} />}
      </div>
    </div>
  );
}

/**
 * Wires `RevisionPreview`'s "Restore this version" button to an actual
 * restore, without every call site duplicating that plumbing. Only
 * instantiated while a preview is open (the five editors render this
 * conditionally on `previewRevisionId`), so `useRevisions()` — and the
 * network calls it can trigger — is never reached by a mount that never
 * opens version history at all.
 *
 * `useRevisionHistory({ enabled: false })` skips its own `listRevisions`
 * fetch (the `HistoryPanel` already open elsewhere owns that list); this
 * instance exists only for `restore`. Mirrors Google Docs: the preview
 * *is* the confirmation, so restoring from it performs the restore
 * directly rather than opening a second confirm dialog like the panel's
 * list-row Restore does.
 *
 * The preview closes only once the restore has actually succeeded. Closing
 * first and firing the restore into the void (what this did originally) left
 * a failed restore with nowhere to report itself — on a feature whose whole
 * job is getting data back, that is the one failure that must not be silent.
 */
export function RevisionPreviewOverlay({
  revisionId,
  type,
  userId,
  onClose,
  onRestored,
}: {
  revisionId: string;
  type: RevisionPreviewType;
  userId: number;
  onClose: () => void;
  /** Forwarded to `useRevisionHistory` — see `HistoryPanel`'s own prop of the same name. */
  onRestored?: () => void;
}) {
  const { restore } = useRevisionHistory({ enabled: false, userId, onRestored });
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [isRestoringHere, setIsRestoringHere] = useState(false);
  // The `HistoryPanel` stays mounted and clickable behind this overlay, so a
  // restore can already be running when the banner's button is pressed. That
  // one is refused inside `restore` (see `restore-lock.ts`); this only makes
  // the button reflect it first.
  const isRestoringElsewhere = useRestoreInProgress();
  const isRestoring = isRestoringHere || isRestoringElsewhere;

  const handleRestore = async () => {
    if (isRestoring) return;
    setIsRestoringHere(true);
    setRestoreError(null);
    try {
      await restore(revisionId);
      onClose();
    } catch (err) {
      setRestoreError(restoreErrorMessage(err));
    } finally {
      setIsRestoringHere(false);
    }
  };

  return (
    <RevisionPreview
      revisionId={revisionId}
      type={type}
      onBack={onClose}
      onRestore={() => {
        void handleRestore();
      }}
      restoreError={restoreError}
      isRestoring={isRestoring}
    />
  );
}

/**
 * Mounts `@wafflebase/sheets`'s own Canvas engine directly (not the
 * frontend's `SheetView`, which is hard-wired to a live Yorkie doc via
 * `YorkieStore`) over a `MemStore` hydrated from the revision's first tab —
 * `MemStore.load` (Task 10) replaces a store's whole worksheet in one call.
 *
 * A revision preview shows only the first tab. `RevisionPreview` has no
 * tab-selection prop (the panel that opens it is document-level, not
 * tab-scoped), so a multi-tab workbook's other tabs aren't previewable yet.
 *
 * Untestable past the mount attempt itself in this repo's test environment:
 * jsdom has no working Canvas 2D context (`HTMLCanvasElement.getContext`
 * returns `null`), so `Worksheet`'s render pipeline throws once it actually
 * paints — no test anywhere in `@wafflebase/sheets`/`@wafflebase/slides`/
 * `@wafflebase/notes` mounts its own canvas engine for the same reason. This
 * mount was verified by source reading against `sheet-view.tsx`'s
 * established `initialize()` usage instead.
 */
function SheetPreview({ doc }: { doc: SpreadsheetDocument }) {
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const tabId = useMemo(() => firstWorksheetTabId(doc), [doc]);
  const [mountError, setMountError] = useState<unknown>(null);

  useEffect(() => {
    const container = containerRef.current;
    const worksheet = tabId ? doc.sheets?.[tabId] : undefined;
    if (!container || !worksheet) return;

    let cancelled = false;
    let sheet: Awaited<ReturnType<typeof initializeSheet>> | undefined;
    setMountError(null);

    const fail = (err: unknown) => {
      console.error('Failed to mount the sheet preview', err);
      if (!cancelled) setMountError(err);
    };

    // The engine gets a host element belonging to *this* effect run, never
    // `container` itself. `Worksheet.cleanup()` ends with
    // `this.container.innerHTML = ''`
    // (`packages/sheets/src/view/worksheet.ts`), and `initializeSheet` is
    // async — so a cleanup that runs while the first mount is still in
    // flight cannot cancel it, only tear it down later, and pointed at a
    // shared container that teardown empties the *next* mount's DOM too.
    //
    // React StrictMode performs exactly that sequence on every dev mount
    // (effect → cleanup → effect), which is what left the sheet preview
    // permanently blank: the surviving `Spreadsheet` went on painting into
    // a canvas no longer in the document, and its own `ResizeObserver`
    // watched a detached element, so no amount of resizing brought it back.
    // Outside StrictMode the same race is reachable whenever a dep changes
    // — paging to another revision, or toggling the theme — while a mount
    // is still resolving.
    //
    // Mirrors what `SlidesPreview` below already does with `slideWrap`.
    const host = document.createElement('div');
    host.style.width = '100%';
    host.style.height = '100%';
    container.appendChild(host);

    try {
      const store = new MemStore();
      store.load(worksheet);
      initializeSheet(host, {
        theme: resolvedTheme,
        store,
        readOnly: true,
      })
        .then((s) => {
          if (cancelled) {
            s.cleanup();
            return;
          }
          sheet = s;
        })
        .catch(fail);
    } catch (err) {
      fail(err);
    }

    return () => {
      cancelled = true;
      sheet?.cleanup();
      host.remove();
    };
  }, [doc, tabId, resolvedTheme]);

  if (!tabId) {
    // Same rule as the unreadable-snapshot branch above: say what happened
    // rather than render nothing, which a user would read as a blank version.
    return (
      <p
        role="alert"
        className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground"
      >
        {historyMessages().preview_.noSheet}
      </p>
    );
  }

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />
      {mountError !== null && (
        <MountErrorOverlay what="grid" />
      )}
    </div>
  );
}

/**
 * Mounts `@wafflebase/slides`'s own Canvas editor (`initializeEditor`, the
 * same engine `SlidesView`/`BoardView` embed) read-only over a
 * `MemSlidesStore` hydrated from the parsed snapshot — the store's
 * constructor takes the whole document directly, so no separate `.load()`
 * step is needed (unlike the sheet's `MemStore`).
 *
 * `readOnly: true` disables every pointer/keyboard binding on the editor
 * (see `SlidesEditorOptions.readOnly`'s own doc comment), so this mount
 * needs no interaction wiring — only sizing. That is also why navigation
 * has to be supplied from outside: a deck is driven by `slideIndex` from
 * the banner (`setCurrentSlide` below), and a board opens framed on its own
 * content (`boardPreviewViewport`) because a read-only mount has no
 * wheel-pan, drag-pan or minimap to hunt with. `board` otherwise reuses the
 * same editor with a full-plane `viewport` and `suppressSlideChrome`,
 * matching how `board-view.tsx` mounts it.
 */
function SlidesPreview({
  doc,
  board = false,
  slideIndex = 0,
}: {
  doc: SlidesDocument;
  board?: boolean;
  /**
   * Which slide the banner's prev/next control is on. Ignored for `board`,
   * which is one synthetic slide by construction.
   */
  slideIndex?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<SlidesEditor | null>(null);
  const [mountError, setMountError] = useState<unknown>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    setMountError(null);

    let editor: SlidesEditor | undefined;
    let fonts: ReturnType<typeof ensureDeckFonts> | undefined;
    let resizeObserver: ResizeObserver | undefined;
    const slideWrap = document.createElement('div');
    slideWrap.style.position = 'relative';

    try {
      const dpr = window.devicePixelRatio || 1;
      const canvas = document.createElement('canvas');
      canvas.style.position = 'absolute';
      canvas.style.left = '0';
      canvas.style.top = '0';
      canvas.style.display = 'block';

      const overlay = document.createElement('div');
      overlay.style.position = 'absolute';
      overlay.style.left = '0';
      overlay.style.top = '0';
      overlay.style.pointerEvents = 'none';

      slideWrap.appendChild(canvas);
      slideWrap.appendChild(overlay);
      container.appendChild(slideWrap);

      const store = new MemSlidesStore(doc);
      fonts = ensureDeckFonts(doc.meta);

      const sizeTo = (w: number, h: number) => {
        canvas.width = Math.max(1, Math.round(w * dpr));
        canvas.height = Math.max(1, Math.round(h * dpr));
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        overlay.style.width = `${w}px`;
        overlay.style.height = `${h}px`;
        slideWrap.style.width = `${w}px`;
        slideWrap.style.height = `${h}px`;
      };

      const fitInside = (availW: number, availH: number, aspect: number) => {
        let w = availW;
        let h = w / aspect;
        if (h > availH) {
          h = availH;
          w = h * aspect;
        }
        return { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
      };

      const mountOrResize = () => {
        const rect = container.getBoundingClientRect();
        const availW = Math.max(1, Math.round(rect.width));
        const availH = Math.max(1, Math.round(rect.height));

        if (board) {
          sizeTo(availW, availH);
          // Re-framed on every resize, not just at mount: a `readOnly`
          // board preview has no pan of its own to preserve, so there is
          // nothing a refit could yank out from under the user — which is
          // why this needs no equivalent of `board-view.tsx`'s one-shot
          // `FitLatch`.
          const viewport: Viewport = boardPreviewViewport(doc, {
            w: availW,
            h: availH,
          });
          if (!editor) {
            editor = initializeEditor({
              canvas,
              overlay,
              store,
              hostWidth: availW,
              hostHeight: availH,
              dpr,
              viewport,
              cull: true,
              suppressSlideChrome: true,
              readOnly: true,
            });
          } else {
            editor.setHostSize(availW, availH);
            editor.setViewport(viewport);
          }
        } else {
          const aspect = SLIDE_WIDTH / deckSlideHeight(store.readMeta());
          const fit = fitInside(availW, availH, aspect);
          sizeTo(fit.w, fit.h);
          if (!editor) {
            editor = initializeEditor({
              canvas,
              overlay,
              store,
              hostWidth: fit.w,
              hostHeight: fit.h,
              dpr,
              readOnly: true,
            });
          } else {
            editor.setHostSize(fit.w, fit.h);
          }
        }

        // Unconditional, on both the mount and the resize path, because
        // every path above has just run `sizeTo` — and assigning
        // `canvas.width`/`canvas.height` resets the bitmap even when the
        // value is identical. `setHostSize` early-returns on an unchanged
        // size (`editor.ts`), so a resize that measures the same box would
        // otherwise clear the canvas and repaint nothing.
        //
        // That is exactly what the `ResizeObserver` below delivers on its
        // *initial* observation, one frame after the mount: the preview
        // came up blank and only appeared once the user physically resized
        // the window. `SlidesView` never hit this because its scroll host
        // drives a refit with a genuinely different size right after mount.
        //
        // `markDirty()` before `render()` is what the editor documents for
        // a repaint driven from outside its own interaction handlers —
        // without it `render()` no-ops, the renderer's dirty flag having
        // been reset after the last successful paint.
        editor.markDirty();
        editor.render();
      };

      mountOrResize();
      editorRef.current = editor ?? null;
      // A resize that throws is as blank a failure as a mount that does, and
      // the observer fires outside this `try` — so it reports through the
      // same channel rather than into an unhandled rejection.
      resizeObserver = new ResizeObserver(() => {
        try {
          mountOrResize();
        } catch (err) {
          console.error('Failed to mount the slides preview', err);
          setMountError(err);
        }
      });
      resizeObserver.observe(container);
    } catch (err) {
      console.error('Failed to mount the slides preview', err);
      setMountError(err);
    }

    return () => {
      editorRef.current = null;
      resizeObserver?.disconnect();
      // `SlidesEditorImpl`'s constructor unconditionally attaches a global
      // `document.fonts` `loadingdone` listener (even for a readOnly
      // mount), removed only inside `detach()`. Without this call, every
      // slides/board preview opened in a session leaks that listener plus
      // the editor, canvas and store it closes over — and the listener
      // keeps firing `render()` against a canvas already removed from the
      // DOM by `slideWrap.remove()` below.
      editor?.detach();
      fonts?.release();
      slideWrap.remove();
    };
  }, [doc, board]);

  // Drive the mounted editor from the banner's prev/next control. The
  // editor renders exactly one slide and `readOnly: true` skips
  // `attachInteractions()`, so without this a 30-slide deck previewed as
  // slide 1 and nothing — not the arrow keys, not a thumbnail rail (which
  // lives in `SlidesView`, hidden behind the overlay) — could reach the
  // other 29.
  useEffect(() => {
    if (board) return;
    const id = doc.slides[slideIndex]?.id;
    if (id) editorRef.current?.setCurrentSlide(id);
  }, [doc, board, slideIndex]);

  return (
    <div className="relative h-full w-full">
      <div
        ref={containerRef}
        className="flex h-full w-full items-center justify-center overflow-hidden bg-muted/20"
      />
      {mountError !== null && (
        <MountErrorOverlay what={board ? 'canvas' : 'slide'} />
      )}
    </div>
  );
}

/**
 * Mounts `@wafflebase/notes`'s own editor in preview-only, read-only mode
 * (`viewMode: 'view'` renders the markdown preview pane alone — no source
 * editor pane, matching a read-only surface) over a `MemNoteStore` seeded
 * with the parsed text directly.
 */
function NotePreview({ text }: { text: string }) {
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const [mountError, setMountError] = useState<unknown>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    setMountError(null);

    let api: ReturnType<typeof initializeNote> | undefined;
    try {
      const store = new MemNoteStore(text);
      api = initializeNote(container, store, resolvedTheme, true, 'view');
    } catch (err) {
      console.error('Failed to mount the note preview', err);
      setMountError(err);
    }

    return () => {
      api?.dispose();
    };
  }, [text, resolvedTheme]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full overflow-auto" />
      {mountError !== null && (
        <MountErrorOverlay what="text" />
      )}
    </div>
  );
}

/**
 * Mounts `@wafflebase/docs`'s own Canvas editor read-only over a
 * `MemDocStore` seeded with the parsed snapshot — the same
 * `initialize(container, store, theme, readOnly)` call `DocsView` makes, and
 * the same read-only mode a share-link viewer already gets, so pagination,
 * scrolling and the page chrome all come for free.
 *
 * `MemDocStore` takes the document in its constructor, which matters under
 * `readOnly`: `initialize` deliberately skips its "seed an empty document
 * with one paragraph" step for read-only mounts, so a store handed nothing
 * would render genuinely empty rather than recovering.
 */
function DocsPreview({ doc }: { doc: DocsDocument }) {
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const [mountError, setMountError] = useState<unknown>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    setMountError(null);

    // Same host-element discipline as `SheetPreview`: the engine gets an
    // element belonging to *this* effect run, so a teardown racing a remount
    // (StrictMode, a theme flip, paging to another revision) cannot empty the
    // next mount's DOM.
    const host = document.createElement('div');
    host.style.width = '100%';
    host.style.height = '100%';
    container.appendChild(host);

    let editor: ReturnType<typeof initializeDocs> | undefined;
    let detachZoom: (() => void) | undefined;
    try {
      editor = initializeDocs(host, new MemDocStore(doc), resolvedTheme, true);
      detachZoom = attachDocsPreviewZoom(editor, host);
    } catch (err) {
      console.error('Failed to mount the docs preview', err);
      setMountError(err);
    }

    return () => {
      detachZoom?.();
      editor?.dispose();
      host.remove();
    };
  }, [doc, resolvedTheme]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />
      {mountError !== null && (
        <MountErrorOverlay what="document" />
      )}
    </div>
  );
}
