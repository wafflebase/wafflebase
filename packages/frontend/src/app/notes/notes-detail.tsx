import { createDocumentSelector } from "@yorkie-js/react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { ChunkBoundary } from "@/components/chunk-boundary";
import type {
  NoteViewMode,
  NoteEditorAPI,
  NoteKeymap,
} from "@wafflebase/notes";
import {
  readViewMode,
  writeViewMode,
  readKeymap,
  writeKeymap,
  readShowAuthors,
  writeShowAuthors,
  readShowCursors,
  writeShowCursors,
} from "./notes-settings";
import { fetchMe, isAuthExpiredError } from "@/api/auth";
import { fetchDocument } from "@/api/documents";
import { useDocumentRename } from "@/hooks/use-document-rename";
import { toast } from "sonner";
import { Loader } from "@/components/loader";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { useDocumentListPath } from "@/app/files/use-documents-path";
import { HeaderPanelToggle, SiteHeader } from "@/components/site-header";
import { ShareDialog } from "@/components/share-dialog";
import { UserPresence } from "@/components/user-presence";
import { IconHistory } from "@tabler/icons-react";
import { useWorkspaceNavItems } from "@/hooks/use-workspace-nav-items";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import {
  initialNotesRoot,
  noteUserColor,
  type YorkieNotesRoot,
  type NotesPresence,
} from "@/types/notes-document";
import { uploadImageFile } from "@/app/spreadsheet/image-upload";
import { NotesView } from "./notes-view";
import { NotesExportButton } from "./notes-export-button";
import { NotesToolbar } from "./notes-toolbar";
import { isEmptyNote, openingPhoneMode } from "./notes-view-mode";
import { useNotesZoom } from "./notes-zoom";
import { useIsMobile } from "@/hooks/use-mobile";
import { useRightPanels } from "@/components/use-right-panels";
import { usePanelsDocked } from "@/lib/breakpoints";
import { ChatPanelProvider } from "@/components/chat/chat-panel-provider";
import { ChatPanelToggle, LazyChatPanel } from "@/components/chat/chat-panel-slot";
import { LazyHistoryPanel as HistoryPanel } from "@/components/history/history-panel-lazy";
import {
  EditingChrome,
  PreviewSurface,
} from "@/components/history/preview-surface";
import { CollabDocumentProvider } from "@/components/collab-document-provider";
import { setPageTitle } from "@/lib/page-title";
import {
  workspaceDocumentsPath,
  workspaceHomePath,
} from "@/app/workspaces/workspace-paths";
import { notesMessages } from "./messages";
import { NotesShortcutsHelp } from "./notes-shortcuts-help";

// Lazy: `revision-preview.tsx` statically imports all three of
// @wafflebase/sheets, @wafflebase/slides and @wafflebase/notes (it mounts
// whichever engine a preview needs), so an eager import here would pull the
// other two engines into this note route's own chunk for a feature almost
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
 * `SiteHeader`, `UserPresence` and `NotesToolbar` on every keystroke and
 * every peer cursor move. Only `NotesView` used to subscribe. This layout
 * only ever needed the stable `doc` handle (for `clearHistory()` after a
 * restore), which never changes identity, so the selector form costs it
 * nothing.
 */
const useNotesDocSelector = createDocumentSelector<
  YorkieNotesRoot,
  NotesPresence
>();

/**
 * NotesLayout provides the sidebar + header chrome around the note editor,
 * matching the same layout structure as the docs/spreadsheet detail views.
 */
function NotesLayout({ documentId }: { documentId: string }) {
  const navigate = useNavigate();
  const doc = useNotesDocSelector((s) => s.doc);
  const [editor, setEditor] = useState<NoteEditorAPI | null>(null);
  // View mode + keyboard mode are per-user (localStorage) preferences, not
  // per-document — they persist across notes and reloads.
  const [viewMode, setViewMode] = useState<NoteViewMode>(readViewMode);
  const [keymap, setKeymap] = useState<NoteKeymap>(readKeymap);
  // The blame gutter is opt-in and, like the other two, a per-user preference.
  const [showAuthors, setShowAuthors] = useState<boolean>(readShowAuthors);
  // Participants' cursors in the preview. On unless the reader turns them off
  // — see `readShowCursors` for why this one defaults the other way.
  const [showCursors, setShowCursors] = useState<boolean>(readShowCursors);
  // Text zoom, per viewer and per note (never written to the document).
  const zoomController = useNotesZoom(documentId);
  const isMobile = useIsMobile();
  // Split needs the width that docks a side panel: below `dock` (768px) the
  // 256px sidebar leaves a 640–767px viewport two ~200px panes.
  const docked = usePanelsDocked();
  const splitFits = !isMobile && docked;

  // History and chat share the right-hand slot; see `useRightPanels`.
  const { historyOpen, setHistoryOpen, chatOpen, setChatOpen } =
    useRightPanels(isMobile);
  const [previewRevisionId, setPreviewRevisionId] = useState<string | null>(null);
  // Bumped on restore to remount NotesView, dropping its local selection and
  // caret state. `doc.clearHistory()` (below) separately drops the Yorkie
  // undo stack — a restore replaces the whole root, so neither piece of
  // state describes a document that still exists.
  const [historyResetToken, setHistoryResetToken] = useState(0);
  const handleHistoryRestored = useCallback(() => {
    try {
      doc?.clearHistory();
    } catch {
      // Best-effort: the document may already be detached.
    }
    setHistoryResetToken((t) => t + 1);
  }, [doc]);

  // Split is a fixed 50/50 pane layout (`packages/notes` `editor.ts`), so on a
  // 375px phone it is two ~187px panes, and at 640–767px beside the sidebar
  // ~200px. The toolbar stops offering it below `dock`; this demotes a
  // *stored* `both` — set on a wider window, where the preference is per-user
  // rather than per-document — so a narrow one never opens into a layout its
  // view menu cannot leave. Render-only: the
  // demotion is never written back through `writeViewMode`, so the stored
  // desktop preference survives untouched and a wider window gets split again.
  //
  // A phone reads first (`openingPhoneMode`), judged once per document: a note
  // that was empty on opening stays on its source as it is being written.
  const phoneOpening = useMemo(
    () => openingPhoneMode(viewMode, isEmptyNote(doc?.getRoot())),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc],
  );
  const [phoneMode, setPhoneMode] = useState<NoteViewMode | null>(null);
  const effectiveViewMode: NoteViewMode = isMobile
    ? (phoneMode ?? phoneOpening)
    : !splitFits && viewMode === "both"
      ? "edit"
      : viewMode;

  const handleShowAuthorsChange = useCallback((next: boolean) => {
    setShowAuthors(next);
    writeShowAuthors(next);
  }, []);

  const handleShowCursorsChange = useCallback((next: boolean) => {
    setShowCursors(next);
    writeShowCursors(next);
  }, []);

  // Follow the presenter: clicking a peer's avatar scrolls the preview to the
  // block their caret is in.
  const handleSelectPeer = useCallback(
    (clientID: string) => {
      editor?.followPeer(clientID);
    },
    [editor],
  );

  // The hint doubles as the gate: `UserPresence` only makes an avatar
  // clickable for a peer this answers for, so a peer with no position in the
  // rendered preview (or a preview that is not on screen) is not offered a
  // jump that would do nothing.
  const getJumpHint = useCallback(
    (clientID: string) => {
      if (!editor?.canFollowPeer(clientID)) return undefined;
      return { kind: "cursor" } as const;
    },
    [editor],
  );

  const handleViewModeChange = useCallback(
    (next: NoteViewMode) => {
      if (isMobile) {
        setPhoneMode(next);
        return;
      }
      setViewMode(next);
      // A mode picked where Split does not fit is session-local. Persisting it would
      // overwrite a stored `both` that the phone was never able to offer in
      // the first place — Split is filtered out of the menu down here — so
      // "let me check the preview on my phone" would silently cost the user
      // their desktop Split preference. Without this the render-only demotion
      // above is only true until the user touches the view menu once.
      if (splitFits) writeViewMode(next);
    },
    [isMobile, splitFits],
  );

  const handleKeymapChange = useCallback((next: NoteKeymap) => {
    setKeymap(next);
    writeKeymap(next);
  }, []);

  const { data: documentData, isError: isDocumentError } = useQuery({
    queryKey: ["document", documentId],
    queryFn: () => fetchDocument(documentId),
    retry: false,
  });

  // Re-reads the same cached ["me"] entry NotesDetail already populated
  // (react-query dedupes on the key) — needed for the history panel's
  // userId, which is not otherwise threaded down to this layout.
  const { data: currentUser } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    setPageTitle(
      documentData?.title
        ? notesMessages().pageTitle(documentData.title)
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
  const fallbackSlug = workspaceSlug ?? workspaces[0]?.slug;

  useEffect(() => {
    if (isDocumentError) {
      toast.error(notesMessages().notFound);
      navigate(
        fallbackSlug ? workspaceDocumentsPath(fallbackSlug) : "/documents",
        { replace: true },
      );
    }
  }, [isDocumentError, navigate, fallbackSlug]);

  const items = useWorkspaceNavItems(workspaceSlug);

  const handleWorkspaceChange = useCallback(
    (slug: string) => {
      navigate(workspaceHomePath(slug));
    },
    [navigate],
  );

  const workspaceId = documentData?.workspaceId;

  /**
   * Upload a pasted / dropped / picked image into the workspace image bucket
   * and hand the editor back an absolute URL to write into the markdown.
   *
   * Returns `null` on every failure — `uploadImageFile` throws for an
   * unsupported type, an oversized file, and a failed request alike, and the
   * user is told here via a toast. The engine treats `null` as "the host
   * already reported this" and quietly drops its upload placeholder.
   */
  const handleUploadImage = useCallback(
    async (file: File): Promise<string | null> => {
      if (!workspaceId) {
        toast.error(notesMessages().workspaceLoading);
        return null;
      }
      try {
        const { url } = await uploadImageFile(file, workspaceId);
        return url;
      } catch (err) {
        // An expired session is already redirecting to login; a failure toast
        // on the way out is noise, not information.
        if (isAuthExpiredError(err)) return null;
        console.error("Note image upload failed", err);
        toast.error(
          err instanceof Error
            ? notesMessages().imageUploadFailedWithDetail(err.message)
            : notesMessages().imageUploadFailed,
        );
        return null;
      }
    },
    [workspaceId],
  );

  const handleRenameDocument = useDocumentRename(documentId);

  // The single source of truth for "a preview is covering the editor pane",
  // read by both halves of the containment: `EditingChrome` (which removes
  // the toolbar) and `PreviewSurface` (which covers the pane). One
  // expression so the two can never disagree.
  const previewing = Boolean(previewRevisionId && currentUser);

  return (
    <ChatPanelProvider
      workspaceId={documentData?.workspaceId}
      open={chatOpen}
      onOpenChange={setChatOpen}
      available={!previewing}
    >
    <SidebarProvider>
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
          title={documentData?.title ?? notesMessages().loading}
          backTo={documentsPath}
          editable={!previewing}
          syncStatus
          onRename={previewing ? undefined : handleRenameDocument}
          actions={{
            history: (
              <HeaderPanelToggle
                icon={IconHistory}
                panel="history"
                pressed={historyOpen}
                onPressedChange={setHistoryOpen}
              />
            ),
            // Withheld during a preview, as the panel is: "Send to chat"
            // reads the live selection the preview is covering.
            chat: previewing ? null : <ChatPanelToggle workspaceId={documentData?.workspaceId} documentId={documentId} />,
            // Withheld during a preview: it writes the live note, not the
            // revision on screen.
            export: previewing ? null : (
              <NotesExportButton editor={editor} title={documentData?.title} />
            ),
            share: <ShareDialog documentId={documentId} />,
            // Withheld during a revision preview, as the panels are: the
            // live preview it would scroll is covered.
            presence: previewing ? (
              <UserPresence />
            ) : (
              <UserPresence
                onSelectPeer={handleSelectPeer}
                getJumpHint={getJumpHint}
              />
            ),
          }}
        />
        <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
          {/* Same arrangement as slides, for the same reason and so the two
              read alike: the toolbar stays full-width above the panel row
              and a preview contains it by REMOVING it. See
              `EditingChrome`. */}
          <EditingChrome previewing={previewing}>
            <NotesToolbar
              mode={effectiveViewMode}
              onModeChange={handleViewModeChange}
              keymap={keymap}
              onKeymapChange={handleKeymapChange}
              showAuthors={showAuthors}
              onShowAuthorsChange={handleShowAuthorsChange}
              showCursors={showCursors}
              onShowCursorsChange={handleShowCursorsChange}
              editor={editor}
              zoomController={zoomController}
            />
          </EditingChrome>
          <div className="flex flex-1 min-h-0 overflow-hidden">
            <PreviewSurface
              preview={
                previewing && previewRevisionId && currentUser ? (
                  <ChunkBoundary fallback={null}>
                    <RevisionPreviewOverlay
                      revisionId={previewRevisionId}
                      type="note"
                      userId={currentUser.id}
                      onClose={() => setPreviewRevisionId(null)}
                      onRestored={handleHistoryRestored}
                    />
                  </ChunkBoundary>
                ) : null
              }
            >
              <NotesView
                key={historyResetToken}
                viewMode={effectiveViewMode}
                keymap={keymap}
                showAuthors={showAuthors}
                showCursors={showCursors}
                onEditorReady={setEditor}
                uploadImage={handleUploadImage}
                documentId={documentId}
                zoomController={zoomController}
              />
            </PreviewSurface>
            {historyOpen && currentUser && (
              <HistoryPanel
                userId={currentUser.id}
                onClose={() => setHistoryOpen(false)}
                onPreview={setPreviewRevisionId}
                onRestored={handleHistoryRestored}
                refreshKey={historyResetToken}
              />
            )}
            {chatOpen && !previewing && documentData && (
              <LazyChatPanel
                workspaceId={documentData.workspaceId}
                documentId={documentId}
              />
            )}
          </div>
        </div>
        <NotesShortcutsHelp keymap={keymap} />
      </SidebarInset>
    </SidebarProvider>
    </ChatPanelProvider>
  );
}

/**
 * NotesDetail wraps the note editor with a Yorkie DocumentProvider,
 * handling authentication and providing the collaborative document context.
 */
export function NotesDetail() {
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

  if (isLoading) {
    return <Loader />;
  }

  if (!currentUser) {
    return <Navigate to="/login" replace />;
  }

  if (!currentUser.username || !currentUser.email) {
    return <Loader />;
  }

  return (
    <CollabDocumentProvider
      docKey={`note-${id}`}
      initialRoot={initialNotesRoot()}
      initialPresence={{
        username: currentUser.username,
        email: currentUser.email,
        photo: currentUser.photo || "",
        color: noteUserColor(currentUser.username),
        name: currentUser.username,
        selection: null,
        cursor: null,
      }}
      enableDevtools={import.meta.env.DEV}
    >
      <NotesLayout documentId={id!} />
    </CollabDocumentProvider>
  );
}

export default NotesDetail;
