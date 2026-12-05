import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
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
import type { SearchScope } from "@/app/documents/use-document-search";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadErrorState } from "@/components/load-error-state";

/**
 * Renders the workspace-scoped documents page.
 */
export default function WorkspaceDocuments() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const folderId = searchParams.get("folder");
  // Search lives in the URL (docs/design/document-search.md) so opening a
  // result and coming Back lands on the same results. Edits replace the
  // entry: a keystroke is not a step Back should walk through.
  const searchQuery = searchParams.get("q") ?? "";
  const searchScope: SearchScope =
    searchParams.get("in") === "folder" ? "folder" : "all";
  const updateParams = (
    edit: (next: URLSearchParams) => void,
    replace: boolean,
  ) =>
    setSearchParams(
      (prev) => {
        // Merge rather than replace so any unrelated future query param on
        // this route survives.
        const next = new URLSearchParams(prev);
        edit(next);
        return next;
      },
      { replace },
    );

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

  const { data: folders = [] } = useQuery<Array<Folder>>({
    queryKey: ["workspaces", workspaceId, "folders"],
    queryFn: () => fetchFolders(workspaceId!),
    enabled: !!workspaceId,
  });

  const {
    data: documents = [],
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery<Array<Document>>({
    queryKey: ["workspaces", workspaceId, "documents", folderId ?? "root"],
    queryFn: () => fetchWorkspaceDocuments(workspaceId!, folderId),
    enabled: !!workspaceId,
    // Refresh "currently editing" indicators without forcing a manual reload.
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });

  if (isLoading) {
    return (
      <div className="p-4 lg:p-6 space-y-4">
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
        title="Couldn't load documents."
        error={error}
        onRetry={() => void refetch()}
        isRetrying={isFetching}
        noAccessMessage="This workspace doesn't exist, or you no longer have access to it."
      />
    );
  }

  return (
    <div className="p-4 lg:p-6">
      <DocumentList
        data={documents}
        workspaceId={workspaceId}
        folders={folders}
        folderId={folderId}
        onNavigateFolder={(id) =>
          // Opening a folder — from the breadcrumb, a folder row or a
          // result's location — leaves search.
          updateParams((next) => {
            if (id) next.set("folder", id);
            else next.delete("folder");
            next.delete("q");
            next.delete("in");
          }, false)
        }
        search={{
          query: searchQuery,
          onQueryChange: (q) =>
            updateParams((next) => {
              if (q) next.set("q", q);
              else {
                next.delete("q");
                next.delete("in");
              }
            }, true),
          scope: searchScope,
          onScopeChange: (scope) =>
            updateParams((next) => {
              if (scope === "folder") next.set("in", "folder");
              else next.delete("in");
            }, true),
        }}
      />
    </div>
  );
}
