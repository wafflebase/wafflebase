import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import { IconChevronLeft, IconX } from "@tabler/icons-react";

import {
  searchMessages,
  type ChannelSummary,
  type ChatSearchResult,
} from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import { Button } from "@/components/ui/button";
import { chatAuthorName } from "@/components/chat/author-name";
import { dayLabel, formatTime } from "@/components/chat/format-time";
import { channelLabel } from "./group-channels";
import { chatPageMessages } from "./messages";
import { chatMessages } from "@/components/chat/messages";
import { splitMatches } from "@/lib/search-matches";

const PAGE = 20;

interface MessageSearchResultsProps {
  workspaceId: string;
  query: string;
  channels: ChannelSummary[];
  me: number;
  /** Where a result opens: its channel at `?message=`. */
  hrefFor: (result: ChatSearchResult) => string;
  /** A result was followed. */
  onOpen?: () => void;
  onClose: () => void;
  /** On a phone the results replace the page; Back closes them. */
  isMobile?: boolean;
}

/**
 * Message search results (docs/design/chat.md § Search), newest first, in
 * the Chat page's thread column. Each row names the channel, the author and
 * the time over a snippet with the matches marked, and opens the message
 * through `?message=`, where the conversation lands on it — or on its
 * thread's root with the thread open, for a thread reply.
 */
export function MessageSearchResults({
  workspaceId,
  query,
  channels,
  me,
  hrefFor,
  onOpen,
  onClose,
  isMobile = false,
}: MessageSearchResultsProps) {
  const search = useInfiniteQuery({
    queryKey: ["chat", "search", workspaceId, query],
    queryFn: ({ pageParam }) =>
      searchMessages(workspaceId, query, {
        limit: PAGE,
        before: pageParam ?? undefined,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.cursor,
  });
  const results = search.data?.pages.flatMap((p) => p.results) ?? [];

  // A new search takes focus, as the switcher it came from closes: the
  // heading, so the count and the list follow in reading order.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [query]);

  const t = chatPageMessages().search;
  const status = search.isError
    ? ""
    : search.data === undefined
      ? t.searching
      : search.hasNextPage
        ? t.moreThan(results.length)
        : t.results(results.length);

  const byId = new Map(channels.map((c) => [c.id, c]));
  const where = (id: string) => {
    const channel = byId.get(id);
    if (!channel) return t.aChannel;
    const label = channelLabel(channel, me);
    return channel.kind === "dm" ? label : `#${label}`;
  };

  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-2 md:px-4">
        {isMobile && (
          <Button
            variant="ghost"
            size="icon"
            aria-label={t.close}
            onClick={onClose}
          >
            <IconChevronLeft />
          </Button>
        )}
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="min-w-0 truncate text-sm font-semibold outline-none"
        >
          {t.heading(query)}
        </h2>
        {!isMobile && (
          <Button
            variant="ghost"
            size="icon"
            className="ml-auto size-8 pointer-coarse:size-11"
            aria-label={t.close}
            onClick={onClose}
          >
            <IconX />
          </Button>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {/* One region for every state, so each change is announced. */}
        <p role="status" className="sr-only">
          {status}
        </p>
        {search.isError && results.length === 0 ? (
          <div className="flex flex-col items-start gap-3 p-4 text-sm">
            <p role="alert">
              {userFacingError(search.error, t.failed)}
            </p>
            <Button size="sm" variant="outline" onClick={() => search.refetch()}>
              {chatMessages().common.retry}
            </Button>
          </div>
        ) : search.data === undefined ? (
          <p className="p-4 text-sm text-muted-foreground">
            {t.searching}
          </p>
        ) : results.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">
            {t.noMatch(query)}
          </p>
        ) : (
          <>
            <ul aria-label={t.list} className="py-1">
              {results.map((result) => (
                <li key={result.messageId}>
                  <Link
                    to={hrefFor(result)}
                    onClick={onOpen}
                    className="flex flex-col gap-0.5 px-4 py-2 text-sm outline-none hover:bg-muted focus-visible:bg-muted pointer-coarse:min-h-11"
                  >
                    <span className="flex min-w-0 items-baseline gap-1.5 text-xs text-muted-foreground">
                      <span className="truncate font-medium text-foreground">
                        {where(result.channelId)}
                      </span>
                      {result.threadRootId && (
                        <span className="shrink-0">{t.inThread}</span>
                      )}
                      <time
                        dateTime={result.createdAt}
                        className="ml-auto shrink-0 tabular-nums"
                      >
                        {dayLabel(result.createdAt)} {formatTime(result.createdAt)}
                      </time>
                    </span>
                    <span className="truncate font-medium">
                      {chatAuthorName(result)}
                    </span>
                    <span className="line-clamp-2 break-words text-muted-foreground">
                      {splitMatches(result.snippet, query).map((part, i) =>
                        i % 2 === 1 ? (
                          <mark
                            key={i}
                            className="rounded-xs bg-selected text-selected-foreground"
                          >
                            {part}
                          </mark>
                        ) : (
                          part
                        ),
                      )}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {search.hasNextPage && (
              <div className="border-t px-4 py-2">
                <Button
                  size="sm"
                  variant="ghost"
                  className="w-full"
                  disabled={search.isFetchingNextPage}
                  onClick={() => search.fetchNextPage()}
                >
                  {search.isFetchingNextPage
                    ? chatMessages().common.loading
                    : t.showMore}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
