import type {
  ChannelKind,
  ChannelSummary,
  ChatDiscussedDocument,
} from "@/api/chat";
import { channelLabel } from "@/app/chat/group-channels";

import { canTalkIn } from "./last-channel";
import { chatMessages } from "./messages";

/*
 * The discussion signal (docs/design/chat-first-workspace.md): a chip on a
 * documents-list row naming the channel the document was last shared in, and
 * a dot on an editor's chat toggle. Both read the channel list already in the
 * cache, so reading the channel clears them at once without a refetch.
 */

/** What a documents-list row shows about where its document is discussed. */
export interface DiscussionSignal {
  channelId: string;
  kind: ChannelKind;
  /** The channel's name, or a DM's other member (`channelLabel`). */
  label: string;
  /** How a sentence names it: `#q4-planning`, or the DM's other member. */
  name: string;
  sharedAt: string;
  /** The sharing message is past the reader's read position. */
  unread: boolean;
}

/** How a sentence names a channel: `#name`, or a DM by who is in it. */
export function channelMention(channel: ChannelSummary, me: number): string {
  const label = channelLabel(channel, me);
  return channel.kind === "dm" ? label : `#${label}`;
}

/**
 * Each discussed document's signal, by document id. A reference whose
 * channel the reader can no longer talk in — gone from the list, left (a
 * public channel stays listed), or archived since — has none.
 *
 * Unread means the sharing message is past the channel's read position and
 * the channel has something unread at all: the reader's own card is read for
 * them by the server, but the cached position may not have caught up with it.
 */
export function discussionSignals(
  refs: readonly ChatDiscussedDocument[],
  channels: readonly ChannelSummary[],
  me: number,
): Map<string, DiscussionSignal> {
  const byId = new Map(channels.map((c) => [c.id, c]));
  const signals = new Map<string, DiscussionSignal>();
  for (const ref of refs) {
    const channel = byId.get(ref.channelId);
    if (!channel || !canTalkIn(channel)) continue;
    signals.set(ref.documentId, {
      channelId: channel.id,
      kind: channel.kind,
      label: channelLabel(channel, me),
      name: channelMention(channel, me),
      sharedAt: ref.sharedAt,
      unread:
        channel.unreadCount > 0 &&
        channel.lastReadSeq !== null &&
        Number(ref.seq) > channel.lastReadSeq,
    });
  }
  return signals;
}

/**
 * The editor chat toggle's dot, as its tooltip: the channel this document
 * was shared in (`useDocumentSharedChannelId`) has unread messages. Null when
 * there is no such channel, the reader can no longer talk in it, or it is
 * read.
 */
export function chatToggleNotice(
  channels: readonly ChannelSummary[] | undefined,
  sharedIn: string | null | undefined,
  me: number,
): string | null {
  if (!channels || !sharedIn) return null;
  const channel = channels.find((c) => c.id === sharedIn);
  if (!channel || !canTalkIn(channel) || channel.unreadCount === 0) return null;
  const name = channelMention(channel, me);
  const t = chatMessages().discussion;
  return channel.kind === "dm" ? t.fromPerson(name) : t.inChannel(name);
}
