import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";

import { fetchRecentWorkspaceDocuments } from "@/api/workspaces";
import { getDocumentPath } from "@/app/documents/document-list-utils";
import { HighlightedTitle } from "@/app/documents/document-search";
import { typeMeta } from "@/app/documents/document-type-meta";
import { useDocumentSearchQuery } from "@/app/documents/use-document-search";
import type { Document } from "@/types/documents";
import { quickSwitcherMessages } from "../messages";
import type { SwitcherContext, SwitcherSection } from "../types";

/** Search hits the section shows; more earns the "Show all" action row. */
export const DOCUMENT_ROWS = 6;
/** Recent documents the section shows before anything is typed. */
const RECENT_ROWS = 5;
/**
 * What the recents request asks for: the documents list's Recents row
 * (`workspace-recents.tsx`) asks for 6 under the same key, so the two
 * share one cache entry and the section shows the first five.
 */
const RECENT_FETCH = 6;

const NO_DOCUMENTS: Document[] = [];
const NO_TYPES: string[] = [];

/**
 * The documents behind the switcher (docs/design/quick-switcher.md §
 * Sources): recently modified ones with nothing typed, else a debounced
 * title search across the workspace.
 *
 * `query` is the query the returned documents answer, which lags the box.
 * Between keystrokes the previous results stay up, so the section never
 * flashes empty. Recents never stand in for a typed query — they do not
 * answer it, and Enter would open one — so until a search's first response
 * arrives the list is empty and loading, and a failed search (or, with
 * nothing typed, failed recents) leaves it empty with `failed` set (and
 * `retry` to ask again). The search is the
 * documents list's own (`useDocumentSearchQuery`) for an unscoped,
 * unfiltered search, so each view reuses the other's results. Pass
 * `workspaceRef` (the route's segment), as the documents list does.
 */
export function useDocumentSearchResults(
  workspaceRef: string,
  query: string,
  open: boolean,
): {
  documents: Document[];
  hasMore: boolean;
  query: string;
  isLoading: boolean;
  failed: boolean;
  retry: () => void;
} {
  const recent = useQuery<Document[]>({
    queryKey: ["workspaces", workspaceRef, "documents", "@recent"],
    queryFn: () => fetchRecentWorkspaceDocuments(workspaceRef, RECENT_FETCH),
    enabled: open,
  });

  const {
    result: search,
    active: searching,
    trimmed,
    debounced,
  } = useDocumentSearchQuery({
    workspaceRef,
    query,
    folderId: null,
    types: NO_TYPES,
    enabled: open,
  });
  const retry = () => void (searching ? search.refetch() : recent.refetch());
  // Settled on the query in the box: one typed since the failure is pending.
  const failed =
    searching && debounced === trimmed && search.isError && !search.isFetching;

  const result =
    searching && !search.isError && debounced !== "" ? search.data : undefined;
  if (result) {
    return {
      documents: result.documents,
      hasMore: result.hasMore,
      query: result.q,
      isLoading: result.q !== trimmed || search.isFetching,
      failed: false,
      retry,
    };
  }
  if (searching) {
    return {
      documents: NO_DOCUMENTS,
      hasMore: false,
      query: trimmed,
      isLoading: !failed,
      failed,
      retry,
    };
  }
  // Recents that never arrived: settled once no retry is in flight.
  const recentErrored = open && !recent.data && recent.isError;
  return {
    documents: recent.data ?? NO_DOCUMENTS,
    hasMore: false,
    query: "",
    isLoading:
      open && (recent.isPending || (recentErrored && recent.isFetching)),
    failed: recentErrored && !recent.isFetching,
    retry,
  };
}

/**
 * The switcher's documents section: the first few search hits, or the
 * recently modified documents with nothing typed. A row is the type icon
 * and the title with the matched part highlighted.
 */
export function useDocumentsSource({
  workspaceRef,
  query,
  open,
}: SwitcherContext): SwitcherSection {
  const navigate = useNavigate();
  const results = useDocumentSearchResults(workspaceRef, query, open);
  const { documents, query: shownQuery, isLoading, failed, retry } = results;
  const t = quickSwitcherMessages().sections;

  const rows = useMemo(
    () =>
      documents
        .slice(0, shownQuery ? DOCUMENT_ROWS : RECENT_ROWS)
        .map((doc) => {
          const { Icon, color } = typeMeta(doc.type);
          return {
            key: `doc-${doc.id}`,
            label: doc.title,
            render: () => (
              <>
                <Icon className={`size-4 shrink-0 ${color}`} />
                <span className="min-w-0 flex-1 truncate">
                  <HighlightedTitle title={doc.title} query={shownQuery} />
                </span>
              </>
            ),
            onPick: () => navigate(getDocumentPath(doc)),
          };
        }),
    [documents, shownQuery, navigate],
  );

  return {
    id: "documents",
    heading: shownQuery ? t.documents : t.recentDocuments,
    rows,
    loading: isLoading,
    error: failed
      ? shownQuery
        ? t.documentsFailed
        : t.recentFailed
      : undefined,
    onRetry: failed ? retry : undefined,
  };
}
