import { createDocumentSelector } from "@yorkie-js/react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { ChunkBoundary } from "@/components/chunk-boundary";
import { fetchMe } from "@/api/auth";
import { fetchDocument } from "@/api/documents";
import { useDocumentRename } from "@/hooks/use-document-rename";
import { toast } from "sonner";
import { Loader } from "@/components/loader";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { useDocumentListPath } from "@/app/files/use-documents-path";
import { HeaderPanelToggle, SiteHeader } from "@/components/site-header";
import {
  restoreChatPanel,
  useRememberChatPanel,
} from "@/components/use-right-panels";
import { ShareDialog } from "@/components/share-dialog";
import { UserPresence } from "@/components/user-presence";
import { usePresenceUpdater } from "@/hooks/use-presence-updater";
import { useWorkspaceNavItems } from "@/hooks/use-workspace-nav-items";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import { ChatPanelProvider } from "@/components/chat/chat-panel-provider";
import { ChatPanelToggle, LazyChatPanel } from "@/components/chat/chat-panel-slot";
import { useAutoCollapseSidebar } from "@/hooks/use-auto-collapse-sidebar";
import { IconHistory } from "@tabler/icons-react";
import type { YorkieSlidesRoot } from "@/types/slides-document";
import type { SlidesPresence } from "@/types/users";
import { MobileSlidesView } from "./mobile-slides-view";
import { SlidesView, type SlidesEditor } from "./slides-view";
import { usePhoneSlides, useSlidesPhoneMode } from "./slides-phone";
import { SlidesToolbar } from "./toolbar";
import { SlidesPresentationMode } from "./slides-presentation-mode";
import { PresentButton } from "./slides-present-button";
import { SlidesExportButton } from "./slides-export-button";
import { uploadImageFile } from "../spreadsheet/image-upload";
import { insertImageOnSlide } from "./insert-image";
import { ThemePanel } from "./theme-panel";
import { useSlideTheme } from "./use-slide-theme";
import { FormatPanel } from "./format-panel";
import { MotionPanel } from "./motion-panel";
import { BackgroundSidePanel } from "./background-side-panel";
import { LazyHistoryPanel as HistoryPanel } from "@/components/history/history-panel-lazy";
import {
  EditingChrome,
  PreviewSurface,
} from "@/components/history/preview-surface";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { YorkieSlidesStore } from "./yorkie-slides-store";
import {
  SlidesMemoryContext,
  useRestoreRemount,
  useSlidesMemory,
  type SlidesMemory,
} from "./slides-view-memory";
import type { ZoomController } from "@/app/shared/zoom/zoom-controller";
import { usePersistedZoom } from "@/app/shared/zoom/zoom-persistence";
import {
  createSlidesZoomController,
  deviceSlidesZoomRange,
} from "./slides-zoom";
import { CollabDocumentProvider } from "@/components/collab-document-provider";
import { setPageTitle } from "@/lib/page-title";
import { slidesMessages } from "./slides.messages";
import {
  SlidesCommentsPanel,
  SlidesCommentsToggle,
} from "./comments/slides-comments-panel";
import { SlidesCommentsProvider } from "./comments/slides-comments-provider";
import {
  workspaceDocumentsPath,
  workspaceHomePath,
} from "@/app/workspaces/workspace-paths";

// Lazy: `revision-preview.tsx` statically imports all three of
// @wafflebase/sheets, @wafflebase/slides and @wafflebase/notes (it mounts
// whichever engine a preview needs), so an eager import here would pull the
// other two engines into this slides route's own chunk for a feature almost
// never opened.
const RevisionPreviewOverlay = lazyWithRetry(() =>
  import("@/components/history/revision-preview").then((module) => ({
    default: module.RevisionPreviewOverlay,
  })),
);

/**
 * Selector-based `useDocument`. A bare `useDocument()` is
 * `useSelector(store)` with no selector and `Object.is` equality, and the
 * store rebuilds its whole state object on every root change *and* every
 * presence event — so subscribing to it here re-rendered `AppSidebar`,
 * `SiteHeader`, `UserPresence` and the entire morphing `SlidesToolbar` on
 * every keystroke and every peer cursor move. Only `SlidesView` used to
 * subscribe, and `board-view.tsx`'s `shouldPublish` gate is sized for that
 * old set. This layout only ever needed the stable `doc` handle (for
 * `clearHistory()` after a restore), which never changes identity, so the
 * selector form costs it nothing.
 */
const useSlidesDocSelector = createDocumentSelector<
  YorkieSlidesRoot,
  SlidesPresence
>();

/**
 * Initial Yorkie document root for a new slides presentation.
 * The root shape is fully populated lazily by `ensureSlidesRoot` on
 * first mount, so we only seed an empty root here.
 */
function initialSlidesRoot(): Partial<YorkieSlidesRoot> {
  return {};
}

/**
 * Resolve the slide id where a fresh presentation session should start.
 * `from === "first"` always returns the deck's first slide. `from ===
 * "current"` prefers the editor's active slide, falling back to the
 * first slide when the editor hasn't broadcast a selection yet (e.g.,
 * the user hit Cmd+Enter before clicking anywhere). Returns undefined
 * for an empty deck — the caller guards on that before mounting the
 * presenter.
 */
function resolveStartSlideId(
  store: YorkieSlidesStore,
  from: "current" | "first",
  editor: SlidesEditor | null,
  memory?: SlidesMemory | null,
): string | undefined {
  const slides = store.read().slides;
  if (slides.length === 0) return undefined;
  if (from === "first") return slides[0].id;
  // A phone reading the deck has no editor; `memory` follows its slide.
  const remembered = slides.find((s) => s.id === memory?.slideId)?.id;
  return editor?.getCurrentSlideId() ?? remembered ?? slides[0].id;
}

/**
 * SlidesLayout — dispatches between the desktop chrome and the
 * read-only mobile shell based on viewport width, and owns the
 * shared document-not-found / permission guard that both branches
 * rely on. Hoisting the metadata fetch up here keeps mobile from
 * silently attaching to a Yorkie doc for an id the backend has
 * already rejected (without this, navigating to /p/<bad-id> on
 * mobile would create an empty deck instead of redirecting away).
 *
 * The mobile branch intentionally skips the desktop sidebar, site
 * header, toolbar, and SlidesView so a phone gets the
 * entire vertical space for the slide canvas (see
 * docs/design/slides/slides-mobile-view.md).
 *
 * Crossing the breakpoint (a window resize, or a foldable folding)
 * remounts the whole editor, so the current slide and selection live in
 * `viewMemory` here, above the swap: the outgoing view commits any open
 * text edit and saves them; the incoming one reopens on them.
 */
function SlidesLayout({ documentId }: { documentId: string }) {
  const isMobile = usePhoneSlides();
  const viewMemory = useSlidesMemory();
  const navigate = useNavigate();

  const {
    data: documentData,
    isError: isDocumentError,
    isLoading: isDocumentLoading,
  } = useQuery({
    queryKey: ["document", documentId],
    queryFn: () => fetchDocument(documentId),
    retry: false,
  });

  const { data: workspaces = [] } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
  });

  // Resolve the fallback workspace slug for the redirect target, so
  // a not-found redirect lands the user back on their workspace's
  // document list rather than the global /documents page when
  // possible.
  const fallbackSlug =
    workspaces.find((w) => w.id === documentData?.workspaceId)?.slug ??
    workspaces[0]?.slug;

  useEffect(() => {
    if (isDocumentError) {
      toast.error(slidesMessages().documentNotFound);
      navigate(
        fallbackSlug ? workspaceDocumentsPath(fallbackSlug) : "/documents",
        { replace: true },
      );
    }
  }, [isDocumentError, navigate, fallbackSlug]);

  // Gate the mount on the document existence check. Without this gate
  // both branches would mount during the loading window, kicking off
  // a Yorkie attach for the requested id before the backend has had
  // a chance to confirm the user is allowed to read it — a peer who
  // already had the deck open would briefly leak its contents
  // through the Yorkie subscription. Holding both branches behind
  // the loader closes that window; the error branch returns null
  // because the useEffect above is already racing toward the
  // redirect.
  if (isDocumentLoading) return <Loader />;
  if (isDocumentError) return null;

  return (
    <SlidesMemoryContext.Provider value={viewMemory}>
      {isMobile ? (
        <MobileSlidesLayout documentId={documentId} />
      ) : (
        <DesktopSlidesLayout documentId={documentId} />
      )}
    </SlidesMemoryContext.Provider>
  );
}

/**
 * DesktopSlidesLayout — sidebar + header chrome around the slides editor.
 * Mirrors `DocsLayout` so the three document types share a single
 * visual language.
 */
function DesktopSlidesLayout({ documentId }: { documentId: string }) {
  const msg = slidesMessages();
  usePresenceUpdater();
  // Below 1280px the app sidebar would leave the slide ~295px between the
  // thumbnail rail and the Format panel; Google Slides has no app sidebar.
  const sidebar = useAutoCollapseSidebar();
  const doc = useSlidesDocSelector((s) => s.doc);
  const [editor, setEditor] = useState<SlidesEditor | null>(null);
  const [store, setStore] = useState<YorkieSlidesStore | null>(null);
  // One panel at a time on the right, chat included: a union already gives
  // chat the slot to itself, which is what `useRightPanels` does for the
  // editors that dock comments and history side by side.
  type RightPanel =
    | "theme"
    | "format"
    | "motion"
    | "background"
    | "history"
    | "comments"
    | "chat"
    | null;
  const [rightPanel, setRightPanel] = useState<RightPanel>(() =>
    restoreChatPanel(false) ? "chat" : null,
  );
  useRememberChatPanel(rightPanel === "chat");
  const setChatOpen = useCallback(
    (open: boolean) =>
      setRightPanel((p) => (open ? "chat" : p === "chat" ? null : p)),
    [],
  );
  const setCommentsOpen = useCallback(
    (open: boolean) =>
      setRightPanel((p) => (open ? "comments" : p === "comments" ? null : p)),
    [],
  );
  const [previewRevisionId, setPreviewRevisionId] = useState<string | null>(null);
  // Bumped on restore to remount SlidesView, rebuilding its editor state
  // against the restored root (it reopens via `viewMemory`, which drops a
  // slide or element the restore removed, and discards rather than
  // commits a text edit open at restore time). `doc.clearHistory()`
  // separately drops the Yorkie undo stack — a restore replaces the whole
  // root, so the old stack describes a document that no longer exists.
  const [historyResetToken, remountAfterRestore] = useRestoreRemount();
  const handleHistoryRestored = useCallback(() => {
    try {
      doc?.clearHistory();
    } catch {
      // Best-effort: the document may already be detached.
    }
    remountAfterRestore();
  }, [doc, remountAfterRestore]);
  // Session-scoped zoom controller shared between SlidesView (drives
  // refitCanvas) and SlidesToolbar (renders the dropdown). useRef
  // keeps identity stable so the SlidesView mount effect's captured
  // controller stays valid across the lifetime of this layout. On a
  // tablet its ceiling is the touch canvas budget (`slidesZoomRange`).
  const zoomControllerRef = useRef<ZoomController>(
    createSlidesZoomController(undefined, deviceSlidesZoomRange(false)),
  );
  // This viewer's last zoom for this deck on this kind of device.
  usePersistedZoom(zoomControllerRef.current, {
    docType: "slides",
    docId: documentId,
  });
  const { currentMasterId, activeTheme } = useSlideTheme(store, editor);
  // `presentingFrom` is the present-mode state machine: null while
  // editing, 'current' | 'first' while a session is mounted. Flipping
  // to a non-null value mounts <SlidesPresentationMode>; the presenter's
  // onExit flips it back to null.
  const [presentingFrom, setPresentingFrom] = useState<
    "current" | "first" | null
  >(null);
  // Canvas layout-editing mode (PR3 theme builder): the layout id being
  // edited, or null while editing slides normally. Entered from the Theme
  // panel's Customize tab; SlidesView swaps the rail + canvas accordingly.
  const [layoutEditTarget, setLayoutEditTarget] = useState<string | null>(null);
  // Mirror the deck size so the Present button can disable itself when
  // the deck momentarily holds zero slides (before the editor seeds its
  // initial slide). Re-evaluated on every store change.
  const [slideCount, setSlideCount] = useState(0);

  useEffect(() => {
    if (!store) {
      setSlideCount(0);
      return;
    }
    setSlideCount(store.getSlideCount());
    return store.onChange(() => {
      setSlideCount(store.getSlideCount());
    });
  }, [store]);

  const handleStartPresentation = useCallback(
    (from: "current" | "first") => {
      if (!store) return;
      if (store.read().slides.length === 0) return;
      setPresentingFrom(from);
    },
    [store],
  );

  // Enter layout-edit mode on the current slide's layout (falling back to
  // the first slide's, then 'title-body'), so the user starts editing the
  // layout they were just looking at.
  const handleEditLayouts = useCallback(() => {
    if (!store) return;
    // Already editing a layout — don't recompute the target from the
    // synthetic current slide (which would jump to the first slide's
    // layout). The rail drives switching while a session is live.
    if (layoutEditTarget) return;
    const doc = store.read();
    const currentId = editor?.getCurrentSlideId();
    const current = doc.slides.find((s) => s.id === currentId);
    setLayoutEditTarget(
      current?.layoutId ?? doc.slides[0]?.layoutId ?? "title-body",
    );
  }, [store, editor, layoutEditTarget]);

  // Clean up stale pointer-events on body left by Radix Sheet from a
  // previous route (e.g. Layout's mobile sidebar unmounting mid-animation).
  useEffect(() => {
    document.body.style.removeProperty("pointer-events");
    return () => {
      document.body.style.removeProperty("pointer-events");
    };
  }, []);

  const navigate = useNavigate();

  // The not-found / permission redirect lives in `SlidesLayout` (the
  // parent) so the mobile branch enforces the same guard. The query
  // call below reuses react-query's cache — same key as the parent's
  // — so no second network request is issued.
  const { data: documentData } = useQuery({
    queryKey: ["document", documentId],
    queryFn: () => fetchDocument(documentId),
    retry: false,
  });

  useEffect(() => {
    setPageTitle(
      documentData?.title
        ? `${documentData.title} — Wafflebase`
        : "Wafflebase",
    );
  }, [documentData?.title]);

  const { data: workspaces = [] } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
  });

  // Re-reads the same cached ["me"] entry SlidesDetail already populated
  // (react-query dedupes on the key) — needed for the history panel's
  // userId, which is not otherwise threaded down to this layout.
  const { data: currentUser } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  const currentWorkspace = workspaces.find(
    (w) => w.id === documentData?.workspaceId,
  );
  const workspaceSlug = currentWorkspace?.slug;
  // Where a phone's Back goes from a deep link (`SiteHeader` `backTo`).
  const documentsPath = useDocumentListPath(documentData);

  const items = useWorkspaceNavItems(workspaceSlug);

  const handleWorkspaceChange = useCallback(
    (slug: string) => navigate(workspaceHomePath(slug)),
    [navigate],
  );

  const handleRenameDocument = useDocumentRename(documentId);

  // The single source of truth for "a preview is covering the canvas", read
  // by both halves of the containment: `EditingChrome` (which removes the
  // toolbar) and `PreviewSurface` (which covers the canvas). One expression
  // so the two can never disagree — chrome removed with no preview painted,
  // or a preview painted over a live toolbar.
  const previewing = Boolean(previewRevisionId && currentUser);

  // Upload pipeline: wraps the workspace image API to match the shape
  // expected by SlidesToolbar (and insert-image / replace-image helpers).
  const workspaceId = documentData?.workspaceId;
  const uploadFn = useCallback(
    async (file: File): Promise<{ url: string; w: number; h: number }> => {
      if (!workspaceId) throw new Error("Workspace not loaded yet");
      const result = await uploadImageFile(file, workspaceId);
      return { url: result.url, w: result.width, h: result.height };
    },
    [workspaceId],
  );

  // Opens a file picker and inserts the chosen image into the current slide.
  const handleImagePick = useCallback(async () => {
    if (!store || !workspaceId) return;
    const slideId = editor?.getCurrentSlideId();
    if (!slideId) return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        await insertImageOnSlide({ store, slideId, file, upload: uploadFn });
      } catch (err) {
        console.error("Failed to insert image", err);
        toast.error(slidesMessages().insertImageFailed);
      }
    };
    input.click();
  }, [store, editor, uploadFn, workspaceId]);

  return (
    <ChatPanelProvider
      workspaceId={documentData?.workspaceId}
      open={rightPanel === "chat"}
      onOpenChange={setChatOpen}
      available={!previewing}
    >
    <SlidesCommentsProvider
      doc={doc}
      store={store}
      documentId={documentId}
      workspaceId={workspaceId}
      user={currentUser}
      // The live deck is behind the revision being previewed.
      readOnly={previewing}
      panel={[rightPanel === "comments", setCommentsOpen]}
    >
    <SidebarProvider
      open={sidebar.open}
      onOpenChange={sidebar.onOpenChange}
    >
      <AppSidebar
        variant="inset"
        items={items}
        workspaces={workspaces}
        currentWorkspace={currentWorkspace}
        onWorkspaceChange={handleWorkspaceChange}
      />
      <SidebarInset>
        {/* Withheld while previewing for the same reason as the sheet host's:
            committing the title input is a `PATCH /documents/:id` on the LIVE
            document, and neither `PreviewSurface` nor `EditingChrome` reaches
            this half of the header. */}
        <SiteHeader
          title={documentData?.title ?? msg.loading}
          backTo={documentsPath}
          editable={!previewing}
          syncStatus
          onRename={previewing ? undefined : handleRenameDocument}
          actions={{
            primary: (
              <PresentButton
                disabled={!store || slideCount === 0}
                onStart={handleStartPresentation}
              />
            ),
            comments: <SlidesCommentsToggle />,
            history: (
              <HeaderPanelToggle
                icon={IconHistory}
                panel="history"
                pressed={rightPanel === "history"}
                onPressedChange={() =>
                  setRightPanel((p) => (p === "history" ? null : "history"))
                }
              />
            ),
            // Withheld during a preview, as the panel is: "Send to chat"
            // reads the live selection the preview is covering.
            chat: previewing ? null : <ChatPanelToggle workspaceId={documentData?.workspaceId} documentId={documentId} />,
            export: (
              <SlidesExportButton
                store={store}
                title={documentData?.title ?? msg.fallbackTitle}
                documentId={documentId}
                disabled={!store || slideCount === 0}
              />
            ),
            share: <ShareDialog documentId={documentId} />,
            presence: <UserPresence />,
          }}
        />
        <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
          {/* The toolbar stays full-width above the panel row — pulling it
              into the covered surface would narrow it by the panel's 288px
              whenever one is open — so a preview contains it by REMOVING it
              instead. See `EditingChrome`. */}
          <EditingChrome previewing={previewing}>
            <SlidesToolbar
              editor={editor}
              store={store}
              theme={activeTheme}
              onImagePick={handleImagePick}
              upload={uploadFn}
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
              onToggleBackgroundPanel={() =>
                setRightPanel((p) => (p === "background" ? null : "background"))
              }
              backgroundPanelOpen={rightPanel === "background"}
              zoomController={zoomControllerRef.current}
            />
            {layoutEditTarget && (
              <div className="flex items-center justify-between gap-2 border-b bg-muted/50 px-4 py-1.5 text-xs">
                <span className="text-muted-foreground">
                  {msg.layoutEditing}
                </span>
                <button
                  type="button"
                  onClick={() => setLayoutEditTarget(null)}
                  className="focus-ring shrink-0 rounded border bg-background px-2 py-1 font-medium hover:bg-muted"
                >
                  {msg.done}
                </button>
              </div>
            )}
          </EditingChrome>
          <div className="flex flex-1 min-h-0 overflow-hidden">
            <PreviewSurface
              preview={
                previewing && previewRevisionId && currentUser ? (
                  <ChunkBoundary fallback={null}>
                    <RevisionPreviewOverlay
                      revisionId={previewRevisionId}
                      type="slides"
                      userId={currentUser.id}
                      onClose={() => setPreviewRevisionId(null)}
                      onRestored={handleHistoryRestored}
                    />
                  </ChunkBoundary>
                ) : null
              }
            >
              <SlidesView
                key={historyResetToken}
                onEditorReady={setEditor}
                onStoreReady={setStore}
                onStartPresentation={handleStartPresentation}
                documentId={documentId}
                zoomController={zoomControllerRef.current}
                presenting={presentingFrom !== null}
                uploadImage={uploadFn}
                layoutEditTarget={layoutEditTarget}
                onLayoutEditTargetChange={setLayoutEditTarget}
              />
            </PreviewSurface>
            {rightPanel === "theme" && store && (
              <ThemePanel
                store={store}
                currentMasterId={currentMasterId}
                onClose={() => setRightPanel(null)}
                onEditLayouts={handleEditLayouts}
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
            {rightPanel === "background" && store && editor && activeTheme && (
              <BackgroundSidePanel
                store={store}
                editor={editor}
                theme={activeTheme}
                upload={uploadFn}
                onClose={() => setRightPanel(null)}
              />
            )}
            {rightPanel === "history" && currentUser && (
              <HistoryPanel
                userId={currentUser.id}
                onClose={() => setRightPanel(null)}
                onPreview={setPreviewRevisionId}
                onRestored={handleHistoryRestored}
                refreshKey={historyResetToken}
              />
            )}
            <SlidesCommentsPanel />
            {rightPanel === "chat" && !previewing && documentData && (
              <LazyChatPanel
                workspaceId={documentData.workspaceId}
                documentId={documentId}
              />
            )}
          </div>
        </div>
      </SidebarInset>
      {presentingFrom &&
        store &&
        (() => {
          // resolveStartSlideId returns undefined when the deck is
          // empty. `presentingFrom` is gated on the empty-deck check
          // in `handleStartPresentation`, but a remote peer can empty
          // the deck between `setPresentingFrom(...)` and the next
          // render — the conditional would otherwise reach here with
          // an undefined start id. Guard explicitly instead of using
          // a non-null assertion.
          const startSlideId = resolveStartSlideId(
            store,
            presentingFrom,
            editor,
          );
          if (!startSlideId) return null;
          return (
            <SlidesPresentationMode
              store={store}
              documentId={documentId}
              startSlideId={startSlideId}
              onExit={() => {
                // The presenter calls onExit for several reasons (Esc, end-
                // screen click, native fullscreen exit, empty deck). We
                // can't ask which — but if the deck is empty right now,
                // the empty-deck branch of setDocument is what called us.
                if (store.read().slides.length === 0) {
                  toast.info(msg.presentationEnded);
                }
                setPresentingFrom(null);
              }}
            />
          );
        })()}
    </SidebarProvider>
    </SlidesCommentsProvider>
    </ChatPanelProvider>
  );
}

/**
 * MobileSlidesLayout — same chrome as `DesktopSlidesLayout` (sidebar
 * drawer + SiteHeader + SlidesToolbar) but mounts `MobileSlidesView`
 * instead of `SlidesView` for the canvas. The toolbar collapses to its
 * mobile branch (undo/redo + SlideGroup + overflow) inside
 * `SlidesToolbar` based on `usePhoneSlides()`.
 *
 * Keep in sync with `DesktopSlidesLayout` for the workspace + rename +
 * Present + theme state — the two diverge only in the canvas mount and
 * the absence of the theme panel side-drawer (mobile defers that to
 * Phase B-1). When this drift grows, extract a `useSlidesShellState`
 * hook (todo: `docs/tasks/active/20260519-slides-mobile-shell-todo.md`).
 */
function MobileSlidesLayout({ documentId }: { documentId: string }) {
  const msg = slidesMessages();
  usePresenceUpdater();
  const phone = useSlidesPhoneMode(true);
  const viewMemory = useContext(SlidesMemoryContext);
  // On its side a phone is wide enough for the docked sidebar.
  const sidebar = useAutoCollapseSidebar();
  const [editor, setEditor] = useState<SlidesEditor | null>(null);
  const [store, setStore] = useState<YorkieSlidesStore | null>(null);
  const [presentingFrom, setPresentingFrom] = useState<
    "current" | "first" | null
  >(null);
  const [slideCount, setSlideCount] = useState(0);
  // Which design/format panel is open as a bottom sheet. Mirrors the
  // desktop `rightPanel` side-drawer state machine, but the panels render
  // inside a `Sheet` instead of docking next to the canvas.
  // Chat joins the union so it shares the bottom of the screen with the
  // design sheets one at a time; it draws its own sheet (`ChatPanel`).
  // Comments draw their own sheet too (`CommentSidePanel`).
  type RightPanel =
    | "theme"
    | "format"
    | "motion"
    | "background"
    | "comments"
    | "chat"
    | null;
  const [rightPanel, setRightPanel] = useState<RightPanel>(null);
  // Recorded but never restored: on a phone chat is a sheet over the deck.
  useRememberChatPanel(rightPanel === "chat");
  const setChatOpen = useCallback(
    (open: boolean) =>
      setRightPanel((p) => (open ? "chat" : p === "chat" ? null : p)),
    [],
  );
  const setCommentsOpen = useCallback(
    (open: boolean) =>
      setRightPanel((p) => (open ? "comments" : p === "comments" ? null : p)),
    [],
  );
  const panelMeta =
    rightPanel && rightPanel !== "chat" && rightPanel !== "comments"
      ? msg.mobilePanels[rightPanel]
      : null;
  // The phone canvas's zoom, shared by `MobileSlidesView` (pinch,
  // double-tap, Fit chip) and the toolbar's ⋮ menu, and remembered per
  // viewer and deck like the desktop one.
  const zoomControllerRef = useRef<ZoomController>(
    createSlidesZoomController(undefined, deviceSlidesZoomRange(true)),
  );
  usePersistedZoom(zoomControllerRef.current, {
    docType: "slides",
    docId: documentId,
  });
  // Mirror the active theme so the Format sheet's theme-bound pickers
  // (shape fill, text color, font family) get a non-null Theme to
  // resolve against. Without this they are gated behind a `!theme`
  // disabled state and silently no-op for mobile users.
  const { currentMasterId, activeTheme } = useSlideTheme(store, editor);

  useEffect(() => {
    if (!store) {
      setSlideCount(0);
      return;
    }
    setSlideCount(store.getSlideCount());
    return store.onChange(() => {
      setSlideCount(store.getSlideCount());
    });
  }, [store]);

  const handleStartPresentation = useCallback(
    (from: "current" | "first") => {
      if (!store) return;
      if (store.read().slides.length === 0) return;
      setPresentingFrom(from);
    },
    [store],
  );

  // Clean up stale pointer-events on body left by Radix Sheet from a
  // previous route (e.g. Layout's mobile sidebar unmounting mid-animation).
  useEffect(() => {
    document.body.style.removeProperty("pointer-events");
    return () => {
      document.body.style.removeProperty("pointer-events");
    };
  }, []);

  const navigate = useNavigate();
  const doc = useSlidesDocSelector((s) => s.doc);
  // The entry `SlidesDetail` already populated.
  const { data: currentUser } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  const { data: documentData } = useQuery({
    queryKey: ["document", documentId],
    queryFn: () => fetchDocument(documentId),
    retry: false,
  });

  useEffect(() => {
    setPageTitle(
      documentData?.title
        ? `${documentData.title} — Wafflebase`
        : "Wafflebase",
    );
  }, [documentData?.title]);

  const { data: workspaces = [] } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
  });

  const currentWorkspace = workspaces.find(
    (w) => w.id === documentData?.workspaceId,
  );
  const workspaceSlug = currentWorkspace?.slug;
  // Where a phone's Back goes from a deep link (`SiteHeader` `backTo`).
  const documentsPath = useDocumentListPath(documentData);

  const items = useWorkspaceNavItems(workspaceSlug);

  const handleWorkspaceChange = useCallback(
    (slug: string) => navigate(workspaceHomePath(slug)),
    [navigate],
  );

  const handleRenameDocument = useDocumentRename(documentId);

  // Image upload pipeline. Mobile toolbar does not surface an Insert
  // Image entry in Phase B-0, but the SlidesToolbar prop signature
  // expects an `upload` function regardless — pass the same workspace
  // pipeline desktop uses so future toolbar items wire up for free.
  const workspaceId = documentData?.workspaceId;
  const uploadFn = useCallback(
    async (file: File): Promise<{ url: string; w: number; h: number }> => {
      if (!workspaceId) throw new Error("Workspace not loaded yet");
      const result = await uploadImageFile(file, workspaceId);
      return { url: result.url, w: result.width, h: result.height };
    },
    [workspaceId],
  );

  const handleImagePick = useCallback(async () => {
    if (!store || !workspaceId) return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = async () => {
      // Resolve the slide AFTER the picker returns — the user could
      // have swiped to a different slide while the native picker UI
      // was open, and inserting into the slide that was current at
      // open-time would surprise them.
      const slideId = editor?.getCurrentSlideId();
      if (!slideId) return;
      const file = input.files?.[0];
      if (!file) return;
      try {
        await insertImageOnSlide({ store, slideId, file, upload: uploadFn });
      } catch (err) {
        console.error("Failed to insert image", err);
        toast.error(slidesMessages().insertImageFailed);
      }
    };
    input.click();
  }, [store, editor, uploadFn, workspaceId]);

  return (
    <ChatPanelProvider
      workspaceId={documentData?.workspaceId}
      open={rightPanel === "chat"}
      onOpenChange={setChatOpen}
    >
    <SlidesCommentsProvider
      doc={doc}
      store={store}
      documentId={documentId}
      workspaceId={workspaceId}
      user={currentUser}
      panel={[rightPanel === "comments", setCommentsOpen]}
    >
    <SidebarProvider
      open={sidebar.open}
      onOpenChange={sidebar.onOpenChange}
    >
      <AppSidebar
        variant="inset"
        items={items}
        workspaces={workspaces}
        currentWorkspace={currentWorkspace}
        onWorkspaceChange={handleWorkspaceChange}
      />
      <SidebarInset>
        {/* No rename withholding here, unlike `DesktopSlidesLayout` above:
            this layout wires no history panel, so no preview can be open
            behind this header. */}
        {/* On a phone's side the keyboard leaves room for the toolbar and one
            line of text, unless the header holds the field being typed in. */}
        <div className="contents not-focus-within:in-data-keyboard:[@media(max-height:500px)]:hidden">
          <SiteHeader
            title={documentData?.title ?? msg.loading}
            backTo={documentsPath}
            editable
            syncStatus
            onRename={handleRenameDocument}
            actions={{
              primary: (
                <PresentButton
                  disabled={!store || slideCount === 0}
                  onStart={handleStartPresentation}
                />
              ),
              export: (
                <SlidesExportButton
                  store={store}
                  title={documentData?.title ?? msg.fallbackTitle}
                  documentId={documentId}
                  disabled={!store || slideCount === 0}
                />
              ),
              comments: <SlidesCommentsToggle />,
              chat: <ChatPanelToggle workspaceId={documentData?.workspaceId} documentId={documentId} />,
              share: <ShareDialog documentId={documentId} />,
              presence: <UserPresence />,
            }}
          />
        </div>
        <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
          <SlidesToolbar
            editor={editor}
            store={store}
            theme={activeTheme}
            onImagePick={handleImagePick}
            upload={uploadFn}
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
            onToggleBackgroundPanel={() =>
              setRightPanel((p) => (p === "background" ? null : "background"))
            }
            backgroundPanelOpen={rightPanel === "background"}
            zoomController={zoomControllerRef.current}
            phone={phone}
          />
          <MobileSlidesView
            mode="edit"
            phone={phone}
            documentId={documentId}
            onStoreReady={setStore}
            onEditorReady={setEditor}
            zoomController={zoomControllerRef.current}
            presenting={presentingFrom !== null}
          />
        </div>
        <Sheet
          open={panelMeta !== null}
          onOpenChange={(o) => {
            if (!o) setRightPanel(null);
          }}
        >
          <SheetContent
            side="bottom"
            className="max-h-[80dvh] gap-0 p-0 pb-(--safe-bottom)"
          >
            <SheetHeader className="border-b">
              <SheetTitle>{panelMeta?.title}</SheetTitle>
              <SheetDescription className="sr-only">
                {panelMeta?.description}
              </SheetDescription>
            </SheetHeader>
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
            {rightPanel === "background" && store && editor && activeTheme && (
              <BackgroundSidePanel
                variant="sheet"
                store={store}
                editor={editor}
                theme={activeTheme}
                upload={uploadFn}
                onClose={() => setRightPanel(null)}
              />
            )}
          </SheetContent>
        </Sheet>
        <SlidesCommentsPanel />
        {rightPanel === "chat" && documentData && (
          <LazyChatPanel
            workspaceId={documentData.workspaceId}
            documentId={documentId}
          />
        )}
      </SidebarInset>
      {presentingFrom &&
        store &&
        (() => {
          const startSlideId = resolveStartSlideId(
            store,
            presentingFrom,
            editor,
            viewMemory,
          );
          if (!startSlideId) return null;
          return (
            <SlidesPresentationMode
              store={store}
              documentId={documentId}
              startSlideId={startSlideId}
              onExit={() => {
                if (store.read().slides.length === 0) {
                  toast.info(msg.presentationEnded);
                }
                setPresentingFrom(null);
              }}
            />
          );
        })()}
    </SidebarProvider>
    </SlidesCommentsProvider>
    </ChatPanelProvider>
  );
}

/**
 * SlidesDetail wraps the slides editor with a Yorkie DocumentProvider,
 * mirroring `DocsDetail`: authenticate the user, then keyed-attach the
 * Yorkie document and let `SlidesLayout` mount the chrome + editor.
 *
 * The Phase 4a route is `/p/:id`; the document key follows the same
 * `slides-{id}` namespacing pattern as docs uses (`doc-{id}`) so the
 * three document types (sheet, doc, slides) never collide on Yorkie.
 */
export function SlidesDetail() {
  const { id } = useParams();

  const {
    data: currentUser,
    isLoading,
  } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  if (isLoading) return <Loader />;
  if (!currentUser) return <Navigate to="/login" replace />;
  if (!currentUser.username || !currentUser.email) return <Loader />;

  return (
    <CollabDocumentProvider
      docKey={`slides-${id}`}
      initialRoot={initialSlidesRoot()}
      initialPresence={{
        username: currentUser.username,
        email: currentUser.email,
        photo: currentUser.photo || "",
      }}
      enableDevtools={import.meta.env.DEV}
    >
      <SlidesLayout documentId={id!} />
    </CollabDocumentProvider>
  );
}

export default SlidesDetail;
