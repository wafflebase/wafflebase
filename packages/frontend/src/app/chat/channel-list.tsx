import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { Link, useParams } from "react-router-dom";
import {
  IconArchive,
  IconChecks,
  IconChevronRight,
  IconDoorExit,
  IconHash,
  IconKeyboard,
  IconLink,
  IconListSearch,
  IconLock,
  IconMessagePlus,
  IconPencil,
  IconPlus,
} from "@tabler/icons-react";
import { toast } from "sonner";
import { ariaKeyShortcuts, formatCombo } from "@wafflebase/core/keymap";
import { copyText } from "@wafflebase/core/clipboard";

import type { ChannelSummary } from "@/api/chat";
import { channelCount } from "@/components/chat/chat-cache";
import { draftStore } from "@/components/chat/draft-store";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { routerBasename } from "@/components/chat/document-link";
import { AuthorAvatar } from "@/components/comments/components/AuthorAvatar";
import { PresenceMark, PresenceText } from "@/components/chat/presence-mark";
import { dmPeer } from "@/components/chat/use-presence";
import { useCoarsePointer } from "@/hooks/use-coarse-pointer";
import { useLongPress } from "@/hooks/use-long-press";
import { cn } from "@/lib/utils";

import { chatMessages } from "@/components/chat/messages";
import { channelMenu, openedFrom } from "./chat-layout";
import { chatPageMessages } from "./messages";
import {
  browsableChannels,
  channelLabel,
  groupChannels,
  unreadDescription,
} from "./group-channels";

const ARCHIVED_OPEN_KEY = (workspaceId: string) =>
  `wafflebase:chat-archived-open:${workspaceId}`;

function readArchivedOpen(workspaceId: string): boolean {
  try {
    return window.localStorage.getItem(ARCHIVED_OPEN_KEY(workspaceId)) === "1";
  } catch {
    return false;
  }
}

function writeArchivedOpen(workspaceId: string, open: boolean): void {
  try {
    if (open) window.localStorage.setItem(ARCHIVED_OPEN_KEY(workspaceId), "1");
    else window.localStorage.removeItem(ARCHIVED_OPEN_KEY(workspaceId));
  } catch {
    // A convenience only.
  }
}

interface ChannelListProps {
  /** Keys the remembered state of the Archived section. */
  workspaceId: string;
  channels: ChannelSummary[];
  isLoading: boolean;
  /** The list failed to load; shown instead of a misleading empty state. */
  isError?: boolean;
  onRetry?: () => void;
  activeChannelId: string | null;
  me: number;
  /** Builds the link for one channel. */
  hrefFor: (channelId: string) => string;
  /**
   * Where the list was scrolled to, kept by the page: one pane at a time, a
   * channel replaces the list, and Back returns to the same rows.
   */
  scrollTop?: RefObject<number>;
  onNewChannel: () => void;
  /** Opens the channel dialog on its Browse tab. */
  onBrowse: () => void;
  onNewMessage: () => void;
  /** Opens the shortcut sheet, Mod+/'s dialog. */
  onShowShortcuts?: () => void;
  /** A row menu's Mark as read: read the channel without opening it. */
  onMarkRead?: (channel: ChannelSummary) => void;
  /** A row menu's Leave, offered where the header's menu offers it. */
  onLeave?: (channel: ChannelSummary) => void;
}

/** What every row's menu (right-click, or a long press) can do. */
interface RowActions {
  onMarkRead?: (channel: ChannelSummary) => void;
  onLeave?: (channel: ChannelSummary) => void;
}

/**
 * The Chat page's second column: Channels, Direct messages, then — only when
 * there are any — the archived channels the caller is in, collapsed. An unread
 * channel's name is bold; a mention, or anything unread in a DM, shows as a
 * count, other unread as a dot. Archived channels show neither: nothing can
 * be posted there, and the Chat badge does not count them either.
 *
 * A public channel open as a preview — not joined — shows in Channels in
 * italics while it is open. "Browse channels" closes the section whenever
 * there are public channels the caller has not joined.
 */
export function ChannelList({
  workspaceId,
  channels,
  isLoading,
  isError = false,
  onRetry,
  activeChannelId,
  me,
  hrefFor,
  scrollTop,
  onNewChannel,
  onBrowse,
  onNewMessage,
  onShowShortcuts,
  onMarkRead,
  onLeave,
}: ChannelListProps) {
  const actions: RowActions = { onMarkRead, onLeave };
  const scrollRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scrollRef.current && scrollTop) {
      scrollRef.current.scrollTop = scrollTop.current;
    }
  }, [scrollTop]);
  const {
    channels: rooms,
    directMessages,
    archived,
  } = groupChannels(channels, activeChannelId);
  const browsable = browsableChannels(channels).live.length;
  const ready = !isLoading && !isError;
  const t = chatPageMessages().list;

  return (
    <nav aria-label={t.nav} className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={(e) => {
          if (scrollTop) scrollTop.current = e.currentTarget.scrollTop;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-2 py-3"
      >
        <Section title={t.channels} actionLabel={t.newChannel} onAction={onNewChannel}>
          {isLoading ? (
            <Placeholder>{chatMessages().common.loading}</Placeholder>
          ) : isError ? (
            <Placeholder>
              {t.loadFailed}{" "}
              <button
                type="button"
                onClick={onRetry}
                className="rounded-sm font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {t.tryAgain}
              </button>
            </Placeholder>
          ) : rooms.length === 0 ? (
            <Placeholder>
              <button
                type="button"
                onClick={onNewChannel}
                className="rounded-sm text-left underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {t.createOrJoin}
              </button>
            </Placeholder>
          ) : (
            rooms.map((c) => (
              <ChannelRow
                key={c.id}
                channel={c}
                label={c.name ?? ""}
                me={me}
                active={c.id === activeChannelId}
                href={hrefFor(c.id)}
                transient={!c.isMember}
                actions={actions}
                icon={
                  c.kind === "private" ? (
                    <IconLock className="size-4 shrink-0 text-muted-foreground" />
                  ) : (
                    <IconHash className="size-4 shrink-0 text-muted-foreground" />
                  )
                }
              />
            ))
          )}
          {ready && browsable > 0 && (
            <li>
              <button
                type="button"
                onClick={onBrowse}
                aria-label={t.browseCount(browsable)}
                className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11"
              >
                <IconListSearch aria-hidden className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate text-left">
                  {t.browse}
                </span>
                <span className="shrink-0 text-xs tabular-nums">
                  {browsable}
                </span>
              </button>
            </li>
          )}
        </Section>
        <Section
          title={t.directMessages}
          actionLabel={t.newMessage}
          onAction={onNewMessage}
          className="mt-4"
        >
          {!isLoading && !isError && directMessages.length === 0 ? (
            // A row like "Browse channels", not placeholder text: an
            // underline-on-hover link in muted grey read as dead copy.
            <li>
              <button
                type="button"
                onClick={onNewMessage}
                className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11"
              >
                <IconMessagePlus aria-hidden className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate text-left">
                  {t.messageSomeone}
                </span>
              </button>
            </li>
          ) : (
            directMessages.map((c) => (
              <ChannelRow
                key={c.id}
                channel={c}
                label={channelLabel(c, me)}
                me={me}
                active={c.id === activeChannelId}
                href={hrefFor(c.id)}
                actions={actions}
                icon={
                  <DmAvatar channel={c} me={me} workspaceId={workspaceId} />
                }
                suffix={
                  <DmPresenceSuffix
                    channel={c}
                    me={me}
                    workspaceId={workspaceId}
                  />
                }
              />
            ))
          )}
        </Section>
        {ready && archived.length > 0 && (
          <ArchivedSection
            // Remount per workspace so the remembered state is read afresh.
            key={workspaceId}
            workspaceId={workspaceId}
            channels={archived}
            activeChannelId={activeChannelId}
            hrefFor={hrefFor}
          />
        )}
      </div>
      {onShowShortcuts && <ShortcutsRow onShowShortcuts={onShowShortcuts} />}
    </nav>
  );
}

/**
 * The shortcut sheet's way in for a mouse, with its key beside it. The quick
 * switcher's way in is the app sidebar's Search row, so the list no longer
 * repeats it; a phone has neither key, so the row hides on a coarse pointer.
 */
const HELP_COMBO = "Mod+/";

function ShortcutsRow({ onShowShortcuts }: { onShowShortcuts: () => void }) {
  const t = chatPageMessages().list;
  const combo = formatCombo(HELP_COMBO);
  return (
    <div className="shrink-0 border-t px-2 py-2 pointer-coarse:hidden">
      <button
        type="button"
        onClick={onShowShortcuts}
        aria-keyshortcuts={ariaKeyShortcuts(HELP_COMBO)}
        className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <IconKeyboard aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-left">{t.shortcuts}</span>
        <kbd
          aria-hidden
          className="shrink-0 rounded border bg-muted px-1 font-sans text-xs"
        >
          {combo}
        </kbd>
      </button>
    </div>
  );
}

function Section({
  title,
  actionLabel,
  onAction,
  className,
  children,
}: {
  title: string;
  actionLabel: string;
  onAction: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={className} aria-label={title}>
      <div className="flex items-center justify-between px-2 pb-1">
        <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 pointer-coarse:size-11"
          aria-label={actionLabel}
          title={actionLabel}
          onClick={onAction}
        >
          <IconPlus />
        </Button>
      </div>
      <ul className="flex flex-col gap-px">{children}</ul>
    </section>
  );
}

function ArchivedSection({
  workspaceId,
  channels,
  activeChannelId,
  hrefFor,
}: {
  workspaceId: string;
  channels: ChannelSummary[];
  activeChannelId: string | null;
  hrefFor: (channelId: string) => string;
}) {
  const [open, setOpen] = useState(() => readArchivedOpen(workspaceId));
  const toggle = () => {
    setOpen(!open);
    writeArchivedOpen(workspaceId, !open);
  };
  // Collapsed, the open channel still shows, so the list never loses track
  // of where you are.
  const shown = open ? channels : channels.filter((c) => c.id === activeChannelId);
  const t = chatPageMessages().list;

  return (
    <section className="mt-4" aria-label={t.archived}>
      <h2 className="pb-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={toggle}
          className="flex h-7 w-full items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11"
        >
          <IconChevronRight
            aria-hidden
            className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
          />
          {t.archived}
          <span className="tabular-nums">({channels.length})</span>
        </button>
      </h2>
      {shown.length > 0 && (
        <ul className="flex flex-col gap-px">
          {shown.map((c) => (
            <ChannelRow
              key={c.id}
              channel={c}
              label={c.name ?? ""}
              active={c.id === activeChannelId}
              href={hrefFor(c.id)}
              archived
              transient={!c.isMember}
              icon={<IconArchive className="size-4 shrink-0 text-muted-foreground" />}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

const avatarOf = (m: ChannelSummary["members"][number]) => ({
  userId: String(m.id),
  username: m.username,
  photo: m.photo ?? undefined,
});

/**
 * A DM's icon: the other person's avatar, or for a group DM two of the
 * others' stacked corner to corner, so a conversation with six people does
 * not read as a one-to-one. The label already names everyone.
 */
function DmAvatar({
  channel,
  me,
  workspaceId,
}: {
  channel: ChannelSummary;
  me: number;
  workspaceId: string;
}) {
  const others = channel.members.filter((m) => m.id !== me);
  if (others.length >= 2) {
    return (
      <span aria-hidden className="relative size-5 shrink-0">
        <span className="absolute top-0 left-0 flex">
          <AuthorAvatar author={avatarOf(others[0])} />
        </span>
        <span className="absolute right-0 bottom-0 flex rounded-full ring-2 ring-background">
          <AuthorAvatar author={avatarOf(others[1])} />
        </span>
      </span>
    );
  }
  const other = others[0] ?? channel.members[0];
  if (!other) return null;
  const peer = dmPeer(channel, me);
  return (
    <span aria-hidden className="relative flex shrink-0">
      <AuthorAvatar author={avatarOf(other)} size="md" />
      {peer && <PresenceMark workspaceId={workspaceId} userId={peer.id} />}
    </span>
  );
}

/** ", active" / ", away" in a 1:1 DM row's accessible name. */
function DmPresenceSuffix({
  channel,
  me,
  workspaceId,
}: {
  channel: ChannelSummary;
  me: number;
  workspaceId: string;
}) {
  const peer = dmPeer(channel, me);
  return peer ? (
    <PresenceText workspaceId={workspaceId} userId={peer.id} />
  ) : null;
}

function Placeholder({ children }: { children: React.ReactNode }) {
  return <li className="px-2 py-1.5 text-sm text-muted-foreground">{children}</li>;
}

function ChannelRow({
  channel,
  label,
  active,
  href,
  icon,
  archived = false,
  transient = false,
  suffix,
  me,
  actions,
}: {
  channel: ChannelSummary;
  label: string;
  /** Whose drafts mark the row; none marks no draft. */
  me?: number;
  active: boolean;
  href: string;
  icon: React.ReactNode;
  /** Muted, with no unread marks. */
  archived?: boolean;
  /** Open as a preview, not joined: shown only while it is open. */
  transient?: boolean;
  /** Read after the label, such as a DM's presence. */
  suffix?: React.ReactNode;
  /** Its right-click / long-press menu; the archived rows have none. */
  actions?: RowActions;
}) {
  const unread = !archived && channel.unreadCount > 0;
  const count = archived ? 0 : channelCount(channel);
  const description = archived ? undefined : unreadDescription(channel);
  // A half-written message waits here, as Slack's pencil says; the open
  // channel's draft is in plain sight already.
  const hasDraft = useSyncExternalStore(
    draftStore.subscribe,
    () => draftStore.has(me, channel.id),
    () => false,
  );
  const showDraft = hasDraft && !active;
  const t = chatPageMessages().list;
  // Radix's own touch hold waits 700ms and gives up on the first
  // pointermove, which a resting finger always sends, so on a touch screen
  // the hold is timed like the rest of the app's (500ms, 10px) and opens
  // the menu the way a right-click would. Its contextmenu handler is left
  // out: a real contextmenu (a mouse, Android's own hold) goes to Radix,
  // which opening twice at one point leaves as it was. The hook still
  // swallows the click the lifted finger makes, so the row does not open.
  const linkRef = useRef<HTMLAnchorElement>(null);
  // No channel in the URL: this entry is the list itself.
  const fromList = useParams().channelId === undefined;
  const coarse = useCoarsePointer();
  const longPress = useLongPress((point) => {
    const el = linkRef.current;
    if (!el || !point) return;
    el.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: point.x,
        clientY: point.y,
      }),
    );
  }, coarse && !!actions);
  const hold = { ...longPress, onContextMenu: undefined };

  const link = (
    <Link
      ref={linkRef}
      {...hold}
      to={href}
      state={fromList ? openedFrom("list") : undefined}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-8 items-center gap-2 rounded-md px-2 text-sm outline-none pointer-coarse:min-h-11",
        // A long press opens the row's menu, not the browser's link callout.
        actions && "[-webkit-touch-callout:none]",
        "focus-visible:ring-[3px] focus-visible:ring-ring/50",
        active
          ? "bg-selected text-selected-foreground"
          : "text-foreground hover:bg-muted",
        !active && !unread && "text-muted-foreground hover:text-foreground",
      )}
    >
      {icon}
      <span
        // A truncated name reads in full on hover.
        title={label}
        className={cn(
          "min-w-0 flex-1 truncate",
          unread && "font-semibold",
          transient && "italic",
        )}
      >
        {label}
      </span>
      {showDraft && (
        <>
          <IconPencil
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <span className="sr-only">{t.draft}</span>
        </>
      )}
      {suffix}
      {transient && <span className="sr-only">{t.notJoined}</span>}
      {description && <span className="sr-only">, {description}</span>}
      {count > 0 ? (
        <Badge className="h-5 min-w-5 px-1.5 text-2xs tabular-nums" aria-hidden>
          {count > 99 ? "99+" : count}
        </Badge>
      ) : unread ? (
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full bg-foreground"
        />
      ) : null}
    </Link>
  );
  if (!actions) return <li>{link}</li>;

  const { onMarkRead, onLeave } = actions;
  const copyLink = async () => {
    try {
      await copyText(
        `${window.location.origin}${routerBasename()}${href}`,
      );
      toast.success(chatPageMessages().toasts.linkCopied);
    } catch {
      toast.error(chatPageMessages().toasts.linkCopyFailed);
    }
  };
  // No Mute: muting a channel is a chat.md non-goal.
  return (
    <li>
      <ContextMenu>
        <ContextMenuTrigger asChild>{link}</ContextMenuTrigger>
        <ContextMenuContent>
          {onMarkRead && channel.isMember && (
            <ContextMenuItem
              disabled={channel.unreadCount + channel.mentionCount === 0}
              onSelect={() => onMarkRead(channel)}
            >
              <IconChecks />
              {t.markRead}
            </ContextMenuItem>
          )}
          <ContextMenuItem onSelect={() => void copyLink()}>
            <IconLink />
            {t.copyLink}
          </ContextMenuItem>
          {onLeave && channelMenu(channel).leave && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                variant="destructive"
                onSelect={() => onLeave(channel)}
              >
                <IconDoorExit />
                {t.leave}
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
    </li>
  );
}
