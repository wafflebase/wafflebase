import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";

import {
  fetchRecentWorkspaceDocuments,
  searchWorkspaceDocuments,
  type DocumentSearchResult,
} from "@/api/workspaces";
import { getDocumentPath } from "@/app/documents/document-list-utils";
import { HighlightedTitle } from "@/app/documents/document-search";
import { typeMeta } from "@/app/documents/document-type-meta";
import type { Document } from "@/types/documents";
import { quickSwitcherMessages } from "../messages";
import type { SwitcherContext, SwitcherSection } from "../types";

/** How long typing pauses before the query goes to the server. */
const SEARCH_DEBOUNCE_MS = 200;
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

/** A search response, tagged with the query it answers. */
type SearchData = DocumentSearchResult & { q: string };

const NO_DOCUMENTS: Document[] = [];
const NO_TYPES: string[] = [];

/**
 * `value`, once it has held still for `delayMs`. An empty value settles at
 * once, so clearing the box never leaves the last query pending.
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
 * The documents behind the switcher (docs/design/quick-switcher.md §
 * Sources): recently modified ones with nothing typed, else a debounced
 * title search across the workspace.
 *
 * `query` is the query the returned documents answer, which lags the box.
 * Between keystrokes the previous results stay up, so the section never
 * flashes empty. Recents never stand in for a typed query — they do not
 * answer it, and Enter would open one — so until a search's first response
 * arrives the list is empty and loading, and a failed search leaves it
 * empty and settled. The search shares the documents list's
 * React Query key for an unscoped, unfiltered search, so each view reuses
 * the other's results. Those keys hold the route's workspace segment (slug
 * or id), as the endpoints accept either, so pass `workspaceRef`, not the
 * resolved id.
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
} {
  const trimmed = query.trim();
  const debounced = useDebouncedValue(trimmed, SEARCH_DEBOUNCE_MS);
  const searching = open && trimmed !== "";

  const recent = useQuery<Document[]>({
    queryKey: ["workspaces", workspaceRef, "documents", "@recent"],
    queryFn: () => fetchRecentWorkspaceDocuments(workspaceRef, RECENT_FETCH),
    enabled: open,
  });

  // The results last shown since the box filled are the only ones that may
  // stand in while the next query loads; a search from an earlier opening
  // must not come back for a new one. Recorded after each commit.
  const shown = useRef<SearchData | undefined>(undefined);
  const search = useQuery({
    queryKey: [
      "workspaces",
      workspaceRef,
      "documents",
      "search",
      // The documents list's key with scope "all" and no type filter.
      { q: debounced, folderId: null, types: NO_TYPES },
    ],
    queryFn: async ({ signal }): Promise<SearchData> => ({
      q: debounced,
      ...(await searchWorkspaceDocuments(
        workspaceRef,
        { q: debounced, folderId: null, types: NO_TYPES },
        signal,
      )),
    }),
    enabled: searching && debounced !== "",
    placeholderData: (previous) =>
      previous !== undefined && previous === shown.current
        ? keepPreviousData(previous)
        : undefined,
  });

  const settled =
    searching && !search.isError && !search.isPlaceholderData
      ? search.data
      : undefined;
  useEffect(() => {
    if (!searching) shown.current = undefined;
    else if (settled) shown.current = settled;
  }, [searching, settled]);

  const result =
    searching && !search.isError && debounced !== "" ? search.data : undefined;
  if (result) {
    return {
      documents: result.documents,
      hasMore: result.hasMore,
      query: result.q,
      isLoading: result.q !== trimmed || search.isFetching,
    };
  }
  if (searching) {
    return {
      documents: NO_DOCUMENTS,
      hasMore: false,
      query: trimmed,
      isLoading: !search.isError,
    };
  }
  return {
    documents: recent.data ?? NO_DOCUMENTS,
    hasMore: false,
    query: "",
    isLoading: open && recent.isPending,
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
  const { documents, query: shownQuery, isLoading } = results;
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
  };
}
