import { createDocumentSelector } from "@yorkie-js/react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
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
import { ShareDialog } from "@/components/share-dialog";
import { UserPresence } from "@/components/user-presence";
import { IconHistory } from "@tabler/icons-react";
import { useWorkspaceNavItems } from "@/hooks/use-workspace-nav-items";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import {
  initialBoardRoot,
  type YorkieBoardRoot,
  type BoardPresence,
} from "@/types/board-document";
import { BoardView } from "./board-view";
import { BoardExportMenu } from "./board-export-menu";
import type { SlidesEditor, SlidesStore } from "@wafflebase/slides";
import { createBoardFollowBridge } from "./board-follow-bridge";
import { LazyHistoryPanel as HistoryPanel } from "@/components/history/history-panel-lazy";
import { PreviewSurface } from "@/components/history/preview-surface";
import { CollabDocumentProvider } from "@/components/collab-document-provider";
import { BoardCollabProvider } from "./rituals/board-collab-context";
import { useIsMobile } from "@/hooks/use-mobile";
import { useRightPanels } from "@/components/use-right-panels";
import { ChatPanelProvider } from "@/components/chat/chat-panel-provider";
import { ChatPanelToggle, LazyChatPanel } from "@/components/chat/chat-panel-slot";
import {
  BoardCommentsPanel,
  BoardCommentsToggle,
} from "./rituals/board-comments-panel";
import { setPageTitle } from "@/lib/page-title";
import {
  workspaceDocumentsPath,
  workspaceHomePath,
} from "@/app/workspaces/workspace-paths";
import { boardMessages } from "./messages";

// Lazy: `revision-preview.tsx` statically imports all three of
// @wafflebase/sheets, @wafflebase/slides and @wafflebase/notes (it mounts
// whichever engine a preview needs), so an eager import here would pull the
// other two engines into this board route's own chunk for a feature almost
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
 * `SiteHeader` and `UserPresence` on every keystroke and every peer cursor
 * move. Only `BoardView` used to subscribe, and its `shouldPublish` gate
 * (`board-view.tsx`, "a solo user waving the mouse must not cost 60 React
 * commits a second") is sized for that old set. This layout only ever
 * needed the stable `doc` handle (for `clearHistory()` after a restore),
 * which never changes identity, so the selector form costs it nothing.
 */
const useBoardDocSelector = createDocumentSelector<
  YorkieBoardRoot,
  BoardPresence
>();

/**
 * BoardLayout provides the global sidebar + top header chrome around the
 * board canvas, matching the docs/slides/notes detail views. `SidebarInset`
 * gives the canvas its full-height flex parent (so BoardView's `h-full`
 * host sizes correctly). The insert toolbar lives inside BoardView, below
 * this header — analogous to where NotesToolbar sits under the header.
 */
function BoardLayout({ documentId }: { documentId: string }) {
  const navigate = useNavigate();
  const doc = useBoardDocSelector((s) => s.doc);

  // Comments, history and chat share the right-hand slot; see
  // `useRightPanels`. Comments are drawn by `BoardCollabProvider`, which is
  // handed its flag.
  const {
    commentsOpen,
    setCommentsOpen,
    historyOpen,
    setHistoryOpen,
    chatOpen,
    setChatOpen,
  } = useRightPanels(useIsMobile());
  // Header avatar click → follow that peer on the board.
  const [followBridge] = useState(createBoardFollowBridge);
  // The view's store and editor, for the header's export menu.
  const [exportTarget, setExportTarget] = useState<{
    store: SlidesStore;
    editor: SlidesEditor | null;
  } | null>(null);
  const [previewRevisionId, setPreviewRevisionId] = useState<string | null>(null);
  // Bumped on restore to remount BoardView, dropping its local selection
  // state. `doc.clearHistory()` (below) separately drops the Yorkie undo
  // stack — a restore replaces the whole root, so neither piece of state
  // describes a document that still exists.
  const [historyResetToken, setHistoryResetToken] = useState(0);
  const handleHistoryRestored = useCallback(() => {
    try {
      doc?.clearHistory();
    } catch {
      // Best-effort: the document may already be detached.
    }
    setHistoryResetToken((t) => t + 1);
  }, [doc]);

  const { data: documentData, isError: isDocumentError } = useQuery({
    queryKey: ["document", documentId],
    queryFn: () => fetchDocument(documentId),
    retry: false,
  });

  // Re-reads the same cached ["me"] entry BoardDetail already populated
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
        ? boardMessages().pageTitle(documentData.title)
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
      toast.error(boardMessages().notFound);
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

  const handleRenameDocument = useDocumentRename(documentId);

  // The single source of truth for "a preview is covering the canvas". Board
  // needs no `EditingChrome` (see below), so unlike the other hosts this is
  // read by `PreviewSurface` and the header alone.
  const previewing = Boolean(previewRevisionId && currentUser);

  return (
    <BoardCollabProvider
      doc={doc}
      documentId={documentId}
      workspaceId={documentData?.workspaceId}
      currentUser={currentUser}
      panel={[commentsOpen, setCommentsOpen]}
    >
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
            document, and `PreviewSurface` covers the canvas only — it never
            reaches the header. */}
        <SiteHeader
          title={documentData?.title ?? boardMessages().loading}
          backTo={documentsPath}
          editable={!previewing}
          syncStatus
          onRename={previewing ? undefined : handleRenameDocument}
          actions={{
            // Withheld during a revision preview, like the title: a
            // comment written there would land on the LIVE board.
            comments: previewing ? null : <BoardCommentsToggle />,
            history: (
              <HeaderPanelToggle
                icon={IconHistory}
                panel="history"
                pressed={historyOpen}
                onPressedChange={setHistoryOpen}
              />
            ),
            // Withheld during a preview, like comments.
            chat: previewing ? null : <ChatPanelToggle workspaceId={documentData?.workspaceId} documentId={documentId} />,
            // The export slot, as in Docs and Slides, so on a phone it is a
            // row of the More menu rather than a button floating on the
            // canvas. Withheld during a preview: it would export the LIVE
            // board, not the revision on screen.
            export: previewing ? null : (
              <BoardExportMenu
                inHeader
                store={exportTarget?.store ?? null}
                editor={exportTarget?.editor ?? null}
                title={documentData?.title || boardMessages().fallbackTitle}
              />
            ),
            share: <ShareDialog documentId={documentId} />,
            presence: (
              <UserPresence
                // Withheld during a preview, as in docs and sheets: following
                // a peer would move the LIVE board hidden under the overlay.
                onSelectPeer={previewing ? undefined : followBridge.selectPeer}
                getJumpHint={previewing ? undefined : followBridge.jumpHint}
              />
            ),
          }}
        />
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* `BoardToolbar` is rendered by `BoardView` itself, so covering
              the view covers the toolbar and board needs no `EditingChrome`
              — unlike slides and notes, whose toolbar is a full-width
              sibling this surface must not narrow. */}
          <PreviewSurface
            preview={
              previewing && previewRevisionId && currentUser ? (
                <ChunkBoundary fallback={null}>
                  <RevisionPreviewOverlay
                    revisionId={previewRevisionId}
                    type="board"
                    userId={currentUser.id}
                    onClose={() => setPreviewRevisionId(null)}
                    onRestored={handleHistoryRestored}
                  />
                </ChunkBoundary>
              ) : null
            }
          >
            <BoardView
              key={historyResetToken}
              documentId={documentId}
              workspaceId={documentData?.workspaceId}
              title={documentData?.title}
              followBridge={followBridge}
              onExportTargetChange={setExportTarget}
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
          {!previewing && <BoardCommentsPanel />}
          {chatOpen && !previewing && documentData && (
            <LazyChatPanel
              workspaceId={documentData.workspaceId}
              documentId={documentId}
            />
          )}
        </div>
      </SidebarInset>
    </SidebarProvider>
    </ChatPanelProvider>
    </BoardCollabProvider>
  );
}

/**
 * BoardDetail wraps the board canvas with a Yorkie DocumentProvider,
 * handling authentication and providing the collaborative document context.
 */
export function BoardDetail() {
  const { id } = useParams();

  const {
    data: currentUser,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  if (isLoading) {
    return <Loader />;
  }

  if (isError || !currentUser) {
    return <Navigate to="/login" replace />;
  }

  if (!currentUser.username || !currentUser.email) {
    return <Loader />;
  }

  return (
    <CollabDocumentProvider
      docKey={`board-${id}`}
      initialRoot={initialBoardRoot()}
      initialPresence={{
        username: currentUser.username,
        email: currentUser.email,
        photo: currentUser.photo || "",
        selectedElementIds: [],
        cursor: null,
      }}
      enableDevtools={import.meta.env.DEV}
    >
      <BoardLayout documentId={id!} />
    </CollabDocumentProvider>
  );
}

export default BoardDetail;
