import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { IconHash, IconLock, IconUser, IconUsers } from "@tabler/icons-react";
import { useMatch, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import { fetchMe } from "@/api/auth";
import type { ChannelSummary } from "@/api/chat";
import { userFacingError } from "@/api/http-error";
import {
  switcherItems,
  unreadDescription,
  type SwitcherItem,
} from "@/app/chat/group-channels";
import { chatPageMessages } from "@/app/chat/messages";
import { channelCount } from "@/components/chat/chat-cache";
import { readRecentChannels } from "@/components/chat/last-channel";
import { PresenceMark, PresenceText } from "@/components/chat/presence-mark";
import { useChannels, useOpenDm } from "@/components/chat/use-chat";
import { dmPeer } from "@/components/chat/use-presence";
import { useWorkspaceMembersQuery } from "@/components/comments/use-workspace-members";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { quickSwitcherMessages } from "../messages";
import type { SwitcherContext, SwitcherSection } from "../types";

/**
 * The switcher's channels, DMs and people (docs/design/quick-switcher.md §
 * Sources): `switcherItems()` as the chat page's own switcher listed them,
 * uncapped, so every person and not-joined channel stays reachable.
 */
export function useChatSource({
  workspaceId,
  workspaceRef,
  query,
  open: switcherOpen,
  activeChannelId,
  chatEnabled,
}: SwitcherContext): SwitcherSection {
  // Where chat is off the section reads nothing and stays empty, as it
  // does while the switcher is closed.
  const open = switcherOpen && chatEnabled;
  const navigate = useNavigate();
  // On a chat route an open message search rides along to the picked
  // channel, as the chat page's own links keep it (chat-page.tsx hrefFor).
  const onChat = useMatch("/w/:workspaceId/chat/*") !== null;
  const [searchParams] = useSearchParams();
  const search = onChat ? searchParams.get("search") || null : null;
  const { mutate: openDm } = useOpenDm(workspaceId);
  // Everything is read only while open; each cache is the chat page's own.
  const channelsQuery = useChannels(open ? workspaceId : undefined);
  const { data: me } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    enabled: open,
  });
  const meId = me?.id ?? -1;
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
  // Read once per opening: a pick while open is what changes it.
  const recent = useMemo(
    () => (open ? readRecentChannels(workspaceId) : []),
    [open, workspaceId],
  );
  const channels = channelsQuery.data;

  const rows = useMemo(() => {
    if (!channels || !chatEnabled) return [];
    const hrefFor = (id: string) =>
      search
        ? `/w/${workspaceRef}/chat/${id}?${new URLSearchParams({ search })}`
        : `/w/${workspaceRef}/chat/${id}`;
    const pick = (item: SwitcherItem) => {
      if (item.kind === "channel") {
        navigate(hrefFor(item.channel.id));
        return;
      }
      openDm([item.user.id], {
        onSuccess: (dm) => navigate(hrefFor(dm.id)),
        onError: (err) =>
          toast.error(
            userFacingError(err, chatPageMessages().toasts.openFailed),
          ),
      });
    };
    return switcherItems(channels, meId, query, {
      people,
      recent,
      activeId: activeChannelId,
    }).map((item) => ({
      key: `chat-${item.key}`,
      label: item.label,
      render: () => rowContent(item, workspaceId, meId),
      onPick: () => pick(item),
    }));
  }, [
    channels,
    chatEnabled,
    meId,
    query,
    people,
    recent,
    activeChannelId,
    workspaceId,
    workspaceRef,
    search,
    navigate,
    openDm,
  ]);

  // A failed list with nothing to show says so (and offers a retry) rather
  // than reading as "nothing matches"; a retry in flight reads as loading.
  const failed = open && !channels && channelsQuery.isError;
  const t = quickSwitcherMessages().sections;
  return {
    id: "chat",
    heading: t.chat,
    rows,
    loading:
      open &&
      (channelsQuery.isPending || (failed && channelsQuery.isFetching)),
    error: failed && !channelsQuery.isFetching ? t.chatFailed : undefined,
    onRetry:
      failed && !channelsQuery.isFetching
        ? () => void channelsQuery.refetch()
        : undefined,
  };
}

const ICON = "size-4 shrink-0 text-muted-foreground";

/**
 * An option's icon, name, presence and unread marks, as a channel row has.
 * A plain function, not a component: the row's `render` calls it.
 */
function rowContent(item: SwitcherItem, workspaceId: string, me: number) {
  if (item.kind === "person") {
    return (
      <>
        <span className="relative flex shrink-0">
          <IconUser aria-hidden className={ICON} />
          <PresenceMark
            workspaceId={workspaceId}
            userId={item.user.id}
            kind={item.user.kind}
          />
        </span>
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
        <PresenceText
          workspaceId={workspaceId}
          userId={item.user.id}
          kind={item.user.kind}
        />
      </>
    );
  }
  const { channel } = item;
  const peer = dmPeer(channel, me);
  const unread = channel.unreadCount > 0;
  const count = channelCount(channel);
  const description = unreadDescription(channel);
  return (
    <>
      <span className="relative flex shrink-0">
        {channelIcon(channel)}
        {peer && (
          <PresenceMark
            workspaceId={workspaceId}
            userId={peer.id}
            kind={peer.kind}
          />
        )}
      </span>
      <span className={cn("min-w-0 flex-1 truncate", unread && "font-semibold")}>
        {item.label}
      </span>
      {peer && (
        <PresenceText workspaceId={workspaceId} userId={peer.id} kind={peer.kind} />
      )}
      {description && <span className="sr-only">, {description}</span>}
      {item.joinable && (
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

function channelIcon(channel: ChannelSummary) {
  if (channel.kind === "private") return <IconLock aria-hidden className={ICON} />;
  if (channel.kind === "dm") {
    const Icon = channel.members.length > 2 ? IconUsers : IconUser;
    return <Icon aria-hidden className={ICON} />;
  }
  return <IconHash aria-hidden className={ICON} />;
}
