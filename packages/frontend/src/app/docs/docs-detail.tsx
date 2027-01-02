import { useDocument } from "@yorkie-js/react";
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
import { usePresenceUpdater } from "@/hooks/use-presence-updater";
import { IconMessage, IconHistory } from "@tabler/icons-react";
import { useWorkspaceNavItems } from "@/hooks/use-workspace-nav-items";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import { initialDocsRoot, type YorkieDocsRoot } from "@/types/docs-document";
import type { DocsPresence } from "@/types/users";
import { DOCS_HOST_SHORTCUTS, type EditContext } from "@wafflebase/docs";
import { matchesAny } from "@wafflebase/core/keymap";
import { DocsView, type EditorAPI, type JumpHandle } from "./docs-view";
import { DocsExportButton } from "./docs-export-button";
import { DocsFormattingToolbar } from "./docs-formatting-toolbar";
import { DocsHeaderViewMenu } from "./docs-view-options";
import { useDocsZoomController } from "./docs-zoom";
import { DocsFieldsToggle, LazyDocsFieldsPanel } from "./fields/docs-fields-slot";
import { useFieldList } from "./fields/use-field-list";
import { LazyHistoryPanel as HistoryPanel } from "@/components/history/history-panel-lazy";
import { useRightPanels } from "@/components/use-right-panels";
import { ChatPanelProvider } from "@/components/chat/chat-panel-provider";
import { ChatPanelToggle, LazyChatPanel } from "@/components/chat/chat-panel-slot";
import { useIsMobile } from "@/hooks/use-mobile";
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
import { docsMessages } from "./messages";

// Lazy for the same reason as the other four editors: `revision-preview.tsx`
// statically imports every engine it might have to mount (sheets, slides,
// notes and docs), so an eager import here would pull the other three into
// this route's chunk for a feature almost never opened.
const RevisionPreviewOverlay = lazyWithRetry(() =>
  import("@/components/history/revision-preview").then((module) => ({
    default: module.RevisionPreviewOverlay,
  })),
);

/**
 * DocsLayout provides the sidebar + header chrome around the docs editor,
 * matching the same layout structure as the spreadsheet's DocumentLayout.
 */
function DocsLayout({ documentId }: { documentId: string }) {
  usePresenceUpdater();
  const [editor, setEditor] = useState<EditorAPI | null>(null);
  const [editContext, setEditContext] = useState<EditContext>('body');
  // One zoom per document, shared by the toolbar's dropdown and the view.
  // Owned here rather than in `DocsView`, so a restore remount keeps it.
  const zoom = useDocsZoomController(documentId);

  const { doc } = useDocument<YorkieDocsRoot, DocsPresence>();
  const [jumpHandle, setJumpHandle] = useState<JumpHandle | null>(null);

  // Comments, history and chat share the right-hand slot; see
  // `useRightPanels`.
  const {
    commentsOpen: commentsPanelOpen,
    setCommentsOpen: setCommentsPanelOpen,
    historyOpen,
    setHistoryOpen,
    chatOpen,
    setChatOpen,
    fieldsOpen,
    setFieldsOpen,
  } = useRightPanels(useIsMobile());
  const fieldList = useFieldList(documentId);
  const [previewRevisionId, setPreviewRevisionId] = useState<string | null>(
    null,
  );
  // Bumped on restore to remount DocsView, dropping its local selection and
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

  const handleSelectPeer = useCallback(
    (clientID: string) => {
      jumpHandle?.jumpToPeer(clientID);
    },
    [jumpHandle],
  );

  const getJumpHint = useCallback(
    (clientID: string) => {
      const peer = doc
        ?.getOthersPresences()
        .find((p) => p.clientID === clientID);
      if (!peer?.presence?.activeCursorPos) return undefined;
      return { kind: "cursor" } as const;
    },
    [doc],
  );

  // Track edit context changes from the editor
  useEffect(() => {
    if (!editor) return;
    editor.onEditContextChange(setEditContext);
  }, [editor]);

  // Google Docs' version-history chord opens the history panel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || !matchesAny(e, [DOCS_HOST_SHORTCUTS.versionHistory])) return;
      e.preventDefault();
      setHistoryOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setHistoryOpen]);

  // Clean up stale pointer-events on body left by Radix Sheet from a
  // previous route (e.g. Layout's mobile sidebar unmounting mid-animation).
  useEffect(() => {
    document.body.style.removeProperty("pointer-events");
    return () => {
      document.body.style.removeProperty("pointer-events");
    };
  }, []);

  const navigate = useNavigate();

  const {
    data: documentData,
    isError: isDocumentError,
  } = useQuery({
    queryKey: ["document", documentId],
    queryFn: () => fetchDocument(documentId),
    retry: false,
  });

  // Re-reads the same cached ["me"] entry DocsDetail already populated
  // (react-query dedupes on the key), matching the pattern DocsView uses for
  // the same purpose rather than threading the id down as a prop.
  const { data: currentUser } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  // The single source of truth for "a preview is covering the editor pane",
  // read by both halves of the containment: `EditingChrome` (which removes
  // the toolbar) and `PreviewSurface` (which covers the pane). One
  // expression so the two can never disagree.
  const previewing = Boolean(previewRevisionId && currentUser);

  useEffect(() => {
    setPageTitle(
      documentData?.title
        ? docsMessages().pageTitle(documentData.title)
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
      toast.error(docsMessages().notFound);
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
            document, and nothing covers or removes this half of the header. */}
        <SiteHeader
          title={documentData?.title ?? docsMessages().loading}
          backTo={documentsPath}
          editable={!previewing}
          syncStatus
          onRename={previewing ? undefined : handleRenameDocument}
          actions={{
            primary: (
              <EditingChrome previewing={previewing}>
                {fieldList && (
                  <DocsFieldsToggle
                    pressed={fieldsOpen}
                    onPressedChange={setFieldsOpen}
                  />
                )}
                <DocsHeaderViewMenu editor={editor} zoom={zoom} />
              </EditingChrome>
            ),
            // The comments toggle is editing chrome, so a preview removes it
            // like the formatting toolbar — otherwise it is the one control
            // that could re-open the side panel *over* an open preview.
            comments: (
              <EditingChrome previewing={previewing}>
                <HeaderPanelToggle
                  icon={IconMessage}
                  panel="comments"
                  pressed={commentsPanelOpen}
                  onPressedChange={setCommentsPanelOpen}
                  shortcut={DOCS_HOST_SHORTCUTS.commentsPanel}
                />
              </EditingChrome>
            ),
            history: (
              <HeaderPanelToggle
                icon={IconHistory}
                panel="history"
                pressed={historyOpen}
                onPressedChange={setHistoryOpen}
                shortcut={DOCS_HOST_SHORTCUTS.versionHistory}
              />
            ),
            // Withheld during a preview like comments: "Send to chat" reads
            // the live selection the preview is covering.
            chat: (
              <EditingChrome previewing={previewing}>
                <ChatPanelToggle workspaceId={documentData?.workspaceId} documentId={documentId} />
              </EditingChrome>
            ),
            export: (
              <DocsExportButton
                editor={editor}
                title={documentData?.title ?? "document"}
              />
            ),
            share: <ShareDialog documentId={documentId} />,
            // Same as the sheet host: the avatars are read-only and stay,
            // but the jump moves the LIVE editor behind the preview and
            // republishes this user's caret there. Omitting the callbacks
            // disables the trigger and drops the jump hint.
            presence: (
              <UserPresence
                onSelectPeer={previewing ? undefined : handleSelectPeer}
                getJumpHint={previewing ? undefined : getJumpHint}
              />
            ),
          }}
        />
        <div className="flex flex-1 flex-col min-h-0 overflow-hidden">
          {/* Same arrangement as slides and notes, for the same reason: the
              formatting toolbar stays full-width above the panel row, and a
              preview contains it by REMOVING it. Leaving it live under a
              banner would let a viewer restyle the document they believe
              they are only looking at. See `EditingChrome`. */}
          <EditingChrome previewing={previewing}>
            <DocsFormattingToolbar
              editor={editor}
              editContext={editContext}
              zoom={zoom}
            />
          </EditingChrome>
          <div className="flex flex-1 min-h-0 overflow-hidden">
            <PreviewSurface
              preview={
                previewing && previewRevisionId && currentUser ? (
                  <ChunkBoundary fallback={null}>
                    <RevisionPreviewOverlay
                      revisionId={previewRevisionId}
                      type="doc"
                      userId={currentUser.id}
                      onClose={() => setPreviewRevisionId(null)}
                      onRestored={handleHistoryRestored}
                    />
                  </ChunkBoundary>
                ) : null
              }
            >
              <DocsView
                key={historyResetToken}
                onEditorReady={setEditor}
                onJumpHandleReady={setJumpHandle}
                documentId={documentId}
                zoom={zoom}
                updatePreview={fieldList === undefined ? "later" : fieldList === null}
                workspaceId={documentData?.workspaceId}
                // Docs is the only editor with a z-indexed panel *inside*
                // `PreviewSurface`: the comments panel is `z-40` and the
                // preview overlay is `z-20`, and neither `PreviewSurface` nor
                // `DocsView`'s root creates a stacking context (both are
                // `position: relative` with `z-index: auto`). So covering
                // does not contain this one — the panel painted above the
                // preview, fully clickable, and its Resolve / Reply / Edit /
                // Delete controls all mutate the LIVE document behind it.
                // That is exactly the failure `preview-surface.tsx` describes.
                // Withholding it applies that module's own rule instead: while
                // a preview is open, no editing control is both rendered and
                // reachable. The user's choice survives — `commentsPanelOpen`
                // is untouched, so closing the preview restores the panel.
                commentsPanelOpen={commentsPanelOpen && !previewing}
                // The panel is not the only comment surface that outranks the
                // overlay: the popover and the insert-comment dialog are both
                // `fixed … z-50`, so they escape the surface box entirely.
                // `DocsView` withholds them on this flag — the same one the
                // overlay is driven by.
                previewing={previewing}
                onCommentsPanelOpenChange={setCommentsPanelOpen}
              />
            </PreviewSurface>
            {fieldsOpen && fieldList && !previewing && (
              <LazyDocsFieldsPanel
                editor={editor}
                list={fieldList}
                onClose={() => setFieldsOpen(false)}
              />
            )}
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
      </SidebarInset>
    </SidebarProvider>
    </ChatPanelProvider>
  );
}

/**
 * DocsDetail wraps the document editor with a Yorkie DocumentProvider,
 * handling authentication and providing the collaborative document context.
 */
export function DocsDetail() {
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
      docKey={`doc-${id}`}
      initialRoot={initialDocsRoot()}
      initialPresence={{
        username: currentUser.username,
        email: currentUser.email,
        photo: currentUser.photo || "",
        activeCursorPos: undefined,
      }}
      enableDevtools={import.meta.env.DEV}
    >
      <DocsLayout documentId={id!} />
    </CollabDocumentProvider>
  );
}

export default DocsDetail;
