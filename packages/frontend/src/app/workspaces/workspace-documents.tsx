import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams, useSearchParams } from "react-router-dom";
import {
  fetchWorkspaceDocuments,
  fetchWorkspaces,
  type Workspace,
} from "@/api/workspaces";
import { writeLastSection } from "@/app/workspaces/last-section";
import { fetchFolders } from "@/api/folders";
import { isAuthExpiredError } from "@/api/auth";
import { Document, Folder } from "@/types/documents";
import { DocumentList } from "@/app/documents/document-list";
import { PullToRefresh } from "@/app/documents/pull-to-refresh";
import {
  openFolder,
  readSearchParams,
  setPage,
  setQuery,
  setScope,
  type ParamsEdit,
} from "@/app/documents/search-params";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadErrorState } from "@/components/load-error-state";
import { workspaceDocumentsMessages } from "./documents.messages";

/** Stable while loading, so the list never sees a fresh `[]` per render. */
const NO_DOCUMENTS: Document[] = [];

/**
 * Renders the workspace-scoped documents page.
 */
export default function WorkspaceDocuments() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const t = workspaceDocumentsMessages();
  const {
    folderId,
    query: searchQuery,
    scope: searchScope,
    pageIndex,
  } = readSearchParams(searchParams);
  // The edits are pure: `replace` is read off this render's params, the
  // new params are built from the latest ones.
  const applyParams = (edit: (params: URLSearchParams) => ParamsEdit) =>
    setSearchParams((prev) => edit(prev).next, {
      replace: edit(searchParams).replace,
    });

  // The workspace home sends the person back here next time. The memory is
  // keyed by id, and the URL may carry the slug.
  const { data: workspaces } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
  });
  const resolvedId = workspaces?.find(
    (w) => w.slug === workspaceId || w.id === workspaceId,
  )?.id;
  useEffect(() => {
    if (resolvedId) writeLastSection(resolvedId, "documents");
  }, [resolvedId]);

  const { data: folders = [], isLoading: foldersLoading } = useQuery<
    Array<Folder>
  >({
    queryKey: ["workspaces", workspaceId, "folders"],
    queryFn: () => fetchFolders(workspaceId!),
    enabled: !!workspaceId,
  });

  // `isFetching` is deliberately not destructured: react-query re-renders
  // only for the result fields a component reads, and `isFetching` flips
  // twice on every 5 s poll. Read here, it re-rendered the whole list each poll even when nothing changed
  // (and, with the cells' old remounting, flashed every thumbnail). Only the
  // error state's Retry needs it, so only that branch reads it.
  const documentsQuery = useQuery<Array<Document>>({
    queryKey: ["workspaces", workspaceId, "documents", folderId ?? "root"],
    queryFn: () => fetchWorkspaceDocuments(workspaceId!, folderId),
    enabled: !!workspaceId,
    // Refresh "currently editing" indicators without forcing a manual reload.
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
  const { data: documents = NO_DOCUMENTS, isLoading, isError, error } =
    documentsQuery;

  // Folders too: they are rows, and a list drawn before they arrive would
  // count too few pages and clamp a restored `?page=` back to page 1.
  if (isLoading || foldersLoading) {
    return (
      <div
        className="p-4 lg:p-6 space-y-4"
        role="status"
        aria-busy="true"
        aria-label={t.loading}
      >
        <div className="flex items-center justify-between">
          <Skeleton className="h-9 w-64" />
          <Skeleton className="h-9 w-36" />
        </div>
        <div className="rounded-md border">
          <div className="p-4 space-y-3">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        </div>
      </div>
    );
  }

  if (isError) {
    if (isAuthExpiredError(error)) {
      return null;
    }
    return (
      <LoadErrorState
        title={t.loadFailed}
        error={error}
        onRetry={() => void documentsQuery.refetch()}
        isRetrying={documentsQuery.isFetching}
        noAccessMessage={t.noAccess}
      />
    );
  }

  return (
    <div className="p-4 lg:p-6">
      <PullToRefresh
        // The folder's list, the recents and the folders: everything here
        // hangs off these two keys.
        onRefresh={() =>
          Promise.all(
            ["documents", "folders"].map((part) =>
              queryClient.invalidateQueries(
                { queryKey: ["workspaces", workspaceId, part] },
                { throwOnError: true },
              ),
            ),
          )
        }
      />
      <DocumentList
        data={documents}
        workspaceId={workspaceId}
        folders={folders}
        folderId={folderId}
        onNavigateFolder={(id) =>
          // From the breadcrumb, a folder row or a result's location.
          applyParams((params) => openFolder(params, id))
        }
        search={{
          query: searchQuery,
          onQueryChange: (q) => applyParams((params) => setQuery(params, q)),
          scope: searchScope,
          onScopeChange: (scope) =>
            applyParams((params) => setScope(params, scope)),
        }}
        pageIndex={pageIndex}
        onPageIndexChange={(index) =>
          applyParams((params) => setPage(params, index))
        }
      />
    </div>
  );
}
