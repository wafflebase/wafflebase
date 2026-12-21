import { useQueries, useQuery } from "@tanstack/react-query";

import { fetchChannels } from "@/api/chat";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import { chatBadgeCount, chatKeys } from "./chat-cache";

/**
 * The channel-list query `useChannels` runs, under the same key, so a badge
 * reads the list the Chat page and the panel already hold (and the stream
 * keeps live) rather than a copy of its own.
 */
const channelsQuery = (workspaceId: string) => ({
  queryKey: chatKeys.channels(workspaceId),
  queryFn: () => fetchChannels(workspaceId),
});

/**
 * One workspace's Chat badge (`chatBadgeCount`): the number over the
 * sidebar's Chat and over an editor's Chat toggle, which opens that
 * workspace's conversations.
 */
export function useChatBadge(workspaceId: string | undefined): number {
  const { data } = useQuery({
    ...channelsQuery(workspaceId ?? ""),
    enabled: !!workspaceId,
  });
  return data ? chatBadgeCount(data) : 0;
}

/**
 * The tab title's count: what needs the reader in every workspace they
 * belong to, since the tab is the one place that shows while they are in
 * none of them — an editor, settings, another workspace's documents.
 * Only workspaces with chat on count: elsewhere there is no chat to open.
 */
export function useTotalChatBadge(): number {
  const { data: workspaces } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
  });
  return useQueries({
    queries: (workspaces ?? [])
      .filter((w) => w.chatEnabled)
      .map((w) => channelsQuery(w.id)),
    combine: (results) =>
      results.reduce(
        (sum, r) => sum + (r.data ? chatBadgeCount(r.data) : 0),
        0,
      ),
  });
}
