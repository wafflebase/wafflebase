import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  IconHash,
  IconLock,
  IconSearch,
  IconUser,
  IconUsers,
} from "@tabler/icons-react";
import { toast } from "sonner";

import { CHAT_SEARCH_MIN, type ChannelSummary } from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { channelCount } from "@/components/chat/chat-cache";
import { readRecentChannels } from "@/components/chat/last-channel";
import { PresenceMark, PresenceText } from "@/components/chat/presence-mark";
import { useOpenDm } from "@/components/chat/use-chat";
import { dmPeer } from "@/components/chat/use-presence";
import { useWorkspaceMembersQuery } from "@/components/comments/use-workspace-members";
import { cn } from "@/lib/utils";
import {
  switcherItems,
  unreadDescription,
  type SwitcherItem,
} from "./group-channels";
import { chatPageMessages } from "./messages";

interface ChannelSwitcherProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  channels: ChannelSummary[];
  me: number;
  /** The open channel, which is not offered as a recent one. */
  activeId?: string | null;
  onPick: (channelId: string) => void;
  /** Search messages for the query; offered as the list's last row. */
  onSearch?: (query: string) => void;
  /**
   * Where focus goes after a pick when nothing took it. The dialog would
   * otherwise hand it back to whatever opened it, not to where the reader
   * went.
   */
  restoreFocus?: () => void;
}

type Row = SwitcherItem | { kind: "search"; key: string; label: string };

/**
 * Mod+K: jump to a channel, DM or person by typing part of its name, or
 * search messages for what was typed. A combobox over a listbox — ↑/↓ move,
 * Enter opens, Esc closes — rather than a command palette.
 */
export function ChannelSwitcher({
  open,
  onOpenChange,
  workspaceId,
  channels,
  me,
  activeId = null,
  onPick,
  onSearch,
  restoreFocus,
}: ChannelSwitcherProps) {
  const t = chatPageMessages().switcher;
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const listRef = useRef<HTMLUListElement>(null);
  // Set by a pick, read when the dialog finishes closing.
  const picked = useRef(false);
  const openDm = useOpenDm(workspaceId);
  // Read only while open; the cache is the workspace detail's own.
  const { members } = useWorkspaceMembersQuery(open ? workspaceId : undefined);
  const people = useMemo(
    () =>
      members.map((m) => ({
        id: Number(m.userId),
        username: m.username,
        photo: m.photo ?? null,
        kind: m.kind,
      })),
    [members],
  );
  const trimmed = query.trim();
  const rows = useMemo<Row[]>(() => {
    const items: Row[] = switcherItems(channels, me, query, {
      people,
      recent,
      activeId,
    });
    if (onSearch && trimmed.length >= CHAT_SEARCH_MIN) {
      items.push({
        kind: "search",
        key: "search",
        label: chatPageMessages().switcher.searchFor(trimmed),
      });
    }
    return items;
  }, [channels, me, query, people, recent, activeId, onSearch, trimmed]);

  // Each opening starts empty, at the top — reset while rendering the open,
  // not in an effect after it, so the last query never flashes.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setQuery("");
      setActive(0);
      setRecent(readRecentChannels(workspaceId));
    }
  }

  const index = Math.min(active, Math.max(rows.length - 1, 0));
  const activeRow = rows[index];

  useEffect(() => {
    // jsdom has no scrollIntoView; a real browser always does.
    listRef.current?.children[index]?.scrollIntoView?.({ block: "nearest" });
  }, [index, rows]);

  const pick = (row: Row) => {
    picked.current = true;
    onOpenChange(false);
    if (row.kind === "channel") {
      onPick(row.channel.id);
    } else if (row.kind === "search") {
      onSearch?.(trimmed);
    } else {
      openDm.mutate([row.user.id], {
        onSuccess: (dm) => onPick(dm.id),
        onError: (err) =>
          toast.error(
            userFacingError(err, chatPageMessages().toasts.openFailed),
          ),
      });
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((index + step + rows.length) % rows.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (activeRow) pick(activeRow);
    }
  };

  const optionId = (row: Row) => `chat-switcher-${row.key}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="top-[15%] translate-y-0 gap-0 p-0 sm:max-w-md"
        onCloseAutoFocus={(e) => {
          if (!picked.current) return;
          picked.current = false;
          // Not back to the trigger: the reader went somewhere. What opened
          // there (the composer's autoFocus, the search results) keeps
          // focus; with nothing focused, the page decides.
          e.preventDefault();
          const current = document.activeElement;
          if (!current || current === document.body) restoreFocus?.();
        }}
      >
        <DialogTitle className="sr-only">{t.title}</DialogTitle>
        <DialogDescription className="sr-only">
          {t.description}
        </DialogDescription>
        <div className="border-b p-3 pr-12">
          <input
            role="combobox"
            // The list is gone when nothing matches, so nothing to point at.
            aria-expanded={rows.length > 0}
            aria-controls={rows.length > 0 ? "chat-switcher-list" : undefined}
            aria-activedescendant={activeRow ? optionId(activeRow) : undefined}
            aria-autocomplete="list"
            aria-label={t.input}
            placeholder={t.placeholder}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            autoFocus
            className="caret-primary placeholder:text-muted-foreground h-9 w-full bg-transparent px-1 text-base outline-none md:pointer-fine:text-sm"
          />
        </div>
        {rows.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            {t.noMatch(trimmed)}
          </p>
        ) : (
          <ul
            ref={listRef}
            id="chat-switcher-list"
            role="listbox"
            aria-label={t.list}
            className="max-h-80 overflow-y-auto p-1"
          >
            {rows.map((row, i) => (
              <li
                key={row.key}
                id={optionId(row)}
                role="option"
                aria-selected={i === index}
                // Keep focus in the input, where typing continues.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(row)}
                onMouseMove={() => i !== index && setActive(i)}
                className={cn(
                  "flex h-8 cursor-default items-center gap-2 rounded-sm px-2 text-sm pointer-coarse:min-h-11",
                  i === index
                    ? "bg-accent text-accent-foreground"
                    : row.kind === "search" && "text-muted-foreground",
                )}
              >
                <RowContent row={row} workspaceId={workspaceId} me={me} />
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

const ICON = "size-4 shrink-0 text-muted-foreground";

/** An option's icon, name, presence and unread marks, as a channel row has. */
function RowContent({
  row,
  workspaceId,
  me,
}: {
  row: Row;
  workspaceId: string;
  me: number;
}) {
  if (row.kind === "search") {
    return (
      <>
        <IconSearch aria-hidden className={ICON} />
        <span className="min-w-0 flex-1 truncate">{row.label}</span>
      </>
    );
  }
  if (row.kind === "person") {
    return (
      <>
        <span className="relative flex shrink-0">
          <IconUser aria-hidden className={ICON} />
          <PresenceMark
            workspaceId={workspaceId}
            userId={row.user.id}
            kind={row.user.kind}
          />
        </span>
        <span className="min-w-0 flex-1 truncate">{row.label}</span>
        <PresenceText
          workspaceId={workspaceId}
          userId={row.user.id}
          kind={row.user.kind}
        />
      </>
    );
  }
  const { channel } = row;
  const peer = dmPeer(channel, me);
  const unread = channel.unreadCount > 0;
  const count = channelCount(channel);
  const description = unreadDescription(channel);
  return (
    <>
      <span className="relative flex shrink-0">
        <ChannelIcon channel={channel} />
        {peer && (
          <PresenceMark
            workspaceId={workspaceId}
            userId={peer.id}
            kind={peer.kind}
          />
        )}
      </span>
      <span className={cn("min-w-0 flex-1 truncate", unread && "font-semibold")}>
        {row.label}
      </span>
      {peer && (
        <PresenceText workspaceId={workspaceId} userId={peer.id} kind={peer.kind} />
      )}
      {description && <span className="sr-only">, {description}</span>}
      {row.joinable && (
        <span className="shrink-0 text-xs text-muted-foreground">
          {chatPageMessages().switcher.notJoined}
        </span>
      )}
      {count > 0 ? (
        <Badge className="h-5 min-w-5 px-1.5 text-2xs tabular-nums" aria-hidden>
          {count > 99 ? "99+" : count}
        </Badge>
      ) : unread ? (
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-foreground" />
      ) : null}
    </>
  );
}

function ChannelIcon({ channel }: { channel: ChannelSummary }) {
  if (channel.kind === "private") return <IconLock aria-hidden className={ICON} />;
  if (channel.kind === "dm") {
    const Icon = channel.members.length > 2 ? IconUsers : IconUser;
    return <Icon aria-hidden className={ICON} />;
  }
  return <IconHash aria-hidden className={ICON} />;
}
