import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useDocument } from '@yorkie-js/react';
import { IconMessage, IconMessagePlus } from '@tabler/icons-react';

import { Toggle } from '@/components/ui/toggle.tsx';
import { DropdownMenuCheckboxItem } from '@/components/ui/dropdown-menu.tsx';
import { HeaderPanelToggle } from '@/components/site-header';
import {
  HEADER_CONTROL_SIZE,
  useHeaderPlacement,
} from '@/components/header-placement';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip.tsx';
import { matchesCombo } from '@wafflebase/core/keymap';
import { PdfViewer } from './pdf-viewer.tsx';
import { isViewerKey } from './viewer-keys.ts';
import { PdfCommentLayer } from './pdf-comment-layer.tsx';
import { PdfCommentStore } from './comments/pdf-comment-store.ts';
import { anchorBounds, scrollToAnchor } from './comments/rect.ts';
import { usePdfTextSelection } from './comments/use-pdf-text-selection.ts';
import { usePdfComments } from './comments/pdf-comments-controller.ts';
import { CommentSidePanel } from '@/components/comments/components/CommentSidePanel.tsx';
import { CommentComposer } from '@/components/comments/components/CommentComposer.tsx';
import { CommentThreadCard } from '@/components/comments/components/CommentThreadCard.tsx';
import { initialPdfRoot, type YorkiePdfRoot } from '@/types/pdf-document.ts';
import type { PdfPresence } from '@/types/users.ts';
import type {
  CommentAuthor,
  PdfRect,
  Thread,
  PdfAnchor,
} from '@/types/comments.ts';
import { fileUrl } from '@/api/files.ts';
import { CollabDocumentProvider } from '@/components/collab-document-provider';
import { UnsavedWorkProbe } from '@/components/sync-status/unsaved-work-probe';
import { SIDE_PANEL_CLASS } from '@/components/side-panel-layout';
import { filesMessages } from '@/app/files/messages';

export type PdfPresenceUser = {
  username: string;
  email: string;
  photo: string;
  userId: string;
};

/**
 * Shared PDF collaboration state (comment threads, side-panel/pin UI, and
 * active-page presence). Held in context so the top-bar controls
 * (`PdfHeaderActions`) and the document body (`PdfCollabBody`) — which the
 * owner and shared routes place in different chrome — read the same state.
 */
type PdfCollabContextValue = {
  readOnly: boolean;
  fileUrl: string;
  /** Whose zoom the viewer remembers: the share token, else the document. */
  zoomDocId: string;
  threads: Thread<PdfAnchor>[];
  panelOpen: boolean;
  setPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
  creating: boolean;
  setCreating: React.Dispatch<React.SetStateAction<boolean>>;
  activeThreadId: string | null;
  setActiveThreadId: (id: string | null) => void;
  activeThread: Thread<PdfAnchor> | null;
  pending: PdfAnchor | null;
  setPending: React.Dispatch<React.SetStateAction<PdfAnchor | null>>;
  author: CommentAuthor;
  store: PdfCommentStore | null;
  addThread: ReturnType<typeof usePdfComments>['addThread'];
  addReply: ReturnType<typeof usePdfComments>['addReply'];
  setResolved: ReturnType<typeof usePdfComments>['setResolved'];
  onActivePageChange: (pageIndex: number) => void;
  closeThreadDetail: () => void;
};

const PdfCollabContext = createContext<PdfCollabContextValue | null>(null);

function usePdfCollab(): PdfCollabContextValue {
  const ctx = useContext(PdfCollabContext);
  if (!ctx) {
    throw new Error('usePdfCollab must be used within a PdfCollabStateProvider');
  }
  return ctx;
}

/**
 * Builds the collaboration state from the Yorkie document and exposes it via
 * context. Renders directly under `useDocument()` (no `DocumentProvider` of
 * its own) so tests can mount it with a mocked document. Routes reach it
 * through `PdfCollabProvider`.
 */
export function PdfCollabStateProvider({
  documentId,
  readOnly,
  token,
  presenceUser,
  panel,
  children,
}: {
  documentId: string;
  readOnly: boolean;
  token?: string;
  presenceUser: PdfPresenceUser;
  /**
   * The comments panel's open flag, when the host keeps it — the `/f/:id`
   * route does, in `useRightPanels`, so comments share the right-hand slot
   * with chat. Kept here otherwise (a share-link viewer).
   */
  panel?: readonly [boolean, React.Dispatch<React.SetStateAction<boolean>>];
  children: ReactNode;
}) {
  const { doc } = useDocument<YorkiePdfRoot, PdfPresence>();
  const store = useMemo(() => (doc ? new PdfCommentStore(doc) : null), [doc]);
  useEffect(() => () => store?.dispose(), [store]);

  const { threads, addThread, addReply, setResolved } = usePdfComments(
    store,
    documentId,
  );
  const localPanel = useState(false);
  const [panelOpen, setPanelOpen] = panel ?? localPanel;
  const [creating, setCreating] = useState(false);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [pending, setPending] = useState<PdfAnchor | null>(null);

  const author: CommentAuthor = {
    userId: presenceUser.userId,
    username: presenceUser.username,
    photo: presenceUser.photo || undefined,
  };

  // Broadcast the active page (deduped) for presence.
  //
  // Not on a read-only mount. A presence publish is a `doc.update()` like any
  // other, so it is a local change the next `PushPull` carries with verb `rw`
  // — which the Yorkie auth webhook, enforcing by default, refuses for a
  // share-link `viewer`. Publishing here would therefore not just fail: it
  // would wedge the viewer's whole sync at the first page scroll, the same
  // failure the `initialRoot` seed below avoids. Losing it costs a viewer's
  // avatar its page number in peers' presence; keeping the document readable
  // is worth more.
  const lastPageRef = useRef<number>(-1);
  const onActivePageChange = (pageIndex: number) => {
    if (readOnly || !doc || pageIndex === lastPageRef.current) return;
    lastPageRef.current = pageIndex;
    doc.update((_r, p) => p.set({ activePage: pageIndex }));
  };

  const activeThread = activeThreadId
    ? (threads.find((t) => t.id === activeThreadId) ?? null)
    : null;
  const closeThreadDetail = () => setActiveThreadId(null);

  const value: PdfCollabContextValue = {
    readOnly,
    fileUrl: fileUrl(documentId, token),
    zoomDocId: token ?? documentId,
    threads,
    panelOpen,
    setPanelOpen,
    creating,
    setCreating,
    activeThreadId,
    setActiveThreadId,
    activeThread,
    pending,
    setPending,
    author,
    store,
    addThread,
    addReply,
    setResolved,
    onActivePageChange,
    closeThreadDetail,
  };

  return (
    <PdfCollabContext.Provider value={value}>
      {children}
    </PdfCollabContext.Provider>
  );
}

/**
 * Mounts the `pdf-<id>` Yorkie document (comments + presence only; the PDF
 * bytes stay in the blob) and the shared collaboration state. The ambient
 * `YorkieProvider` is supplied by the route: `PrivateRoute` for the owner
 * route, an explicit public-key provider for the shared route.
 */
export function PdfCollabProvider({
  documentId,
  readOnly,
  token,
  presenceUser,
  panel,
  children,
}: {
  documentId: string;
  readOnly: boolean;
  token?: string;
  presenceUser: PdfPresenceUser;
  /** See `PdfCollabStateProvider`. */
  panel?: readonly [boolean, React.Dispatch<React.SetStateAction<boolean>>];
  children: ReactNode;
}) {
  const presence: PdfPresence = {
    username: presenceUser.username,
    email: presenceUser.email,
    photo: presenceUser.photo,
  };
  return (
    <CollabDocumentProvider<YorkiePdfRoot, PdfPresence>
      docKey={`pdf-${documentId}`}
      // A read-only mount — a share-link `viewer` — must not seed the root.
      // The SDK writes every absent `initialRoot` key in a `doc.update()`
      // *after* the attach RPC returns, so a seed is a local change the next
      // `PushPull` carries; its verb is then `rw`, which the Yorkie auth
      // webhook refuses for a viewer. Seeding would therefore both write to
      // the document as the one role that must not, and leave the viewer's
      // sync denied. Safe to skip: every `root.comments` read is
      // existence-guarded (`pdf-comment-store.ts`) and a viewer cannot add a
      // comment at all, while the LWW argument for seeding the container is
      // about two *editors* racing on the first comment — and editors still
      // seed. Same rule as `docsInitialRootForRole` and its siblings.
      initialRoot={readOnly ? {} : initialPdfRoot()}
      initialPresence={presence}
      enableDevtools={import.meta.env.DEV}
    >
      {/* This route attaches a real Yorkie document for comments and
          annotations, but `FileShell` renders `SiteHeader` — and so
          `SyncStatusChip` — above this provider, where `useSyncStatus` has
          nothing to read. Without a probe here, the chunk-load recovery in
          `lib/lazy-with-retry.ts` would see an empty registry and reload a
          page holding unsent comment edits. Headless: no chip, just the
          answer. */}
      <UnsavedWorkProbe />
      <PdfCollabStateProvider
        documentId={documentId}
        readOnly={readOnly}
        token={token}
        presenceUser={presenceUser}
        panel={panel}
      >
        {children}
      </PdfCollabStateProvider>
    </CollabDocumentProvider>
  );
}

/**
 * Top-bar controls (region-comment tool + comments panel toggle), placed in
 * the route's header alongside `ShareDialog`/`UserPresence` — matching the
 * docs/sheets/slides header layout. Must render inside `PdfCollabProvider`.
 *
 * The owned route puts this in `SiteHeader`'s `comments` slot, which a phone
 * moves into the header's More menu, so it reads `useHeaderPlacement()` and
 * draws itself as checked menu rows there. The shared route's own header has
 * no placement and gets the buttons.
 */
export function PdfHeaderActions() {
  const { readOnly, creating, setCreating, panelOpen, setPanelOpen } =
    usePdfCollab();
  const comments = (
    <HeaderPanelToggle
      icon={IconMessage}
      panel="comments"
      pressed={panelOpen}
      onPressedChange={setPanelOpen}
    />
  );
  if (useHeaderPlacement() === 'menu') {
    return (
      <>
        {!readOnly && (
          <DropdownMenuCheckboxItem
            checked={creating}
            onCheckedChange={setCreating}
          >
            <IconMessagePlus size={16} className="text-muted-foreground" />
            {filesMessages().pdf.commentOnRegion}
          </DropdownMenuCheckboxItem>
        )}
        {comments}
      </>
    );
  }
  return (
    <div className="flex items-center gap-2">
      {!readOnly && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Toggle
              size="sm"
              className={`${HEADER_CONTROL_SIZE} min-w-8 cursor-pointer border p-0`}
              aria-label={filesMessages().pdf.commentOnRegion}
              pressed={creating}
              onPressedChange={setCreating}
            >
              <IconMessagePlus size={16} />
            </Toggle>
          </TooltipTrigger>
          <TooltipContent>
            {filesMessages().pdf.commentOnRegionTip}
          </TooltipContent>
        </Tooltip>
      )}
      {comments}
    </div>
  );
}

/**
 * The PDF viewer with its comment pin overlay, the comments side panel /
 * thread detail, and the new-thread composer. Must render inside
 * `PdfCollabProvider`.
 */
export function PdfCollabBody({
  onDocumentLoaded,
  onClose,
}: {
  /** See `PdfViewer`. */
  onDocumentLoaded?: (pdf: PDFDocumentProxy) => void;
  /**
   * Leaves the PDF (the documents list), as Esc does in the image viewer.
   * Omitted on a share link, which has nowhere to go back to.
   */
  onClose?: () => void;
} = {}) {
  const {
    readOnly,
    fileUrl,
    zoomDocId,
    threads,
    panelOpen,
    setPanelOpen,
    creating,
    setCreating,
    activeThreadId,
    setActiveThreadId,
    activeThread,
    pending,
    setPending,
    author,
    store,
    addThread,
    addReply,
    setResolved,
    onActivePageChange,
    closeThreadDetail,
  } = usePdfCollab();

  // Selecting text offers to comment on it — the primary way to comment on a
  // PDF that has a text layer. The region tool stays for everything text
  // selection cannot reach: a scanned page, a figure, a table's whitespace.
  // It is suppressed while that tool is armed, since the two would compete
  // for the same drag.
  const {
    selection,
    clear: clearSelection,
    keepAliveRef,
  } = usePdfTextSelection(!readOnly && !creating && !pending);

  // Esc steps out one layer at a time from the pages: a text selection, then
  // the region tool, then the PDF itself. Only from the pages (or nothing
  // focused) — the comments panel and its composers keep their own Esc — and
  // never through an overlay, a text field or an IME (see `isViewerKey`).
  const escRef = useRef({ selection, clearSelection, creating, setCreating, onClose });
  escRef.current = { selection, clearSelection, creating, setCreating, onClose };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!matchesCombo(e, { key: 'Escape' }) || !isViewerKey(e)) return;
      const target = e.target as Element | null;
      const fromPages =
        !target ||
        target === document.body ||
        !!target.closest?.('[data-pdf-viewport]');
      if (!fromPages) return;
      const esc = escRef.current;
      if (esc.selection) esc.clearSelection();
      else if (esc.creating) esc.setCreating(false);
      else if (esc.onClose) esc.onClose();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1">
        <PdfViewer
          fileUrl={fileUrl}
          zoomDocId={zoomDocId}
          onActivePageChange={onActivePageChange}
          onDocumentLoaded={onDocumentLoaded}
          renderPageOverlay={(pageIndex) => (
            <>
              <PdfCommentLayer
                pageIndex={pageIndex}
                threads={threads}
                creating={creating}
                activeThreadId={activeThreadId}
                onSelectThread={(id) => {
                  setActiveThreadId(id);
                  setPanelOpen(true);
                }}
                onCreateRegion={(pi, rect) => {
                  setPending({ kind: 'pdf-region', pageIndex: pi, rect });
                  setCreating(false);
                }}
              />
              {/* "Comment on this text" affordance, drawn in page
                  coordinates so it scrolls, zooms and reflows with the page
                  it belongs to. */}
              {selection && selection.pageIndex === pageIndex && (
                <PdfSelectionAction
                  ref={keepAliveRef}
                  bounds={anchorBounds(selection)}
                  onClick={() => {
                    setPending(selection);
                    clearSelection();
                  }}
                />
              )}
              {/* New-thread composer, anchored next to the drawn region on
                  this page (Google-Docs-style popover, not a docked bar). */}
              {pending && pending.pageIndex === pageIndex && !readOnly && (
                <PdfPendingComposer
                  rect={anchorBounds(pending)}
                  {...(pending.kind === 'pdf-text'
                    ? { quote: pending.quote }
                    : {})}
                  onCancel={() => setPending(null)}
                  onSubmit={async (body) => {
                    const threadId = await addThread(pending, body, author);
                    setPending(null);
                    // Mark the new thread active so its pin reads as selected,
                    // but leave the side panel alone: the reader was reading,
                    // and throwing a panel over the page they just annotated
                    // interrupts that for no gain.
                    if (threadId) setActiveThreadId(threadId);
                  }}
                />
              )}
            </>
          )}
        />
        {panelOpen &&
          (activeThread ? (
            <ThreadDetailPanel
              thread={activeThread}
              author={author}
              readOnly={readOnly}
              onBack={closeThreadDetail}
              onClose={() => {
                setPanelOpen(false);
                closeThreadDetail();
              }}
              onReply={async (body) => {
                await addReply(activeThread.id, body, author);
              }}
              onResolveToggle={async () => {
                await setResolved(activeThread.id, !activeThread.resolved, author);
              }}
              onEdit={async (commentId, body) => {
                await store?.editComment(activeThread.id, commentId, body);
              }}
              onDelete={async (commentId) => {
                const wasRoot = commentId === activeThread.comments[0]?.id;
                await store?.deleteComment(activeThread.id, commentId);
                if (wasRoot) closeThreadDetail();
              }}
            />
          ) : (
            <CommentSidePanel
              threads={threads}
              onJumpTo={(t) => {
                setActiveThreadId(t.id);
                scrollToAnchor(t.anchor);
              }}
              onClose={() => setPanelOpen(false)}
              renderAnchorLabel={(t) => filesMessages().pdf.page(t.anchor.pageIndex + 1)}
            />
          ))}
      </div>
    </div>
  );
}

/**
 * The "comment on this text" button that appears beside a finished text
 * selection, mirroring the Google-Docs margin affordance.
 *
 * Positioned in the same page-relative percentages the composer and pins use,
 * so it rides the page through scroll, resize and zoom without recomputing a
 * screen coordinate. Right-anchored on the page's right half for the same
 * reason the composer is: so it does not overflow the margin.
 */
const PdfSelectionAction = forwardRef<HTMLButtonElement, {
  bounds: PdfRect;
  onClick: () => void;
}>(function PdfSelectionAction({ bounds, onClick }, ref) {
  const rightAnchored = bounds.x + bounds.w / 2 > 0.5;
  const horizontal = rightAnchored
    ? { right: `${(1 - (bounds.x + bounds.w)) * 100}%` }
    : { left: `${bounds.x * 100}%` };
  return (
    <button
      ref={ref}
      type="button"
      aria-label={filesMessages().pdf.commentOnSelection}
      onClick={onClick}
      // Keep the browser from collapsing the very selection this button acts
      // on — the same trick a rich-text formatting toolbar uses.
      onPointerDown={(e) => e.preventDefault()}
      className="pointer-events-auto absolute z-20 flex select-none items-center gap-1 rounded-md border bg-background px-2 py-1 text-xs shadow-md hover:bg-accent"
      style={{
        ...horizontal,
        top: `${(bounds.y + bounds.h) * 100}%`,
        marginTop: 6,
      }}
    >
      <IconMessagePlus size={14} />
      {filesMessages().pdf.comment}
    </button>
  );
});

/**
 * New-comment composer rendered as a popover anchored to the drawn region on
 * the page (mirrors the Google-Docs add-comment popover). The parent page
 * wrapper is `position: relative`, so the normalized rect maps straight to a
 * percentage offset; the card sits just below the region's bottom edge. When
 * the region is on the right half of the page the card is right-anchored to
 * the region's right edge (extending leftward) so it stays on-page instead of
 * overflowing the right margin; otherwise it is left-anchored.
 */
function PdfPendingComposer({
  rect,
  quote,
  onSubmit,
  onCancel,
}: {
  rect: PdfRect;
  quote?: string;
  onSubmit: (body: string) => Promise<void>;
  onCancel: () => void;
}) {
  const rightAnchored = rect.x + rect.w / 2 > 0.5;
  const horizontal = rightAnchored
    ? { right: `${(1 - (rect.x + rect.w)) * 100}%` }
    : { left: `${rect.x * 100}%` };
  return (
    <div
      className="pointer-events-auto absolute z-20 w-72 max-w-[90%] rounded-md border bg-background p-3 shadow-lg"
      style={{
        ...horizontal,
        top: `${(rect.y + rect.h) * 100}%`,
        marginTop: 6,
      }}
      // Keep pointer events inside the popover from reaching anything below.
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Echo the selected text: the browser selection is cleared when the
          composer opens, so without this there is nothing on screen saying
          what the comment is about. */}
      {quote && (
        <p
          data-testid="pdf-pending-quote"
          className="mb-2 line-clamp-3 rounded-sm bg-selected px-2 py-1 text-xs text-selected-foreground"
        >
          {quote}
        </p>
      )}
      <CommentComposer
        submitLabel={filesMessages().pdf.comment}
        autoFocus
        onCancel={onCancel}
        onSubmit={onSubmit}
      />
    </div>
  );
}

/**
 * Detail view for a single thread: root comment + replies, a reply
 * composer, and a resolve/reopen toggle — swapped in for the thread
 * list when a pin or panel row is selected. Reuses `CommentThreadCard`
 * so the reply/resolve/edit/delete surface matches the rest of the app.
 */
function ThreadDetailPanel({
  thread,
  author,
  readOnly,
  onBack,
  onClose,
  onReply,
  onResolveToggle,
  onEdit,
  onDelete,
}: {
  thread: Thread<PdfAnchor>;
  author: CommentAuthor;
  readOnly: boolean;
  onBack: () => void;
  onClose: () => void;
  onReply: (body: string) => Promise<void>;
  onResolveToggle: () => Promise<void>;
  onEdit: (commentId: string, body: string) => Promise<void>;
  onDelete: (commentId: string) => Promise<void>;
}) {
  return (
    <aside
      className={SIDE_PANEL_CLASS}
      aria-label={filesMessages().pdf.threadDetail}
    >
      <header className="flex items-center justify-between border-b px-4 py-3">
        <button
          type="button"
          className="text-xs font-medium text-muted-foreground hover:text-foreground"
          onClick={onBack}
        >
          &larr; {filesMessages().pdf.back}
        </button>
        <span className="text-xs text-muted-foreground">
          {filesMessages().pdf.page(thread.anchor.pageIndex + 1)}
        </span>
        <button
          type="button"
          className="h-6 w-6 rounded p-0 text-sm hover:bg-muted"
          onClick={onClose}
          aria-label={filesMessages().pdf.closeComments}
        >
          &times;
        </button>
      </header>
      <div className="flex-1 overflow-y-auto p-4">
        <CommentThreadCard
          thread={thread}
          currentUserId={author.userId}
          readOnly={readOnly}
          onReply={onReply}
          onResolveToggle={onResolveToggle}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      </div>
    </aside>
  );
}
