import type { UndoSelection } from "@wafflebase/sheets";
import {
  isJumpableSheetTab,
  type UndoJumpTarget,
} from "@/app/spreadsheet/undo-jump";
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CommentDocumentContext } from "@/components/comments/comment-document";
import { YorkieProvider, useDocument } from "@yorkie-js/react";
import { toast } from "sonner";
import {
  resolveShareLink,
  isShareLinkResolveFatal,
  shouldRetryShareLinkResolve,
  ResolvedShareLink,
} from "@/api/share-links";
import { fetchMeOptional, fetchYorkieShareToken } from "@/api/auth";
import { Loader } from "@/components/loader";
import { userFacingError } from "@/api/http-error";
import { sharedMessages } from "@/app/shared/messages";
import { MarketingPage } from "@/app/home/marketing-page";
import { BrandNotice } from "@/app/home/primitives/brand-notice";
import { WbButton } from "@/app/home/primitives/wb-button";
import { SharedDocsViewMenu } from "@/app/shared/shared-docs-view-menu";
import { SharedHeaderStatus } from "@/app/shared/shared-header-status";
import SheetView from "@/app/spreadsheet/sheet-view";
import {
  SpreadsheetDocument,
  TabMeta,
  sheetsInitialRootForRole,
} from "@/types/worksheet";
import {
  docsInitialRootForRole,
  type YorkieDocsRoot,
} from "@/types/docs-document";
import {
  notesInitialRootForRole,
  noteUserColor,
  type YorkieNotesRoot,
} from "@/types/notes-document";
import type { YorkieSlidesRoot } from "@/types/slides-document";
import {
  boardInitialRootForRole,
  type YorkieBoardRoot,
} from "@/types/board-document";
import type { UserPresence as UserPresenceType } from "@/types/users";
import { UserPresence } from "@/components/user-presence";
import { createBoardFollowBridge } from "@/app/board/board-follow-bridge";
import { usePhoneSlides, useSlidesPhoneMode } from "@/app/slides/slides-phone";
import { useViewAnalytics } from "@/hooks/use-view-analytics";
import {
  DocsFieldsToggle,
  LazyDocsFieldsPanel,
} from "@/app/docs/fields/docs-fields-slot";
import { useFieldList } from "@/app/docs/fields/use-field-list";
import { DocsView, type EditorAPI } from "@/app/docs/docs-view";
import { SharedNotesLayout } from "@/app/shared/shared-notes-layout";
import {
  PdfCollabProvider,
  PdfHeaderActions,
  PdfCollabBody,
  type PdfPresenceUser,
} from "@/app/files/pdf-collab";
import { ImageViewer } from "@/app/files/image-viewer";
import { GenericFileView } from "@/app/files/generic-file-view";
import { fileUrl } from "@/api/files";
import { Button } from "@/components/ui/button";
import { ClipboardList, Download } from "lucide-react";
import { DocsFormattingToolbar } from "@/app/docs/docs-formatting-toolbar";
import { shareTokenImageUploader } from "@/app/docs/image-insert";
import { docsFitLabel, useDocsZoomController } from "@/app/docs/docs-zoom";
import { ZoomControl } from "@/app/shared/zoom";
import { setImageUrlResolver as setDocsImageUrlResolver } from "@wafflebase/docs";
import type { SlidesEditor } from "@wafflebase/slides";
import { useSlideTheme } from "@/app/slides/use-slide-theme";
import { setImageUrlResolver as setSlidesImageUrlResolver } from "@wafflebase/slides";
import { setImageUrlResolver as setNotesImageUrlResolver } from "@wafflebase/notes";
import { setImageUrlResolver as setSheetsImageUrlResolver } from "@/app/spreadsheet/image-cache";
import { appendShareTokenToImageUrl } from "@/api/share-image-url";
import type { YorkieSlidesStore } from "@/app/slides/yorkie-slides-store";
import type { ZoomController } from "@/app/shared/zoom/zoom-controller";
import { usePersistedZoom } from "@/app/shared/zoom/zoom-persistence";
import {
  createSlidesZoomController,
  deviceSlidesZoomRange,
} from "@/app/slides/slides-zoom";
import {
  SlidesMemoryContext,
  useSlidesMemory,
} from "@/app/slides/slides-view-memory";
import { SlidesCommentsProvider } from "@/app/slides/comments/slides-comments-provider";
import {
  SlidesCommentsPanel,
  SlidesCommentsToggle,
} from "@/app/slides/comments/slides-comments-panel";
import { CollabDocumentProvider } from "@/components/collab-document-provider";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  IconBuildingWarehouse,
  IconDatabase,
  IconMessage,
  IconTable,
} from "@tabler/icons-react";
import { randomUuid } from "@wafflebase/core/uuid";

type PeerJumpTarget = {
  activeCell: NonNullable<UserPresenceType["activeCell"]>;
  targetTabId?: UserPresenceType["activeTabId"];
  requestId: number;
};


/**
 * How often a mounted share view re-resolves its token (see
 * {@link SharedDocumentByToken}). Bounds how long a revoked or downgraded
 * link keeps the authority it was opened with — one request per minute per
 * open tab against a cheap, unauthenticated lookup. That repetition is also
 * why `resolveShareLink` posts the token instead of spelling it into the
 * request path: a credential in a URL is a credential in every access log
 * between here and the backend, once per re-resolve.
 */
const SHARE_LINK_REVALIDATE_MS = 60_000;

const DataSourceView = lazyWithRetry(() =>
  import("@/app/spreadsheet/datasource-view").then((module) => ({
    default: module.DataSourceView,
  })),
);

/**
 * A shared spreadsheet whose workbook has no sheets yet. Reachable when the
 * document was created through the API and shared before anyone opened it,
 * so no client has ever written its root.
 */
function SharedEmptySpreadsheet({ title }: { title: string }) {
  const t = sharedMessages();
  return (
    <div className="flex h-app w-full items-center justify-center p-6 text-center">
      <div className="max-w-md space-y-2">
        <h2 className="text-sm font-medium">{title}</h2>
        <p className="text-sm text-muted-foreground">
          {t.emptySpreadsheet}
        </p>
      </div>
    </div>
  );
}

/**
 * Lakehouse endpoints require JWT workspace membership. This placeholder
 * avoids fetchWithAuth redirecting anonymous share-link viewers to /login.
 */
function SharedLakehouseUnavailable() {
  const t = sharedMessages();
  return (
    <div className="flex h-full items-center justify-center p-6 text-center">
      <div className="max-w-md space-y-2">
        <h2 className="text-sm font-medium">
          {t.lakehouseTitle}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t.lakehouseBody}
        </p>
      </div>
    </div>
  );
}

// Slides editor + @wafflebase/slides bundle is heavy (see
// `slides-detail-*` chunk override in harness.config.json). Lazy-load
// it so non-slides share links don't pay the cost.
const SlidesView = lazyWithRetry(() =>
  import("@/app/slides/slides-view").then((module) => ({
    default: module.SlidesView,
  })),
);

const SlidesToolbar = lazyWithRetry(() =>
  import("@/app/slides/toolbar").then((module) => ({
    default: module.SlidesToolbar,
  })),
);

const MobileSlidesView = lazyWithRetry(() =>
  import("@/app/slides/mobile-slides-view").then((module) => ({
    default: module.MobileSlidesView,
  })),
);

// Board reuses the same heavy @wafflebase/slides editor bundle as an
// infinite canvas (see board-view.tsx). Lazy-load it for the same reason
// as SlidesView — non-board share links shouldn't pay the cost.
const BoardView = lazyWithRetry(() =>
  import("@/app/board/board-view").then((module) => ({
    default: module.BoardView,
  })),
);

// Right-side editing panels. Lazy-loaded so non-slides share links (and
// read-only slides viewers) don't pull the slides editing chunk.
const ThemePanel = lazyWithRetry(() =>
  import("@/app/slides/theme-panel").then((module) => ({
    default: module.ThemePanel,
  })),
);

const FormatPanel = lazyWithRetry(() =>
  import("@/app/slides/format-panel").then((module) => ({
    default: module.FormatPanel,
  })),
);

const MotionPanel = lazyWithRetry(() =>
  import("@/app/slides/motion-panel").then((module) => ({
    default: module.MotionPanel,
  })),
);

function SharedDocumentLayout({
  resolved,
  token,
}: {
  resolved: ResolvedShareLink;
  /** Keys this viewer's remembered zoom; a share link has no document id. */
  token?: string;
}) {
  const readOnly = resolved.role === "viewer";
  const { doc } = useDocument<SpreadsheetDocument, UserPresenceType>();
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  const [peerJumpTarget, setPeerJumpTarget] = useState<PeerJumpTarget | null>(null);
  const [undoJumpTarget, setUndoJumpTarget] = useState<UndoJumpTarget | null>(
    null,
  );
  const jumpRequestSeq = useRef(0);
  const undoJumpSeq = useRef(0);
  const root = doc?.getRoot();
  const tabs: TabMeta[] = useMemo(
    () =>
      root
        ? (root.tabOrder || [])
            .map((id: string) => root.tabs[id])
            .filter(Boolean)
        : [],
    [root]
  );

  /**
   * A share link is only read-only for the `viewer` role, so an editor
   * following one can undo — and this host has a tab bar, so their undo can
   * replay a step in a tab they are not looking at. Without this the undo
   * lands in the CRDT and appears to do nothing, the failure the sheet
   * engine's `onUndoTabJump` exists to report. Mirrors `DocumentLayout`.
   */
  const handleUndoJump = useCallback(
    (selection: UndoSelection) => {
      const tab = tabs.find((candidate) => candidate.id === selection.tabId);
      if (!isJumpableSheetTab(tab)) return;
      undoJumpSeq.current += 1;
      setActiveTabId(selection.tabId);
      setUndoJumpTarget({ selection, requestId: undoJumpSeq.current });
    },
    [tabs],
  );

  const handleSelectPeer = useCallback(
    (clientID: string) => {
      if (!doc) return;
      const peer = doc
        .getOthersPresences()
        .find((p) => p.clientID === clientID);
      const activeCell = peer?.presence?.activeCell as
        | NonNullable<UserPresenceType["activeCell"]>
        | undefined;
      const peerActiveTabId = peer?.presence?.activeTabId as
        | UserPresenceType["activeTabId"]
        | undefined;
      if (!activeCell) return;

      if (peerActiveTabId && peerActiveTabId !== activeTabId) {
        setActiveTabId(peerActiveTabId);
      }

      jumpRequestSeq.current += 1;
      setPeerJumpTarget({
        activeCell,
        targetTabId: peerActiveTabId,
        requestId: jumpRequestSeq.current,
      });
    },
    [doc, activeTabId],
  );

  const getJumpHint = useCallback(
    (clientID: string) => {
      const peer = doc
        ?.getOthersPresences()
        .find((p) => p.clientID === clientID);
      const activeCell = peer?.presence?.activeCell as string | undefined;
      return activeCell;
    },
    [doc],
  );

  useEffect(() => {
    if (!root) return;
    if (!tabs.length) {
      setActiveTabId(null);
      return;
    }
    if (!activeTabId || !root.tabs[activeTabId]) {
      setActiveTabId(tabs[0].id);
    }
  }, [activeTabId, root, tabs]);

  if (!doc || !root) {
    return <Loader />;
  }

  // A workbook with no tabs is not a blank grid, it is no grid — and
  // `activeTabId` can only be null because there is nothing to select. The
  // bare loader here spun forever in that state; it was unreachable only
  // because every visitor, viewer included, seeded a `Sheet1` from their own
  // client on attach. Viewers no longer do, so the case needs an exit.
  if (!activeTabId) {
    return tabs.length === 0 ? (
      <SharedEmptySpreadsheet title={resolved.title} />
    ) : (
      <Loader />
    );
  }

  const activeTab = root.tabs[activeTabId];

  return (
    <div className="flex h-app w-full flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between border-b px-4">
        <div className="flex items-center gap-2">
          <h1 className="text-base font-medium">{resolved.title}</h1>
          <SharedHeaderStatus readOnly={readOnly} />
        </div>
        <UserPresence onSelectPeer={handleSelectPeer} getJumpHint={getJumpHint} />
      </header>
      <div className="flex flex-1 flex-col">
        <div className="flex flex-1 flex-col">
          <Suspense fallback={<Loader />}>
            {activeTab?.type === "datasource" ? (
              <DataSourceView tabId={activeTabId} readOnly={readOnly} />
            ) : activeTab?.type === "lakehouse" ? (
              <SharedLakehouseUnavailable />
            ) : (
              <SheetView
                tabId={activeTabId}
                activeTabIdRef={activeTabIdRef}
                // Alt+↑/↓: the neighbouring tab in tab order, stopping at the ends
                // like Google Sheets.
                onSwitchTab={(delta) => {
                  const next = tabs[tabs.findIndex((t) => t.id === activeTabId) + delta];
                  if (next) setActiveTabId(next.id);
                }}
                readOnly={readOnly}
                peerJumpTarget={peerJumpTarget}
                undoJumpTarget={undoJumpTarget}
                onUndoJump={handleUndoJump}
                zoomId={token}
              />
            )}
          </Suspense>
        </div>
        <div className="flex items-center border-t bg-muted/30 px-1 h-9 shrink-0 overflow-x-auto">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              className={`flex shrink-0 items-center gap-1.5 px-3 py-1 text-sm rounded-t border-b-2 cursor-pointer select-none hover:bg-muted/50 transition-colors ${
                tab.id === activeTabId
                  ? "border-primary bg-background text-foreground font-medium"
                  : "border-transparent text-muted-foreground"
              }`}
              aria-current={tab.id === activeTabId ? "page" : undefined}
              onClick={() => setActiveTabId(tab.id)}
            >
              {tab.type === "datasource" ? (
                <IconDatabase className="size-3.5" />
              ) : tab.type === "lakehouse" ? (
                <IconBuildingWarehouse className="size-3.5" />
              ) : (
                <IconTable className="size-3.5" />
              )}
              <span>{tab.name}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function SharedDocsLayout({
  resolved,
  token,
}: {
  resolved: ResolvedShareLink;
  token?: string;
}) {
  const readOnly = resolved.role === "viewer";
  const [editor, setEditor] = useState<EditorAPI | null>(null);
  const [commentsPanelOpen, setCommentsPanelOpen] = useState(false);
  const [fieldsOpen, setFieldsOpen] = useState(false);
  const fieldList = useFieldList(resolved.documentId, token);
  // The two panels share a place, as in the owner's editor.
  const openComments = (open: boolean) => {
    setCommentsPanelOpen(open);
    if (open) setFieldsOpen(false);
  };
  // A share-link visitor's zoom is remembered under the token.
  const zoom = useDocsZoomController(token);

  // An anonymous visitor has no session, so the default (owner) uploader's
  // `POST /images` is a 401 — and `fetchWithAuth` reads that 401 as an expired
  // session, logs them out and navigates to `/login`, losing the document they
  // were editing. Upload through the share token instead; the backend refuses
  // a viewer-role token, so `readOnly` here is a UI decision, not the gate.
  const uploadImage = useMemo(
    () => (token ? shareTokenImageUploader(token) : undefined),
    [token],
  );

  return (
    <div className="flex h-app w-full flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-4">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-base font-medium">{resolved.title}</h1>
          <SharedHeaderStatus readOnly={readOnly} />
        </div>
        <div className="flex items-center gap-2">
          {fieldList && (
            <DocsFieldsToggle
              pressed={fieldsOpen}
              readOnly={readOnly}
              onPressedChange={(open) => {
                setFieldsOpen(open);
                if (open) setCommentsPanelOpen(false);
              }}
            />
          )}
          {/* A viewer has no formatting toolbar to carry the dropdown. */}
          {readOnly && <ZoomControl controller={zoom} fitLabel={docsFitLabel()} />}
          <button
            type="button"
            className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-sm hover:bg-muted ${
              commentsPanelOpen ? "bg-muted" : ""
            }`}
            aria-label={
              commentsPanelOpen
                ? sharedMessages().hideComments
                : sharedMessages().showComments
            }
            aria-pressed={commentsPanelOpen}
            onClick={() => openComments(!commentsPanelOpen)}
          >
            <IconMessage size={16} />
          </button>
          <SharedDocsViewMenu editor={editor} zoom={zoom} readOnly={readOnly} />
          <UserPresence />
        </div>
      </header>
      <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
        {!readOnly && (
          <DocsFormattingToolbar editor={editor} uploadImage={uploadImage} zoom={zoom} />
        )}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="relative flex min-h-0 min-w-0 flex-1">
            <DocsView
              onEditorReady={setEditor}
              readOnly={readOnly}
              updatePreview={fieldList === undefined ? "later" : fieldList === null}
              zoom={zoom}
              commentsPanelOpen={commentsPanelOpen}
              onCommentsPanelOpenChange={openComments}
              uploadImage={uploadImage}
            />
          </div>
          {fieldsOpen && fieldList && (
            <LazyDocsFieldsPanel
              editor={editor}
              list={fieldList}
              readOnly={readOnly}
              onClose={() => setFieldsOpen(false)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Shared board layout — simplest of the shared layouts: no per-type
 * toolbar/panel machinery, mirroring the header + content shape every other
 * shared layout uses. `BoardView`'s `readOnly` prop forwards straight into
 * `initializeEditor({ readOnly })` (same mechanism `SlidesView` uses), so a
 * viewer-role share link gets a canvas that paints (including remote peer
 * edits) but accepts no pointer/keyboard input — matching the "View only"
 * badge instead of just displaying it.
 */
function SharedBoardLayout({ resolved }: { resolved: ResolvedShareLink }) {
  const readOnly = resolved.role === "viewer";
  // Avatar click → follow that peer. Following is local, so a viewer can
  // follow too.
  const [followBridge] = useState(createBoardFollowBridge);

  return (
    <div className="flex h-app w-full flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between border-b px-4">
        <div className="flex items-center gap-2">
          <h1 className="text-base font-medium">{resolved.title}</h1>
          <SharedHeaderStatus readOnly={readOnly} />
        </div>
        <UserPresence
          onSelectPeer={followBridge.selectPeer}
          getJumpHint={followBridge.jumpHint}
        />
      </header>
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <Suspense fallback={<Loader />}>
          <BoardView
            documentId={resolved.documentId}
            readOnly={readOnly}
            followBridge={followBridge}
          />
        </Suspense>
      </div>
    </div>
  );
}

export function SharedSlidesLayout({
  resolved,
  token,
}: {
  resolved: ResolvedShareLink;
  token?: string;
}) {
  // The share-link role decides whether the visitor gets the editing
  // toolbar + an interactive canvas, or a viewer-only mount with every
  // pointer/keyboard handler suppressed. Interaction gating lives in
  // `SlidesView` (which forwards `readOnly` to `initializeEditor`,
  // `mountThumbnailPanel`, and `mountNotesPanel`).
  const isMobile = usePhoneSlides();
  const readOnly = resolved.role === "viewer";

  // Phones, held either way up, get the same mobile shell the owner route uses
  // (`slides-detail.tsx`): a full-height canvas with swipe nav and a
  // thumbnail strip instead of the desktop side panel. Read-only
  // viewers map to `mode="view"` (read-only SlideRenderer); editors map
  // to `mode="edit"`. Without this branch a viewer on a phone got the
  // cramped desktop `SlidesView` layout.
  // Crossing the breakpoint remounts the editor; the outgoing view saves
  // its slide + selection here and the incoming one reopens on them. It
  // also carries the role, so a downgrade that lands in the same render as
  // the swap still drops (not commits) the outgoing view's open text edit.
  const viewMemory = useSlidesMemory(readOnly);

  return (
    <SlidesMemoryContext.Provider value={viewMemory}>
      {isMobile ? (
        <SharedMobileSlidesLayout
          resolved={resolved}
          readOnly={readOnly}
          token={token}
        />
      ) : (
        <SharedDesktopSlidesLayout
          resolved={resolved}
          readOnly={readOnly}
          token={token}
        />
      )}
    </SlidesMemoryContext.Provider>
  );
}

/** The comments panel's flag, out of a shared deck's one right-hand slot. */
function useSharedCommentsPanel<P extends string>(
  open: P | "comments" | null,
  setOpen: Dispatch<SetStateAction<P | "comments" | null>>,
) {
  const setCommentsOpen = useCallback(
    (next: boolean) =>
      setOpen((p) => (next ? "comments" : p === "comments" ? null : p)),
    [setOpen],
  );
  return [open === "comments", setCommentsOpen] as const;
}

/**
 * A shared deck's comments. As in a shared document, everyone reads them and a
 * signed-in visitor with an editor link writes them; an anonymous one does not.
 */
function SharedSlidesComments({
  store,
  readOnly,
  panel,
  children,
}: {
  store: YorkieSlidesStore | null;
  readOnly: boolean;
  panel: readonly [boolean, (open: boolean) => void];
  children: ReactNode;
}) {
  const { doc } = useDocument<YorkieSlidesRoot>();
  const { data: user } = useQuery({
    queryKey: ["me", "optional"],
    queryFn: fetchMeOptional,
    retry: false,
  });
  return (
    <SlidesCommentsProvider
      doc={doc}
      store={store}
      user={user}
      readOnly={readOnly}
      panel={panel}
    >
      {children}
    </SlidesCommentsProvider>
  );
}

function SharedDesktopSlidesLayout({
  resolved,
  readOnly,
  token,
}: {
  resolved: ResolvedShareLink;
  readOnly: boolean;
  token?: string;
}) {
  const [editor, setEditor] = useState<SlidesEditor | null>(null);
  const [store, setStore] = useState<YorkieSlidesStore | null>(null);
  const { currentMasterId, activeTheme } = useSlideTheme(store, editor);
  // Which right-side editing panel is docked. Mirrors the owner route
  // (`slides-detail.tsx`) so editor share links get the same theme /
  // format / motion panels. Stays null (unused) for read-only viewers.
  type RightPanel = "theme" | "format" | "motion" | "comments" | null;
  const [rightPanel, setRightPanel] = useState<RightPanel>(null);
  const commentsPanel = useSharedCommentsPanel(rightPanel, setRightPanel);
  // Session-scoped zoom controller shared between SlidesView (drives
  // refitCanvas) and SlidesToolbar (renders the dropdown). useRef keeps
  // identity stable across the layout's lifetime. Remembered under the
  // share token: a link visitor has no document id of their own.
  const zoomControllerRef = useRef<ZoomController>(
    createSlidesZoomController(undefined, deviceSlidesZoomRange(false)),
  );
  usePersistedZoom(zoomControllerRef.current, {
    docType: "slides",
    docId: token,
  });

  // Image insert is gated on workspace-scoped auth (see image-upload.ts),
  // which share-link viewers don't have. Surface a toast instead of
  // silently dropping the click.
  const handleImagePick = useCallback(() => {
    toast.info(sharedMessages().imageUploadUnavailable);
  }, []);

  return (
    <SharedSlidesComments store={store} readOnly={readOnly} panel={commentsPanel}>
    <div className="flex h-app w-full flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between border-b px-4">
        <div className="flex items-center gap-2">
          <h1 className="text-base font-medium">{resolved.title}</h1>
          <SharedHeaderStatus readOnly={readOnly} />
        </div>
        <div className="flex items-center gap-2">
          <SlidesCommentsToggle />
          <UserPresence />
        </div>
      </header>
      <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
        <Suspense fallback={<Loader />}>
          {!readOnly && (
            <SlidesToolbar
              editor={editor}
              store={store}
              theme={activeTheme}
              onImagePick={handleImagePick}
              onToggleThemePanel={() =>
                setRightPanel((p) => (p === "theme" ? null : "theme"))
              }
              themePanelOpen={rightPanel === "theme"}
              onToggleFormatPanel={() =>
                setRightPanel((p) => (p === "format" ? null : "format"))
              }
              formatPanelOpen={rightPanel === "format"}
              onToggleMotionPanel={() =>
                setRightPanel((p) => (p === "motion" ? null : "motion"))
              }
              motionPanelOpen={rightPanel === "motion"}
              zoomController={zoomControllerRef.current}
            />
          )}
          <div className="flex flex-1 min-h-0 overflow-hidden">
            <SlidesView
              readOnly={readOnly}
              onEditorReady={setEditor}
              onStoreReady={setStore}
              zoomController={zoomControllerRef.current}
            />
            {/* These three are only ever set by the toolbar above, which is
                gated on !readOnly — so they never render for a viewer. */}
            {rightPanel === "theme" && store && (
              <ThemePanel
                store={store}
                currentMasterId={currentMasterId}
                onClose={() => setRightPanel(null)}
              />
            )}
            {rightPanel === "format" && store && editor && (
              <FormatPanel
                store={store}
                editor={editor}
                onClose={() => setRightPanel(null)}
              />
            )}
            {rightPanel === "motion" && store && editor && (
              <MotionPanel
                store={store}
                editor={editor}
                onClose={() => setRightPanel(null)}
              />
            )}
            <SlidesCommentsPanel />
          </div>
        </Suspense>
      </div>
    </div>
    </SharedSlidesComments>
  );
}


/**
 * SharedMobileSlidesLayout — phone shell for a shared slides link.
 * Reuses `MobileSlidesView` (the same component the owner route mounts
 * on phones): `mode="view"` for read-only viewers, `mode="edit"` for
 * share-link editors. The toolbar shows for both: while the deck is being
 * read, which for a viewer is always, it is the way to the speaker notes.
 */
function SharedMobileSlidesLayout({
  resolved,
  readOnly,
  token,
}: {
  resolved: ResolvedShareLink;
  readOnly: boolean;
  token?: string;
}) {
  const phone = useSlidesPhoneMode(!readOnly);
  const [editor, setEditor] = useState<SlidesEditor | null>(null);
  const [store, setStore] = useState<YorkieSlidesStore | null>(null);
  const { currentMasterId, activeTheme } = useSlideTheme(store, editor);
  // Which editing panel is open as a bottom sheet — mirrors the owner
  // mobile route so editor share links get theme / format / motion.
  type RightPanel = "theme" | "format" | "motion" | "comments" | null;
  const [rightPanel, setRightPanel] = useState<RightPanel>(null);
  const commentsPanel = useSharedCommentsPanel(rightPanel, setRightPanel);
  const panelMeta =
    rightPanel && rightPanel !== "comments"
      ? sharedMessages().panels[rightPanel]
      : null;
  // The phone canvas's zoom (pinch, double-tap, Fit chip, the ⋮ menu for
  // an editor), remembered under the share token.
  const zoomControllerRef = useRef<ZoomController>(
    createSlidesZoomController(undefined, deviceSlidesZoomRange(true)),
  );
  usePersistedZoom(zoomControllerRef.current, {
    docType: "slides",
    docId: token,
  });

  const handleImagePick = useCallback(() => {
    toast.info(sharedMessages().imageUploadUnavailable);
  }, []);

  return (
    <SharedSlidesComments store={store} readOnly={readOnly} panel={commentsPanel}>
    <div className="flex h-app w-full flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-4">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-base font-medium">{resolved.title}</h1>
          <SharedHeaderStatus readOnly={readOnly} />
        </div>
        <div className="flex items-center gap-2">
          <SlidesCommentsToggle />
          <UserPresence />
        </div>
      </header>
      <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
        <Suspense fallback={<Loader />}>
          <SlidesToolbar
            editor={editor}
            store={store}
            theme={activeTheme}
            onImagePick={handleImagePick}
            onToggleThemePanel={() =>
              setRightPanel((p) => (p === "theme" ? null : "theme"))
            }
            themePanelOpen={rightPanel === "theme"}
            onToggleFormatPanel={() =>
              setRightPanel((p) => (p === "format" ? null : "format"))
            }
            formatPanelOpen={rightPanel === "format"}
            onToggleMotionPanel={() =>
              setRightPanel((p) => (p === "motion" ? null : "motion"))
            }
            motionPanelOpen={rightPanel === "motion"}
            zoomController={zoomControllerRef.current}
            phone={phone}
          />
          <MobileSlidesView
            mode={readOnly ? "view" : "edit"}
            phone={phone}
            onEditorReady={setEditor}
            onStoreReady={setStore}
            zoomController={zoomControllerRef.current}
          />
        </Suspense>
      </div>
      <SlidesCommentsPanel />
      {!readOnly && (
        <Sheet
          open={panelMeta !== null}
          onOpenChange={(o) => {
            if (!o) setRightPanel(null);
          }}
        >
          <SheetContent
            side="bottom"
            className="max-h-[80dvh] gap-0 p-0 pb-[env(safe-area-inset-bottom,8px)]"
          >
            <SheetHeader className="border-b">
              <SheetTitle>{panelMeta?.title}</SheetTitle>
              <SheetDescription className="sr-only">
                {panelMeta?.description}
              </SheetDescription>
            </SheetHeader>
            <Suspense fallback={<Loader />}>
              {rightPanel === "theme" && store && (
                <ThemePanel
                  variant="sheet"
                  store={store}
                  currentMasterId={currentMasterId}
                  onClose={() => setRightPanel(null)}
                />
              )}
              {rightPanel === "format" && store && editor && (
                <FormatPanel
                  variant="sheet"
                  store={store}
                  editor={editor}
                  onClose={() => setRightPanel(null)}
                />
              )}
              {rightPanel === "motion" && store && editor && (
                <MotionPanel
                  variant="sheet"
                  store={store}
                  editor={editor}
                  onClose={() => setRightPanel(null)}
                />
              )}
            </Suspense>
          </SheetContent>
        </Sheet>
      )}
    </div>
    </SharedSlidesComments>
  );
}

/**
 * Shared PDF layout — mounts its own public-key YorkieProvider (anonymous
 * viewers) + the `pdf-<id>` DocumentProvider, and lays out a bare top bar
 * with the comment/presence controls, mirroring `SharedDocsLayout`. The PDF
 * bytes are fetched with the share token; comments + presence flow through
 * Yorkie.
 */
function SharedPdfLayout({
  resolved,
  token,
  presenceUser,
}: {
  resolved: ResolvedShareLink;
  token?: string;
  presenceUser: PdfPresenceUser;
}) {
  const readOnly = resolved.role === "viewer";
  return (
    <YorkieProvider
      rpcAddr={import.meta.env.VITE_YORKIE_RPC_ADDR}
      apiKey={import.meta.env.VITE_YORKIE_PUBLIC_KEY}
      metadata={{ userID: presenceUser.username }}
      authTokenInjector={token ? () => fetchYorkieShareToken(token) : undefined}
    >
      <PdfCollabProvider
        documentId={resolved.documentId}
        readOnly={readOnly}
        token={token}
        presenceUser={presenceUser}
      >
        <div className="flex h-app w-full flex-col">
          <header className="flex h-14 shrink-0 items-center justify-between border-b px-4">
            <div className="flex items-center gap-2">
              <h1 className="text-base font-medium">{resolved.title}</h1>
              {/* Deliberately NOT `SharedHeaderStatus`, which every other
                  shared layout uses. It would work here — the comment
                  `DocumentProvider` does wrap this header — but the owned PDF
                  route (`app/files/file-shell.tsx`) mounts no provider and
                  cannot have it, and one document type whose sync chip depends
                  on which URL you opened is worse than one with none. PDF is
                  uniformly out of scope; see docs/design/sync-status.md. */}
              {readOnly && (
                <span className="shrink-0 rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                  {sharedMessages().viewOnly}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <PdfHeaderActions />
              <UserPresence />
            </div>
          </header>
          <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
            <PdfCollabBody />
          </div>
        </div>
      </PdfCollabProvider>
    </YorkieProvider>
  );
}

/**
 * Shared layout for blob documents with no CRDT: rendered outside the
 * YorkieProvider entirely, since there is nothing to attach.
 *
 * `GenericFileView` tells the viewer to "Use Download in the header" — that
 * instruction is only true if the header actually has a download control, so
 * one is rendered here, mirroring `DownloadFileButton` in `file-detail.tsx`
 * (same icon-ghost-button treatment) but as a plain anchor at the
 * already-token-aware, permission-gated `fileUrl`, since an anonymous share
 * viewer can't use `downloadDocumentFile`'s `fetchWithAuth` call. For a
 * `file` document the backend sends `Content-Disposition: attachment`, so
 * this always saves the file regardless of origin. For an `image` document
 * the backend sends `inline`; in dev, frontend and backend are different
 * origins, so the `download` attribute is ignored there and the anchor just
 * navigates to the image — acceptable, since the viewer above already shows
 * it and the browser's own save works from there.
 */
function SharedBlobLayout({
  resolved,
  token,
}: {
  resolved: ResolvedShareLink;
  token?: string;
}) {
  return (
    <div className="flex h-app flex-col">
      <div className="flex h-12 shrink-0 items-center justify-between border-b px-4">
        <span className="font-medium">{resolved.title}</span>
        <Button asChild variant="ghost" size="icon">
          <a
            href={fileUrl(resolved.documentId, token)}
            download
            aria-label={sharedMessages().downloadFile}
            title={sharedMessages().downloadFile}
          >
            <Download className="h-4 w-4" />
          </a>
        </Button>
      </div>
      {resolved.type === "image" ? (
        <ImageViewer documentId={resolved.documentId} token={token} />
      ) : (
        <GenericFileView title={resolved.title} />
      )}
    </div>
  );
}

/**
 * A share link to a form. Respondents answer a form at its published `/r/`
 * link, not through a share link, and the builder needs workspace access, so
 * there is nothing to mount here: say where the form lives instead
 * (docs/design/forms/forms.md).
 */
function SharedFormLayout({ resolved }: { resolved: ResolvedShareLink }) {
  return (
    <div className="flex h-app flex-col">
      <div className="flex h-12 shrink-0 items-center border-b px-4">
        <span className="font-medium">{resolved.title}</span>
      </div>
      <div className="flex flex-1 items-center justify-center p-8">
        <div className="flex w-full max-w-sm flex-col items-center gap-4 rounded-lg border bg-background p-8 text-center">
          <ClipboardList
            className="h-12 w-12 text-type-form"
            strokeWidth={1.5}
            aria-hidden
          />
          <div className="min-w-0 w-full">
            <p className="font-medium">{sharedMessages().formTitle}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {sharedMessages().formBody}
            </p>
          </div>
          <Button asChild variant="outline">
            <Link to={`/q/${resolved.documentId}`}>
              {sharedMessages().formOpenInEditor}
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * How a shared document should be mounted.
 *
 * `pdf` has its own Yorkie-backed layout (comments + presence). `image` and
 * `file` are blobs with no CRDT at all, so they must mount NO Yorkie document
 * — before this existed they matched no branch and fell through to the
 * `sheet-<id>` fallback, rendering an empty spreadsheet over a real image.
 * `form` mounts nothing either: a share link is not how a form is answered.
 */
export function sharedBlobKind(
  type: string,
): "pdf" | "blob" | "form" | "crdt" {
  if (type === "pdf") return "pdf";
  if (type === "image" || type === "file") return "blob";
  if (type === "form") return "form";
  return "crdt";
}

/**
 * Which engine's image-URL seam a shared document type paints through.
 *
 * A workspace image is fetched over a plain image request that carries no
 * CRDT/Yorkie share credential, so an anonymous viewer needs the share
 * `?token=` appended to it (`ApiV1ImageReadController` accepts it; without it
 * the read is a 403). The stored `src` lives in the CRDT and is shared with
 * every other viewer and the author, so the token cannot be baked in at upload
 * time — each engine exposes a resolver applied at render time instead.
 *
 * Types absent from this map render no workspace image at all: pdf/image/file
 * are blobs served by `DocumentFileController`, which does its own share-token
 * check.
 */
const IMAGE_RESOLVER_INSTALLERS = new Map<
  string,
  (resolver: ((src: string) => string) | null) => void
>([
  // The slides engine renders both of these.
  ["slides", setSlidesImageUrlResolver],
  ["board", setSlidesImageUrlResolver],
  // The markdown preview's `<img>`.
  ["note", setNotesImageUrlResolver],
  // `image-object-layer`'s floating images.
  ["sheet", setSheetsImageUrlResolver],
  // The docs canvas's inline pictures. A doc's *owner*-inserted images still
  // sit on the unauthenticated legacy `/images/:id` route, which the resolver
  // leaves alone (`isTrustedWorkspaceImageUrl` matches only the workspace
  // path) — but one inserted through an editor share link is workspace-scoped,
  // and without this it 403s for every reader, its own author included.
  ["doc", setDocsImageUrlResolver],
]);

/**
 * Install the share-token image-URL resolver on whichever engine renders this
 * document type, for the lifetime of the shared mount.
 *
 * Installed in a commit-phase `useLayoutEffect`, not during render: a
 * render-phase mutation of a module-level singleton could be clobbered by an
 * abandoned/concurrent render. A layout effect is still early enough for every
 * engine here, because none of them can request an image during the same
 * commit: the slides canvas paints from a passive `useEffect` /
 * `requestAnimationFrame` (see slides-view) and all layout effects run before
 * any passive effect; the notes preview is built in a passive effect gated on
 * the Yorkie document having loaded (see notes-view); the docs canvas is
 * created in a passive effect gated on `didMount` (see docs-view) inside a
 * *child* of this component, and a child's passive effect still runs after
 * every layout effect, this one included; and the sheets image layer is behind
 * `lazyWithRetry()`, so its chunk cannot resolve before this commit
 * ends. So the token is in place before the first image load and no un-tokened
 * 403 is fired. Cleanup clears the singleton on unmount and pairs correctly
 * with StrictMode's dev mount→cleanup→remount.
 */
function useSharedImageTokenResolver(type: string, token?: string): void {
  // A `Map`, not an object literal: `type` is API-supplied, and a plain-object
  // lookup of e.g. `"constructor"` would walk the prototype chain and hand back
  // something callable that is not an installer.
  const install = IMAGE_RESOLVER_INSTALLERS.get(type);
  const resolver = useMemo(
    () =>
      token ? (src: string) => appendShareTokenToImageUrl(src, token) : null,
    [token],
  );
  useLayoutEffect(() => {
    if (!install || !resolver) return;
    install(resolver);
    return () => install(null);
  }, [install, resolver]);
}

/**
 * Names the shown document to every comment surface below, since this route
 * has a share token and no `:id` (docs/design/report-and-block.md): a
 * signed-in reader's blocks apply here too, and Report goes by the document
 * id with the token as their proof of access, never the token as the id.
 */
function SharedDocumentInner({
  resolved,
  token,
}: {
  resolved: ResolvedShareLink;
  token?: string;
}) {
  const commentDocument = useMemo(
    () => ({ documentId: resolved.documentId, shareToken: token }),
    [resolved.documentId, token],
  );
  return (
    <CommentDocumentContext.Provider value={commentDocument}>
      <SharedDocumentBody resolved={resolved} token={token} />
    </CommentDocumentContext.Provider>
  );
}

function SharedDocumentBody({
  resolved,
  token,
}: {
  resolved: ResolvedShareLink;
  token?: string;
}) {
  const { data: currentUser } = useQuery({
    queryKey: ["me", "optional"],
    queryFn: fetchMeOptional,
    retry: false,
  });

  // A stable per-session id for anonymous share viewers. Comment ownership
  // (CommentThreadCard's edit/delete gate) compares `author.userId ===
  // currentUserId`, so a shared `""` fallback would let every anonymous
  // editor-link guest edit and delete each other's comments. A unique id per
  // session scopes edit/delete to the guest's own comments.
  const anonUserId = useMemo(() => `anon-${randomUuid()}`, []);

  // Both viewer and editor share-link access count as a view; this mounts
  // once per SharedDocumentBody render (all document types, including the
  // early `pdf` return below), so exactly one session is recorded per visit.
  useViewAnalytics({ shareToken: token ?? "", enabled: Boolean(token) });

  // Images embedded in a slides / board document are fetched over a plain
  // image request that carries no share credential, so an anonymous viewer
  // would otherwise get 403s and an "Image unavailable" placeholder. Install
  // a resolver that appends this viewer's `?token=` to workspace image URLs
  // at render time. Called unconditionally (before the pdf/blob early returns
  // below) to keep hook order stable; it no-ops for types with no such image.
  useSharedImageTokenResolver(resolved.type, token);

  // SharedPdfLayout mounts its own YorkieProvider/DocumentProvider, and
  // SharedBlobLayout mounts no Yorkie document at all, so both must render
  // before the shared provider wrapper below rather than nested inside it
  // (nesting would create two competing Yorkie connections, or attach one
  // that has nothing to represent).
  const kind = sharedBlobKind(resolved.type);
  if (kind === "pdf") {
    return (
      <SharedPdfLayout
        resolved={resolved}
        token={token}
        presenceUser={{
          userId: currentUser?.id != null ? String(currentUser.id) : anonUserId,
          username: currentUser?.username || sharedMessages().anonymous,
          email: currentUser?.email || "",
          photo: currentUser?.photo || "",
        }}
      />
    );
  }
  if (kind === "blob") {
    return <SharedBlobLayout resolved={resolved} token={token} />;
  }
  if (kind === "form") {
    return <SharedFormLayout resolved={resolved} />;
  }

  const presence = {
    username: currentUser?.username || sharedMessages().anonymous,
    email: currentUser?.email || "",
    photo: currentUser?.photo || "",
  };

  // The Yorkie document key namespaces the three document types so a
  // shared share-link routes the client to the same Yorkie document the
  // owner is editing — `doc-{id}` / `slides-{id}` / `sheet-{id}` mirror
  // the namespacing used by the per-type detail routes.
  const docKey =
    resolved.type === "doc"
      ? `doc-${resolved.documentId}`
      : resolved.type === "slides"
      ? `slides-${resolved.documentId}`
      : resolved.type === "note"
      ? `note-${resolved.documentId}`
      : resolved.type === "board"
      ? `board-${resolved.documentId}`
      : `sheet-${resolved.documentId}`;

  return (
    <YorkieProvider
      rpcAddr={import.meta.env.VITE_YORKIE_RPC_ADDR}
      apiKey={import.meta.env.VITE_YORKIE_PUBLIC_KEY}
      metadata={{ userID: presence.username }}
      authTokenInjector={token ? () => fetchYorkieShareToken(token) : undefined}
    >
      {resolved.type === "doc" ? (
        <CollabDocumentProvider<YorkieDocsRoot>
          docKey={docKey}
          // A viewer must not seed the root. The SDK writes every
          // `initialRoot` key the document does not already have, on each
          // attach — so a viewer opening a share link to a never-edited
          // document created `content` and `comments` from their own client.
          // Nothing a viewer can do needs either key: every `root.comments`
          // read is existence-guarded (`yorkie-comment-store.ts`), an
          // editor's first comment creates the container lazily, and viewers
          // cannot add comments at all. The LWW argument for seeding
          // `comments` is about two *editors* racing on the first comment,
          // and editors still seed.
          initialRoot={docsInitialRootForRole(resolved.role)}
          initialPresence={presence}
          enableDevtools={import.meta.env.DEV}
        >
          <SharedDocsLayout resolved={resolved} token={token} />
        </CollabDocumentProvider>
      ) : resolved.type === "slides" ? (
        <CollabDocumentProvider<Partial<YorkieSlidesRoot>>
          docKey={docKey}
          initialRoot={{}}
          initialPresence={presence}
          enableDevtools={import.meta.env.DEV}
        >
          <SharedSlidesLayout resolved={resolved} token={token} />
        </CollabDocumentProvider>
      ) : resolved.type === "note" ? (
        <CollabDocumentProvider<Partial<YorkieNotesRoot>>
          docKey={docKey}
          initialRoot={notesInitialRootForRole(resolved.role)}
          initialPresence={{
            ...presence,
            color: noteUserColor(presence.username),
            name: presence.username,
            selection: null,
            cursor: null,
          }}
          enableDevtools={import.meta.env.DEV}
        >
          <SharedNotesLayout resolved={resolved} token={token} />
        </CollabDocumentProvider>
      ) : resolved.type === "board" ? (
        <CollabDocumentProvider<Partial<YorkieBoardRoot>>
          docKey={docKey}
          initialRoot={boardInitialRootForRole(resolved.role)}
          initialPresence={{
            ...presence,
            selectedElementIds: [],
            cursor: null,
          }}
          enableDevtools={import.meta.env.DEV}
        >
          <SharedBoardLayout resolved={resolved} />
        </CollabDocumentProvider>
      ) : (
        <CollabDocumentProvider
          docKey={docKey}
          initialRoot={sheetsInitialRootForRole(resolved.role)}
          initialPresence={{ ...presence, readsSparseAxis: true }}
          enableDevtools={import.meta.env.DEV}
        >
          <SharedDocumentLayout resolved={resolved} token={token} />
        </CollabDocumentProvider>
      )}
    </YorkieProvider>
  );
}

/**
 * The shared-document view for a given token.
 *
 * Split from the route component so a caller that already *has* a token can
 * mount the real read-only viewer — which is how the template gallery embeds
 * a preview at `/t/:id` instead of sending the visitor to a second tab
 * (docs/design/template-gallery.md). The coupling to the router was one line;
 * everything below already took `token` as a prop.
 */
export function SharedDocumentByToken({ token }: { token?: string }) {
  // A share link is a live capability, not a fact settled at page load: it can
  // be revoked, expire, or be downgraded from `editor` to `viewer` while the
  // tab sits open. Everything downstream reads its authority off `resolved`
  // — `readOnly` here, and through it the docs editor's read-only wrapper.
  // That wrapper is a client-side affordance, not the security boundary: per
  // -document write authority is enforced server-side by the Yorkie auth
  // webhook, which a deployment must switch out of its default shadow mode
  // (`YORKIE_AUTH_WEBHOOK_ENFORCE=true`) for a downgrade or a revocation to
  // actually stop a write. What re-resolving buys is that the *client* stops
  // presenting authority it no longer has: resolved exactly once, the view
  // could only ever loosen, never tighten. So re-resolve it periodically and
  // on tab focus (react-query pauses the interval while the tab is hidden,
  // and its structural sharing keeps `resolved`'s identity stable when
  // nothing changed, so an unchanged link re-renders nothing).
  //
  // A revoked or expired link now closes the view rather than being carried
  // for the tab's lifetime — but only when the server *said so*. See
  // {@link isShareLinkResolveFatal}: react-query keeps `data` while reporting
  // `error` on a background refetch, so treating any failure as fatal tore
  // down a live editing session on the first offline blip that outlasted the
  // retry.
  const {
    data: resolved,
    error,
    isLoading,
  } = useQuery({
    queryKey: ["share-link", "resolve", token],
    queryFn: () => resolveShareLink(token as string),
    enabled: Boolean(token),
    refetchInterval: SHARE_LINK_REVALIDATE_MS,
    refetchOnWindowFocus: true,
    staleTime: 0,
    retry: shouldRetryShareLinkResolve,
  });

  if (token && isLoading) {
    return <Loader />;
  }

  // Close the view when the link never resolved at all, or when a re-resolve
  // came back as a *verdict* on the link. A transient failure keeps the last
  // good `resolved` and the interval keeps trying. Both decisions live in
  // `share-links.ts` so they are covered by tests rather than by mounting
  // this component and every provider under it — see
  // {@link isShareLinkResolveFatal}.
  const fatal = isShareLinkResolveFatal(error, resolved);

  if (!token || fatal || !resolved) {
    // A share link is handed to people who may have no account, so a dead
    // one is a brand page (logo, sign in, a way home) rather than a bare
    // sentence on white. The server's verdict ("Share link has expired") is
    // written for a reader; anything else falls back.
    const t = sharedMessages();
    const message = token
      ? userFacingError(error, t.linkInvalid)
      : t.linkMissingToken;
    return (
      <MarketingPage>
        <BrandNotice
          title={t.linkUnavailable}
          actions={
            <WbButton asChild variant="primary">
              <Link to="/">{t.goHome}</Link>
            </WbButton>
          }
        >
          {/[.!?]$/.test(message) ? message : `${message}.`}{" "}
          {t.askForNewLink}
        </BrandNotice>
      </MarketingPage>
    );
  }

  return <SharedDocumentInner resolved={resolved} token={token} />;
}

/**
 * Renders the SharedDocument component — the `/shared/:token` route.
 */
export function SharedDocument() {
  const { token } = useParams<{ token: string }>();
  return <SharedDocumentByToken token={token} />;
}

export default SharedDocument;
