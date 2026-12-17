import { useState } from "react";
import { Link } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import { IconFiles } from "@tabler/icons-react";

import { fetchChannelFiles, type ChatFileDto } from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import { typeMeta } from "@/app/documents/document-type-meta";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { anchorLabel, buildDocumentPath } from "@/components/chat/document-link";
import { cn } from "@/lib/utils";
import { intlLocale } from "@/lib/i18n/format";
import { chatMessages } from "@/components/chat/messages";
import { chatPageMessages } from "./messages";

const PAGE = 50;

/** The share date, e.g. "Nov 25", in the UI locale. */
function sharedAtLabel(iso: string): string {
  return new Date(iso).toLocaleDateString(intlLocale(), {
    month: "short",
    day: "numeric",
  });
}

/**
 * The Files query, asked only while the popover is open: every viewer of a
 * busy channel would otherwise re-read it on each new message. Each open
 * refetches it (the data is stale at once), so a card posted since the last
 * look shows the next time somebody looks.
 */
function useChannelFiles(
  workspaceId: string,
  channelId: string,
  enabled: boolean,
) {
  return useInfiniteQuery({
    queryKey: ["chat", channelId, "files"],
    queryFn: ({ pageParam }) =>
      fetchChannelFiles(workspaceId, channelId, {
        limit: PAGE,
        before: pageParam ?? undefined,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.cursor,
    enabled,
  });
}

interface ChannelFilesButtonProps {
  workspaceId: string;
  channelId: string;
}

/**
 * The channel header's Files: every document a message here links to, once,
 * newest share first (`docs/design/chat.md` § Surfaces). Each row opens the
 * document with the chat panel on this channel. The count appears once the
 * list has been opened, and is as of that open.
 */
export function ChannelFilesButton({
  workspaceId,
  channelId,
}: ChannelFilesButtonProps) {
  const [open, setOpen] = useState(false);
  const files = useChannelFiles(workspaceId, channelId, open);
  const rows = files.data?.pages.flatMap((p) => p.files) ?? [];
  const more = files.hasNextPage;
  const count =
    files.data === undefined ? undefined : `${rows.length}${more ? "+" : ""}`;
  const t = chatPageMessages().files;
  const label =
    count === undefined
      ? t.files
      : t.count(count, rows.length === 1 && !more);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0 gap-1 px-2 tabular-nums pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          aria-label={label}
        >
          <IconFiles />
          {/* By the header's width, not the viewport's: an open thread
              narrows the conversation on a wide screen too, and the word
              would squeeze the channel name out. */}
          <span className="hidden @md/channel-header:inline">{t.files}</span>
          {count !== undefined && <span>{count}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-80 max-w-[calc(100vw-2rem)] p-0"
        aria-label={t.popover}
      >
        <p className="border-b px-3 py-2 text-xs font-medium text-muted-foreground">
          {t.files}
        </p>
        {files.isError && rows.length === 0 ? (
          <div className="flex flex-col items-start gap-2 px-3 py-3 text-sm">
            <p>{userFacingError(files.error, t.loadFailed)}</p>
            <Button size="sm" variant="outline" onClick={() => files.refetch()}>
              {chatMessages().common.retry}
            </Button>
          </div>
        ) : files.data === undefined ? (
          <p className="px-3 py-3 text-sm text-muted-foreground">
            {chatMessages().common.loading}
          </p>
        ) : rows.length === 0 ? (
          <p className="px-3 py-3 text-sm text-muted-foreground">
            {t.empty}
          </p>
        ) : (
          <ul className="py-1">
            {rows.map((file) => (
              <li key={file.documentId}>
                <FileRow
                  file={file}
                  channelId={channelId}
                  onOpen={() => setOpen(false)}
                />
              </li>
            ))}
          </ul>
        )}
        {more && (
          <div className="border-t px-3 py-2">
            <Button
              size="sm"
              variant="ghost"
              className="w-full"
              disabled={files.isFetchingNextPage}
              onClick={() => files.fetchNextPage()}
            >
              {files.isFetchingNextPage
                ? chatMessages().common.loading
                : t.showMore}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function FileRow({
  file,
  channelId,
  onOpen,
}: {
  file: ChatFileDto;
  channelId: string;
  onOpen: () => void;
}) {
  const { Icon, color } = typeMeta(file.type);
  const label = anchorLabel(file.anchor);
  const who = file.sharedBy?.username ?? chatMessages().common.deletedUser;
  return (
    <Link
      to={buildDocumentPath(
        { id: file.documentId, type: file.type },
        { chat: channelId, at: file.anchor },
      )}
      onClick={onOpen}
      className="flex items-start gap-2 px-3 py-2 text-sm outline-none hover:bg-muted focus-visible:bg-muted pointer-coarse:min-h-11"
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", color)} aria-hidden="true" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{file.title}</span>
        {label && (
          <span className="truncate text-xs text-muted-foreground">{label}</span>
        )}
        <span className="truncate text-xs text-muted-foreground">
          {who} ·{" "}
          <time dateTime={file.sharedAt}>
            {sharedAtLabel(file.sharedAt)}
          </time>
        </span>
      </span>
    </Link>
  );
}
