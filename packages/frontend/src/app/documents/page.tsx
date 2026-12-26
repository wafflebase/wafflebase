import { useQuery } from "@tanstack/react-query";
import { fetchDocuments } from "@/api/documents";
import { isAuthExpiredError } from "@/api/auth";
import { Document } from "@/types/documents";
import { DocumentList } from "@/app/documents/document-list";
import { PullToRefresh } from "@/app/documents/pull-to-refresh";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadErrorState } from "@/components/load-error-state";
import { documentListMessages } from "./document-list.messages";

/** Stable while loading, so the list never sees a fresh `[]` per render. */
const NO_DOCUMENTS: Document[] = [];

/**
 * Renders the documents page entry component.
 */
export default function Page() {
  // `isFetching` is deliberately not destructured: react-query re-renders
  // only for the result fields a component reads, and `isFetching` flips
  // twice on every 5 s poll. Read here, it re-rendered the whole list each poll even when nothing changed
  // (and, with the cells' old remounting, flashed every thumbnail). Only the
  // error state's Retry needs it, so only that branch reads it.
  const documentsQuery = useQuery<Array<Document>>({
    queryKey: ["documents"],
    queryFn: fetchDocuments,
    // Refresh "currently editing" indicators without forcing a manual reload.
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
  });
  const { data: documents = NO_DOCUMENTS, isLoading, isError, error } =
    documentsQuery;

  if (isLoading) {
    return (
      <div
        className="p-4 lg:p-6 space-y-4"
        role="status"
        aria-busy="true"
        aria-label={documentListMessages().loading}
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
        title={documentListMessages().loadFailed}
        error={error}
        onRetry={() => void documentsQuery.refetch()}
        isRetrying={documentsQuery.isFetching}
      />
    );
  }

  return (
    <div className="p-4 lg:p-6">
      <PullToRefresh onRefresh={() => documentsQuery.refetch({ throwOnError: true })} />
      <DocumentList data={documents} />
    </div>
  );
}
