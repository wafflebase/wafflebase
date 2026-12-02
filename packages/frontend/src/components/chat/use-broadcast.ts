import { useContext, useMemo } from "react";
import { QueryClientContext, useQueryClient } from "@tanstack/react-query";

import { fetchChannelMembers, type ChannelSummary } from "@/api/chat";
import {
  broadcastOptions,
  type BroadcastKind,
  type BroadcastOption,
} from "./broadcast";
import { chatKeys } from "./chat-cache";
import { loadPresence, presenceOf } from "./use-presence";

/** What a composer needs to offer and confirm broadcasts. */
export interface ComposerBroadcast {
  /** The `@` rows, and the literal words tokenized on send. */
  options: BroadcastOption[];
  channelName: string;
  /**
   * How many people a broadcast would notify: the channel's person members
   * other than the reader, and for `@here` those of them active now. Null
   * when that cannot be told, in which case nothing is asked.
   */
  audience: (kind: BroadcastKind) => Promise<number | null>;
}

/**
 * Broadcasts for one composer, or undefined where the server would flatten
 * them (docs/design/chat-presence.md § Semantics): a public or private
 * channel that takes messages, and in a thread only while "Also send to
 * channel" is checked. Never in a DM.
 */
export function useComposerBroadcast(
  workspaceId: string,
  channel: ChannelSummary | undefined,
  meId: number | undefined,
  opts: { thread?: boolean; alsoInChannel?: boolean } = {},
): ComposerBroadcast | undefined {
  const queryClient = useQueryClient();
  const allowed =
    !!channel &&
    (channel.kind === "public" || channel.kind === "private") &&
    !channel.archived &&
    (!opts.thread || opts.alsoInChannel === true);
  const channelId = channel?.id;
  const channelName = channel?.name ?? "";
  const isDefault = channel?.isDefault ?? false;
  return useMemo(() => {
    if (!allowed || !channelId) return undefined;
    return {
      options: broadcastOptions(isDefault),
      channelName,
      audience: async (kind) => {
        try {
          const members = await queryClient.fetchQuery({
            queryKey: chatKeys.members(channelId),
            queryFn: () => fetchChannelMembers(workspaceId, channelId),
          });
          const people = members.filter(
            (m) => m.kind !== "bot" && m.id !== meId,
          );
          if (kind === "channel") return people.length;
          // The composer mounts no presence mark, so the workspace's
          // snapshot may not be loaded; unknown presence is not "nobody".
          if (!(await loadPresence(workspaceId))) return null;
          return people.filter(
            (m) => presenceOf(workspaceId, m.id) === "active",
          ).length;
        } catch {
          return null;
        }
      },
    };
  }, [allowed, channelId, channelName, isDefault, meId, queryClient, workspaceId]);
}

/**
 * Whether a `@channel` / `@here` chip in this channel addresses the reader:
 * they are one of its members, so it takes the butter wash of their own
 * mention. Read from the cached channel lists; a previewer, or a body shown
 * outside any provider, gets the neutral chip.
 */
export function useBroadcastAddressesReader(channelId?: string): boolean {
  const queryClient = useContext(QueryClientContext);
  if (!queryClient || !channelId) return false;
  for (const [, list] of queryClient.getQueriesData<ChannelSummary[]>({
    queryKey: chatKeys.allChannels,
  })) {
    const channel = list?.find((c) => c.id === channelId);
    if (channel) return channel.isMember && channel.kind !== "dm";
  }
  return false;
}
