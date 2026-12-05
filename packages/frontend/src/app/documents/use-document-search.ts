import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import {
  searchWorkspaceDocuments,
  type DocumentSearchResult,
} from "@/api/workspaces";
import type { Document, DocumentType, Folder } from "@/types/documents";
import { folderSubtreeIds, matchesSearch } from "./document-list-utils";

/**
 * Workspace title search for the documents list
 * (docs/design/document-search.md): the query, its scope, and the server
 * request behind the list's search mode. The row pieces are in
 * `document-search.tsx`.
 */

/** Where a search looks: the whole workspace, or the current folder's subtree. */
export type SearchScope = "all" | "folder";

/** The search state the page keeps in its URL and hands to the list. */
export interface DocumentSearchState {
  query: string;
  onQueryChange: (query: string) => void;
  scope: SearchScope;
  onScopeChange: (scope: SearchScope) => void;
}

/** A search response, tagged with the query it answers. */
type SearchData = DocumentSearchResult & { q: string };

/** How long typing pauses before the query goes to the server. */
const SEARCH_DEBOUNCE_MS = 200;

/**
 * `value`, once it has held still for `delayMs`. An empty value settles at
 * once: leaving search must not leave the last query pending, or typing
 * anew within the delay would briefly bring that query's results back.
 */
function useDebouncedValue(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (value === "") {
      setDebounced("");
      return;
    }
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/**
 * The server search behind the list's search mode, plus the folders that
 * match by name (the page already holds every folder of the workspace).
 *
 * `shownQuery` is the query the visible results answer — it lags the box
 * by the debounce and the request, and the previous results stay up while
 * the next ones load, so highlighting and folder matches follow it rather
 * than the box, keeping every row consistent with every other.
 */
export function useDocumentSearch({
  workspaceId,
  query,
  scopeFolderId,
  types,
  folders,
}: {
  workspaceId: string | undefined;
  query: string;
  scopeFolderId: string | null;
  types: ReadonlySet<DocumentType>;
  folders: readonly Folder[];
}) {
  const trimmed = query.trim();
  const active = !!workspaceId && trimmed !== "";
  const debounced = useDebouncedValue(trimmed, SEARCH_DEBOUNCE_MS);
  const typeList = useMemo(() => [...types].sort(), [types]);

  // The results last shown in this search — from the box filling to it
  // emptying — are the only ones that may stand in while the next query
  // loads. TanStack hands `placeholderData` the last query that had data,
  // which after clearing the box and typing anew is the finished search's;
  // and a cached result shown again in a new search must still stand in
  // when that search is edited. Recorded after each commit; the callback
  // reads it on a later render.
  const shown = useRef<SearchData | undefined>(undefined);

  const result = useQuery({
    queryKey: [
      "workspaces",
      workspaceId,
      "documents",
      "search",
      { q: debounced, folderId: scopeFolderId, types: typeList },
    ],
    queryFn: async ({ signal }) => ({
      q: debounced,
      ...(await searchWorkspaceDocuments(
        workspaceId!,
        { q: debounced, folderId: scopeFolderId, types: typeList },
        signal,
      )),
    }),
    enabled: active && debounced !== "",
    // Keep the last results on screen while the next query loads, but only
    // this search's: re-entering search must not flash old results.
    placeholderData: (previous) =>
      debounced !== "" && previous !== undefined && previous === shown.current
        ? keepPreviousData(previous)
        : undefined,
  });

  const settled =
    active && !result.isError && !result.isPlaceholderData
      ? result.data
      : undefined;
  useEffect(() => {
    if (!active) shown.current = undefined;
    else if (settled) shown.current = settled;
  }, [active, settled]);

  const shownQuery = active && !result.isError ? (result.data?.q ?? "") : "";

  const matchedFolders = useMemo(() => {
    if (!shownQuery) return [];
    const within = scopeFolderId
      ? folderSubtreeIds(folders, scopeFolderId)
      : null;
    return folders.filter(
      (f) =>
        (!within || (f.parentId !== null && within.has(f.parentId))) &&
        matchesSearch({ title: f.name }, shownQuery),
    );
  }, [folders, scopeFolderId, shownQuery]);

  return {
    /** The box holds a query: the list shows search results, not a folder. */
    active,
    /**
     * Results for `shownQuery`; empty until the first response, and after
     * a failed one — the last query's rows under a box showing the new
     * query would read as its results, and hide the retry.
     */
    documents:
      (active && !result.isError ? result.data?.documents : undefined) ??
      NO_DOCUMENTS,
    folders: matchedFolders,
    shownQuery,
    hasMore: active && !result.isError && !!result.data?.hasMore,
    /** No result has arrived for any query yet. */
    pending: active && result.data === undefined && !result.isError,
    /** A newer query than the shown one is on its way. */
    refreshing:
      active && (debounced !== trimmed || result.isFetching || result.isPlaceholderData),
    error: active ? result.error : null,
    retry: () => void result.refetch(),
  };
}

const NO_DOCUMENTS: Document[] = [];

