import type {
  ChatMessageDto,
  ChatReactionDto,
  ChatUserSummary,
  StreamReactionEvent,
} from "@/api/chat";
import {
  emojiLabel,
  NO_CUSTOM_EMOJI,
  usableEmoji,
  type CustomEmojiSet,
} from "./use-custom-emoji";

/*
 * Pure helpers for message reactions (docs/design/chat-reactions.md): the
 * stream frame, the cache patches, and the words a chip says. Kept out of
 * `chat-cache.ts` so the reactions change stays in its own file.
 */

/**
 * The fallback quick reactions, the board's emote set (`BOARD_EMOTES` in
 * `app/board/board-emotes.ts`, asserted equal in the tests) so the app has
 * one default vocabulary. Copied rather than imported, so the chat chunk
 * does not pull in the board's picker module.
 */
export const DEFAULT_QUICK_REACTIONS = [
  "👍",
  "❤️",
  "😂",
  "🎉",
  "🤔",
  "👀",
] as const;

/**
 * The reader's recents first, then the fallback, `count` of them. Recents
 * span workspaces, so a custom emoji this workspace lacks is skipped.
 */
export function quickReactions(
  recents: readonly string[],
  count: number,
  custom: CustomEmojiSet = NO_CUSTOM_EMOJI,
) {
  return [
    ...new Set([...usableEmoji(custom, recents), ...DEFAULT_QUICK_REACTIONS]),
  ].slice(0, count);
}

/** Parse a `reaction` frame, or null for anything that is not one. */
export function parseStreamReaction(raw: string): StreamReactionEvent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { workspaceId, channelId, messageId, threadRootId } = parsed as Record<
    string,
    unknown
  >;
  if (
    typeof workspaceId !== "string" ||
    typeof channelId !== "string" ||
    typeof messageId !== "string"
  ) {
    return null;
  }
  if (threadRootId !== null && typeof threadRootId !== "string") return null;
  return { workspaceId, channelId, messageId, threadRootId };
}

/**
 * Replace one message's reactions in a cached list, leaving the rest of the
 * row alone: a reaction refresh must never race an edit's body or bring a
 * deleted row back. A deleted message keeps none.
 */
export function replaceReactions(
  messages: ChatMessageDto[] | undefined,
  messageId: string,
  reactions: ChatReactionDto[],
): ChatMessageDto[] | undefined {
  if (!messages) return messages;
  let changed = false;
  const next = messages.map((m) => {
    if (m.id !== messageId || m.deleted) return m;
    changed = true;
    return { ...m, reactions };
  });
  return changed ? next : messages;
}

/**
 * The summary after the reader adds (`add`) or removes their own reaction
 * with `emoji`: the optimistic patch a toggle draws before the server
 * answers. A chip that falls to zero goes; a new one goes last, since it is
 * that emoji's newest first reaction.
 */
export function toggleReaction(
  reactions: ChatReactionDto[],
  emoji: string,
  add: boolean,
  me: ChatUserSummary,
): ChatReactionDto[] {
  const i = reactions.findIndex((r) => r.emoji === emoji);
  if (add) {
    if (i < 0) return [...reactions, { emoji, count: 1, me: true, users: [me] }];
    const r = reactions[i];
    if (r.me) return reactions;
    return reactions.map((x, j) =>
      j === i ? { ...r, count: r.count + 1, me: true } : x,
    );
  }
  if (i < 0 || !reactions[i].me) return reactions;
  const r = reactions[i];
  if (r.count <= 1) return reactions.filter((_, j) => j !== i);
  return reactions.map((x, j) =>
    j === i
      ? {
          ...r,
          count: r.count - 1,
          me: false,
          users: r.users.filter((u) => u.id !== me.id),
        }
      : x,
  );
}

/** "You", then the named reactors, then "N others" for the rest. */
function reactorNames(reaction: ChatReactionDto, meId: number): string {
  const names = [
    ...(reaction.me ? ["You"] : []),
    ...reaction.users.filter((u) => u.id !== meId).map((u) => u.username),
  ];
  const named = names.slice(0, reaction.count);
  const others = reaction.count - named.length;
  if (others > 0) {
    named.push(`${others} ${others === 1 ? "other" : "others"}`);
  }
  if (named.length <= 1) return named[0] ?? "";
  return `${named.slice(0, -1).join(", ")} and ${named.at(-1)}`;
}

/**
 * A chip's tooltip: "You, Minji and Joe reacted with 👍", "Minji, Joe, Sam,
 * Ana, Lee and 7 others reacted with 🎉". It names what the summary carries;
 * hovering asks the server nothing.
 */
export function reactionTooltip(
  reaction: ChatReactionDto,
  meId: number,
  custom: CustomEmojiSet = NO_CUSTOM_EMOJI,
): string {
  return `${reactorNames(reaction, meId)} reacted with ${emojiLabel(custom, reaction.emoji)}`;
}

/**
 * A chip's accessible name: "👍, 3 reactions, including you"; a custom
 * emoji reads as its `:name:`.
 */
export function reactionLabel(
  reaction: ChatReactionDto,
  custom: CustomEmojiSet = NO_CUSTOM_EMOJI,
): string {
  const count = `${reaction.count} ${reaction.count === 1 ? "reaction" : "reactions"}`;
  return `${emojiLabel(custom, reaction.emoji)}, ${count}${reaction.me ? ", including you" : ""}`;
}
