import { useMemo } from "react";
import { IconList, IconSearch } from "@tabler/icons-react";
import { useLocation, useNavigate } from "react-router-dom";

import { CHAT_SEARCH_MIN } from "@/api/chat";
import { setQuery } from "@/app/documents/search-params";
import { workspaceDocumentsPath } from "@/app/workspaces/workspace-paths";
import { quickSwitcherMessages } from "../messages";
import type { SwitcherContext, SwitcherRow, SwitcherSection } from "../types";
import { DOCUMENT_ROWS, useDocumentSearchResults } from "./documents-source";

const ICON = "size-4 shrink-0 text-muted-foreground";

/** History state on a "Search messages" push made over the page itself. */
const SEARCH_OVER_PAGE = "quickSwitcherSearchOverPage";

/**
 * Whether the entry holding `?search=` was pushed by "Search messages" right
 * over the same page without it, so closing the results can step Back to
 * that entry instead of leaving a duplicate of it behind. False for a cold
 * load, a link, or a search opened from another page — Back would leave chat.
 */
export function searchOpenedOverPage(state: unknown): boolean {
  return (
    typeof state === "object" &&
    state !== null &&
    (state as Record<string, unknown>)[SEARCH_OVER_PAGE] === true
  );
}

/**
 * The switcher's action rows, always last and with no heading
 * (docs/design/quick-switcher.md § Sources): "Show all documents" when the
 * documents section holds back hits, then "Search messages" once the query
 * is long enough for chat search.
 */
export function useActionsSource({
  workspaceRef,
  query,
  open,
  activeChannelId,
  chatEnabled,
}: SwitcherContext): SwitcherSection {
  const navigate = useNavigate();
  const location = useLocation();
  // The documents section's own query: the same key, so one request.
  const documents = useDocumentSearchResults(workspaceRef, query, open);
  const trimmed = query.trim();
  // Judged on the results on screen, which answer a (possibly older) query;
  // recents (an empty shown query) never offer it.
  const moreDocuments =
    documents.query !== "" &&
    (documents.hasMore || documents.documents.length > DOCUMENT_ROWS);

  const rows = useMemo(() => {
    const t = quickSwitcherMessages().actions;
    const out: SwitcherRow[] = [];
    if (trimmed && moreDocuments) {
      out.push({
        key: "action-all-documents",
        label: t.allDocuments,
        render: () => (
          <>
            <IconList aria-hidden className={ICON} />
            <span className="min-w-0 flex-1 truncate">
              {t.allDocuments}
            </span>
          </>
        ),
        onPick: () => {
          const params = setQuery(new URLSearchParams(), trimmed).next;
          navigate(`${workspaceDocumentsPath(workspaceRef)}?${params}`);
        },
        muted: true,
      });
    }
    if (chatEnabled && trimmed.length >= CHAT_SEARCH_MIN) {
      out.push({
        key: "action-search-messages",
        label: t.searchMessages(trimmed),
        render: () => (
          <>
            <IconSearch aria-hidden className={ICON} />
            <span className="min-w-0 flex-1 truncate">
              {t.searchMessages(trimmed)}
            </span>
          </>
        ),
        onPick: () => {
          // On a channel, the channel stays behind the results; a push, so
          // Back closes them.
          const base = activeChannelId
            ? `/w/${workspaceRef}/chat/${activeChannelId}`
            : `/w/${workspaceRef}/chat`;
          const to = `${base}?search=${encodeURIComponent(trimmed)}`;
          const here = location.pathname === base;
          if (here && new URLSearchParams(location.search).has("search")) {
            // Results already up here: the new search takes their entry, as
            // they were opened, so closing still ends with none showing —
            // a push would leave Back (or a close by Back) on the old ones.
            navigate(to, {
              replace: true,
              state: searchOpenedOverPage(location.state)
                ? { [SEARCH_OVER_PAGE]: true }
                : undefined,
            });
            return;
          }
          navigate(to, {
            state: here ? { [SEARCH_OVER_PAGE]: true } : undefined,
          });
        },
        muted: true,
      });
    }
    return out;
  }, [
    trimmed,
    moreDocuments,
    workspaceRef,
    activeChannelId,
    chatEnabled,
    location,
    navigate,
  ]);

  return { id: "actions", rows };
}
