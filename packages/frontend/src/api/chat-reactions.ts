import { chatApiMessages } from "./chat.messages";
import { emojiCode } from "@wafflebase/core/emoji";
import { fetchWithAuth } from "./auth";
import type { ChatReactionDto, ChatUserSummary } from "./chat";
import { assertOk } from "./http-error";
import { seg } from "./url";

/*
 * Message reactions (docs/design/chat-reactions.md § REST). An emoji travels
 * in the path as its code — lowercase hex code points joined by `-` — and
 * comes back as the emoji itself.
 */

const api = () => import.meta.env.VITE_BACKEND_API_URL;
const reactionsBase = (workspaceId: string, messageId: string) =>
  `${api()}/workspaces/${seg(workspaceId)}/chat/messages/${seg(messageId)}/reactions`;

// A 409 keeps the server's own words: archived, deleted, or the kind cap.
// A function, not a constant: the messages are read when a request fails.
const writeMessages = () => ({
  429: chatApiMessages().reactingTooQuickly,
});

/** Add the caller's reaction; answers the message's fresh summary. */
export async function addReaction(
  workspaceId: string,
  messageId: string,
  emoji: string,
): Promise<ChatReactionDto[]> {
  const res = await fetchWithAuth(
    `${reactionsBase(workspaceId, messageId)}/${emojiCode(emoji)}`,
    { method: "PUT" },
  );
  await assertOk(res, chatApiMessages().addReactionFailed, {
    statusMessages: {
      ...writeMessages(),
      400: chatApiMessages().emojiUnavailable,
    },
  });
  return res.json();
}

/** Remove the caller's own reaction; answers the fresh summary. */
export async function removeReaction(
  workspaceId: string,
  messageId: string,
  emoji: string,
): Promise<ChatReactionDto[]> {
  const res = await fetchWithAuth(
    `${reactionsBase(workspaceId, messageId)}/${emojiCode(emoji)}`,
    { method: "DELETE" },
  );
  await assertOk(res, chatApiMessages().removeReactionFailed, {
    statusMessages: writeMessages(),
  });
  return res.json();
}

/** A message's reaction summary, or null when it is gone (404). */
export async function fetchReactions(
  workspaceId: string,
  messageId: string,
): Promise<ChatReactionDto[] | null> {
  const res = await fetchWithAuth(reactionsBase(workspaceId, messageId));
  if (res.status === 404) return null;
  await assertOk(res, chatApiMessages().loadReactionsFailed);
  return res.json();
}

/** Everyone who reacted to a message with `emoji`, oldest first. */
export async function fetchReactors(
  workspaceId: string,
  messageId: string,
  emoji: string,
): Promise<ChatUserSummary[]> {
  const res = await fetchWithAuth(
    `${reactionsBase(workspaceId, messageId)}/${emojiCode(emoji)}`,
  );
  await assertOk(res, chatApiMessages().loadWhoReactedFailed);
  const body: { users: ChatUserSummary[] } = await res.json();
  return body.users;
}

/**
 * The caller's recently used emoji, newest first. A backend from before
 * reactions has no such route; that reads as no recents.
 */
export async function fetchEmojiRecents(): Promise<string[]> {
  const res = await fetchWithAuth(`${api()}/chat/emoji/recent`);
  if (res.status === 404) return [];
  await assertOk(res, chatApiMessages().loadRecentEmojiFailed);
  const body: { emoji: string[] } = await res.json();
  return body.emoji;
}
