import { useMemo } from "react";

import type { ChannelSummary, ChatUserSummary } from "@/api/chat";
import { botReach } from "@/app/workspaces/bots/bot-status";
import { useWorkspaceBots } from "@/app/workspaces/bots/use-workspace-bots";
import type { MentionMember } from "@/components/comments/components/CommentComposer";
import { useWorkspaceMembersQuery } from "@/components/comments/use-workspace-members";
import { useChannelMembers } from "./use-chat";

const toMention = (u: ChatUserSummary): MentionMember => ({
  userId: String(u.id),
  username: u.username,
  photo: u.photo || undefined,
  kind: u.kind,
});

/**
 * Who the `@` autocomplete offers in a channel: the people who can read it.
 * A public channel is readable by the whole workspace; a private channel or
 * a DM only by its own members, and the server flattens a mention of anyone
 * else to plain text — so offering them would only produce a mention that
 * goes nowhere. A DM's members travel on its summary; a private channel's
 * are fetched. Until the channel is known, nobody is offered.
 *
 * A bot carries its `reach` for `meId`: whether it is listening, and why it
 * will not answer when it won't, so the list and the composer can say so.
 */
export function useMentionableMembers(
  workspaceId: string,
  channel: ChannelSummary | undefined,
  meId?: number,
): MentionMember[] {
  const { members: workspaceMembers } = useWorkspaceMembersQuery(workspaceId);
  const { data: channelMembers } = useChannelMembers(
    workspaceId,
    channel?.id ?? "",
    channel?.kind === "private",
  );
  const hasBots = workspaceMembers.some((m) => m.kind === "bot");
  const { bots, readAt } = useWorkspaceBots(workspaceId, hasBots);
  return useMemo(() => {
    if (!channel) return [];
    const offered =
      channel.kind === "public"
        ? workspaceMembers
        : channel.kind === "dm"
          ? channel.members.map(toMention)
          : (channelMembers ?? []).map(toMention);
    if (!bots) return offered;
    // Read at each refetch, which also re-runs this on a quiet one.
    const now = Math.max(readAt, Date.now());
    return offered.map((m) => {
      if (m.kind !== "bot") return m;
      const bot = bots.find((b) => String(b.id) === m.userId);
      return bot ? { ...m, reach: botReach(bot, meId, now) } : m;
    });
  }, [channel, workspaceMembers, channelMembers, bots, readAt, meId]);
}
