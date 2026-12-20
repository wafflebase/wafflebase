import { useCallback, useEffect } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ArrowLeft, Download } from "lucide-react";
import { ariaKeyShortcuts, withShortcut } from "@wafflebase/core/keymap";
import { filesMessages } from "@/app/files/messages";
import { fetchMe } from "@/api/auth";
import { fetchDocument } from "@/api/documents";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useHeaderPlacement } from "@/components/header-placement";
import { Loader } from "@/components/loader";
import { ShareDialog } from "@/components/share-dialog";
import { UserPresence } from "@/components/user-presence";
import type { Document } from "@/types/documents";
import type { User } from "@/types/users";
import { useIsMobile } from "@/hooks/use-mobile";
import { downloadDocuments } from "@/app/documents/download-queue";
import { UploadPanel } from "@/app/documents/upload-panel";
import { useRightPanels } from "@/components/use-right-panels";
import { FileShell } from "./file-shell";
import { GenericFileView } from "./generic-file-view";
import { ImageViewer } from "./image-viewer";
import { useDocumentsPath } from "./use-documents-path";
import { useViewerEscape } from "./viewer-keys";
import {
  backfillThumbnailFrom,
  backfillThumbnailFromPdf,
  bindThumbnailQueryClient,
} from "@/lib/document-thumbnail";
import {
  PdfCollabProvider,
  PdfHeaderActions,
  PdfCollabBody,
} from "./pdf-collab";

/**
 * Header icon button that saves a blob-backed document to disk. It fills
 * the header's `export` slot, which a phone moves into the More menu, where
 * it is a menu row instead.
 */
function DownloadFileButton({
  documentId,
  title,
  fileId,
  label,
}: {
  documentId: string;
  title: string;
  fileId?: string;
  label: string;
}) {
  // Progress and any failure show in the transfers panel FileDetail mounts.
  const download = () => downloadDocuments([{ id: documentId, title, fileId }]);
  if (useHeaderPlacement() === "menu") {
    // Inset so the row lines up with the checked panel rows above it.
    return (
      <DropdownMenuItem
        className="cursor-pointer"
        inset
        onSelect={() => void download()}
      >
        <Download className="h-4 w-4" />
        {label}
      </DropdownMenuItem>
    );
  }
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      onClick={() => void download()}
    >
      <Download className="h-4 w-4" />
    </Button>
  );
}

/**
 * Leaves a viewer for the documents list it was opened from — the header's
 * Back and the viewer's Esc. Inert (undefined) until the destination is
 * known: leaving for the wrong list is worse than not leaving yet.
 */
function useCloseToDocuments(
  workspaceId: string | undefined,
  folderId: string | null | undefined,
): (() => void) | undefined {
  const navigate = useNavigate();
  const documentsPath = useDocumentsPath(workspaceId, folderId);
  const close = useCallback(() => {
    if (documentsPath) navigate(documentsPath);
  }, [navigate, documentsPath]);
  return documentsPath ? close : undefined;
}

/** Header button that leaves a viewer for the documents list. */
function BackToDocumentsButton({
  onClick,
  disabled,
}: {
  onClick: () => void;
  /** True while the destination is still unknown (workspace list loading). */
  disabled?: boolean;
}) {
  const label = filesMessages().backToDocuments;
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={withShortcut(label, "Esc")}
      aria-keyshortcuts={ariaKeyShortcuts("Esc")}
      className="shrink-0"
      disabled={disabled}
      onClick={onClick}
    >
      <ArrowLeft className="h-4 w-4" />
    </Button>
  );
}

function PdfFileLayout({
  documentId,
  title,
  fileId,
  workspaceId,
  folderId,
  currentUser,
  needsThumbnail,
}: {
  documentId: string;
  title: string;
  fileId?: string;
  workspaceId?: string;
  folderId?: string | null;
  currentUser: User;
  /** No list preview yet: draw one from the document the viewer parsed. */
  needsThumbnail?: boolean;
}) {
  // The viewer's comments and the shell's chat share the right-hand slot.
  const panels = useRightPanels(useIsMobile());
  const close = useCloseToDocuments(workspaceId, folderId);
  return (
    <PdfCollabProvider
      documentId={documentId}
      readOnly={false}
      panel={[panels.commentsOpen, panels.setCommentsOpen]}
      presenceUser={{
        userId: String(currentUser.id),
        username: currentUser.username,
        email: currentUser.email,
        photo: currentUser.photo,
      }}
    >
      <FileShell
        documentId={documentId}
        panels={panels}
        headerActions={{
          comments: <PdfHeaderActions />,
          export: (
            <DownloadFileButton
              documentId={documentId}
              title={title}
              fileId={fileId}
              label={filesMessages().downloadPdf}
            />
          ),
          share: <ShareDialog documentId={documentId} />,
          presence: <UserPresence />,
        }}
      >
        <PdfCollabBody
          onClose={close}
          onDocumentLoaded={
            needsThumbnail
              ? (pdf) => void backfillThumbnailFromPdf(documentId, pdf)
              : undefined
          }
        />
      </FileShell>
    </PdfCollabProvider>
  );
}

function ImageFileLayout({
  documentId,
  title,
  fileId,
  workspaceId,
  folderId,
  needsThumbnail,
}: {
  documentId: string;
  title: string;
  fileId?: string;
  workspaceId?: string;
  folderId?: string | null;
  /** No list preview yet: make one from the bytes the viewer downloads. */
  needsThumbnail?: boolean;
}) {
  // A phone's header already leads with Back (`SiteHeader` `backTo`), so
  // this one would be a second arrow beside it. That Back goes "up", like
  // this one: prev and next push an entry per image, so retracing history
  // would step back through every image seen.
  const isMobile = useIsMobile();
  // Shared by the header button and the viewer's Esc key, so both leave for
  // the same list.
  const close = useCloseToDocuments(workspaceId, folderId);

  return (
    <FileShell
      documentId={documentId}
      headerBackMode="up"
      headerLeading={
        isMobile ? undefined : (
          <BackToDocumentsButton onClick={() => close?.()} disabled={!close} />
        )
      }
      headerActions={{
        export: (
          <DownloadFileButton
            documentId={documentId}
            title={title}
            fileId={fileId}
            label={filesMessages().downloadImage}
          />
        ),
        share: <ShareDialog documentId={documentId} />,
      }}
    >
      <ImageViewer
        documentId={documentId}
        onClose={close}
        onImageLoaded={
          needsThumbnail
            ? (blob) => void backfillThumbnailFrom(documentId, blob)
            : undefined
        }
      />
    </FileShell>
  );
}

function GenericFileLayout({
  documentId,
  title,
  fileId,
  fileSize,
  createdAt,
  workspaceId,
  folderId,
}: {
  documentId: string;
  title: string;
  fileId?: string;
  fileSize?: number;
  createdAt?: string;
  workspaceId?: string;
  folderId?: string | null;
}) {
  useViewerEscape(useCloseToDocuments(workspaceId, folderId));
  return (
    <FileShell
      documentId={documentId}
      headerActions={{
        export: (
          <DownloadFileButton
            documentId={documentId}
            title={title}
            fileId={fileId}
            label={filesMessages().downloadFile}
          />
        ),
        share: <ShareDialog documentId={documentId} />,
      }}
    >
      <GenericFileView
        title={title}
        fileId={fileId}
        fileSize={fileSize}
        createdAt={createdAt}
      />
    </FileShell>
  );
}

/**
 * FileDetail is the `/f/:id` route shared by static blob documents. It
 * auth-gates on the current user, resolves the document `type`, then mounts
 * the matching layout: pdf → collaborative PDF (comments + presence over the
 * `pdf-<id>` Yorkie doc); image → a plain viewer with no Yorkie attachment;
 * file → a static card (icon, name, size, download) with no Yorkie attachment.
 */
export function FileDetail() {
  const { id } = useParams();

  const {
    data: currentUser,
    isLoading: userLoading,
    isError: userError,
  } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  const {
    data: documentData,
    isLoading: docLoading,
    isError: docError,
  } = useQuery({
    queryKey: ["document", id],
    queryFn: () => fetchDocument(id!),
    retry: false,
    enabled: !!id,
    staleTime: 5 * 60 * 1000,
    placeholderData: keepPreviousData,
  });

  if (userLoading || docLoading) return <Loader />;
  if (userError || !currentUser) return <Navigate to="/login" replace />;

  // A failed document fetch must not fall through to the PDF layout, which
  // would attach a pdf-<id> Yorkie doc for what may be an image document.
  // Redirect before any layout (and its Yorkie provider) mounts.
  if (docError || !documentData) return <Navigate to="/documents" replace />;

  // The viewer routes sit outside the signed-in Layout, which is where the
  // transfers panel normally lives, so this page mounts its own: a download
  // started from the header must still show its progress and outcome.
  return (
    <>
      <FileLayout
        documentId={id!}
        doc={documentData}
        currentUser={currentUser}
      />
      <UploadPanel />
    </>
  );
}

/** The layout matching a blob document's `type`. */
function FileLayout({
  documentId,
  doc,
  currentUser,
}: {
  documentId: string;
  doc: Document;
  currentUser: User;
}) {
  // Opening a blob document made before list previews existed makes its
  // preview, once per session; a refused upload (not an editor) is
  // remembered and not retried. Each viewer hands over what it already
  // downloaded — an image its bytes, a PDF its parsed document — so the file
  // is never fetched a second time just for the preview.
  const queryClient = useQueryClient();
  const needsThumbnail = !doc.thumbnailVersion;
  useEffect(() => {
    bindThumbnailQueryClient(queryClient);
  }, [queryClient]);

  if (doc.type === "image") {
    return (
      <ImageFileLayout
        documentId={documentId}
        title={doc.title}
        fileId={doc.fileId}
        workspaceId={doc.workspaceId}
        folderId={doc.folderId}
        needsThumbnail={needsThumbnail}
      />
    );
  }
  if (doc.type === "file") {
    return (
      <GenericFileLayout
        documentId={documentId}
        title={doc.title}
        fileId={doc.fileId}
        fileSize={doc.fileSize}
        createdAt={doc.createdAt}
        workspaceId={doc.workspaceId}
        folderId={doc.folderId}
      />
    );
  }
  return (
    <PdfFileLayout
      documentId={documentId}
      title={doc.title}
      fileId={doc.fileId}
      workspaceId={doc.workspaceId}
      folderId={doc.folderId}
      currentUser={currentUser}
      needsThumbnail={needsThumbnail}
    />
  );
}

export default FileDetail;
