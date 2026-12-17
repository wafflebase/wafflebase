import { useCallback } from "react";
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import type { ChatMessageDto, ChatReactionDto } from "@/api/chat";
import {
  addReaction,
  fetchEmojiRecents,
  fetchReactions,
  fetchReactors,
  removeReaction,
} from "@/api/chat-reactions";
import { userFacingError } from "@/api/http-error";
import type { User } from "@/types/users";
import { chatKeys, messageCacheKeys } from "./chat-cache";
import { chatMessages } from "./messages";
import { replaceReactions, toggleReaction } from "./reaction-cache";
import { beginReactionToggle, endReactionToggle } from "./reaction-refresh";

/** How many recents the server keeps; the cache keeps the same. */
const MAX_RECENTS = 40;

/** The recents query, for a caller that reads the cache without a hook. */
export const emojiRecentsQuery = {
  queryKey: chatKeys.emojiRecent,
  queryFn: () => fetchEmojiRecents(),
  staleTime: Infinity,
};

/**
 * The reader's recently used emoji, newest first: the quick reactions, the
 * picker's Recently used row and the `:shortcode:` ranking. Fetched once
 * per session; every add moves its emoji to the front locally.
 */
export function useEmojiRecents(enabled = true) {
  return useQuery({
    ...emojiRecentsQuery,
    refetchOnWindowFocus: false,
    enabled,
  });
}

/** Everyone who reacted with `emoji`, fetched while `enabled`. */
export function useReactors(
  workspaceId: string,
  messageId: string,
  emoji: string | null,
) {
  return useQuery({
    queryKey: ["chat", "reactors", messageId, emoji ?? ""],
    queryFn: () => fetchReactors(workspaceId, messageId, emoji!),
    enabled: emoji !== null,
  });
}

export interface ReactionToggle {
  message: Pick<ChatMessageDto, "id" | "channelId" | "threadRootId">;
  emoji: string;
  /** Decided from what the reader saw when they clicked, never "toggle". */
  add: boolean;
}

/** Each message's queued toggles: the tail to chain on and how many wait. */
const queues = new WeakMap<
  QueryClient,
  Map<string, { tail: Promise<void>; waiting: number }>
>();

function patch(
  queryClient: QueryClient,
  t: ReactionToggle,
  fn: (reactions: ChatReactionDto[]) => ChatReactionDto[],
) {
  const e = { ...t.message, messageId: t.message.id };
  for (const key of messageCacheKeys(e)) {
    queryClient.setQueryData<ChatMessageDto[]>(key, (old) => {
      const row = old?.find((m) => m.id === t.message.id);
      if (!row || row.deleted || row.reactions === undefined) return old;
      return replaceReactions(old, t.message.id, fn(row.reactions));
    });
  }
}

/**
 * Toggle one of the reader's reactions: patch every cached copy at once,
 * then `PUT` or `DELETE` by intent. Toggles on one message run in order, so
 * a quick on-off-on lands as the last intent; the routes are idempotent, so
 * replaying any of them is harmless. Only the last queued toggle's answer
 * replaces the summary; a failure refetches it rather than inverting the
 * patch, since a peer may have changed it meanwhile.
 */
export function toggleMessageReaction(
  queryClient: QueryClient,
  workspaceId: string,
  t: ReactionToggle,
): Promise<void> {
  const me = queryClient.getQueryData<User>(["me"]);
  if (!me) return Promise.resolve();
  const self = { id: me.id, username: me.username, photo: me.photo || null };
  patch(queryClient, t, (r) => toggleReaction(r, t.emoji, t.add, self));
  if (t.add) {
    queryClient.setQueryData<string[]>(chatKeys.emojiRecent, (old) =>
      [t.emoji, ...(old ?? []).filter((x) => x !== t.emoji)].slice(
        0,
        MAX_RECENTS,
      ),
    );
  }

  const target = {
    workspaceId,
    channelId: t.message.channelId,
    messageId: t.message.id,
    threadRootId: t.message.threadRootId,
  };
  beginReactionToggle(queryClient, target);
  let perClient = queues.get(queryClient);
  if (!perClient) queues.set(queryClient, (perClient = new Map()));
  const queue = perClient.get(t.message.id) ?? {
    tail: Promise.resolve(),
    waiting: 0,
  };
  queue.waiting += 1;
  perClient.set(t.message.id, queue);

  const send = async () => {
    try {
      const next = await (t.add ? addReaction : removeReaction)(
        workspaceId,
        t.message.id,
        t.emoji,
      );
      // A newer toggle on this message is queued: its answer is the one.
      if (queue.waiting === 1) patch(queryClient, t, () => next);
    } catch (err) {
      toast.error(
        userFacingError(
          err,
          t.add
            ? chatMessages().reactions.addFailed
            : chatMessages().reactions.removeFailed,
        ),
      );
      const fresh = await fetchReactions(workspaceId, t.message.id).catch(
        () => null,
      );
      if (fresh) patch(queryClient, t, () => fresh);
    } finally {
      queue.waiting -= 1;
      if (queue.waiting === 0) perClient!.delete(t.message.id);
      endReactionToggle(t.message.id);
    }
  };
  queue.tail = queue.tail.then(send);
  return queue.tail;
}

/** `toggleMessageReaction` bound to the query client and workspace. */
export function useToggleReaction(workspaceId: string) {
  const queryClient = useQueryClient();
  return useCallback(
    (t: ReactionToggle) => toggleMessageReaction(queryClient, workspaceId, t),
    [queryClient, workspaceId],
  );
}
