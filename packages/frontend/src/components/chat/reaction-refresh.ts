import type { QueryClient } from "@tanstack/react-query";
import type { ChatMessageDto, StreamReactionEvent } from "@/api/chat";
import { fetchReactions } from "@/api/chat-reactions";
import { messageCacheKeys } from "./chat-cache";
import { replaceReactions } from "./reaction-cache";

/*
 * Applying a `reaction` stream event (docs/design/chat-reactions.md §
 * Stream). The event carries ids only; the client refetches the message's
 * summary and patches the `reactions` field wherever the message is cached.
 *
 * - Coalesced per message for `COALESCE_MS`, so a burst of ten 🎉 on an
 *   announcement is one request per reader.
 * - A generation guard: only the newest refresh of a message may land.
 * - Held while the reader's own toggle on that message is in flight, and
 *   run once it settles; otherwise a peer's echo could land between the
 *   optimistic patch and the server's answer and show a count the server
 *   never had.
 */

export const COALESCE_MS = 250;

type Target = Pick<
  StreamReactionEvent,
  "workspaceId" | "channelId" | "messageId" | "threadRootId"
>;

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const latest = new Map<string, { queryClient: QueryClient; e: Target }>();
const generations = new Map<string, number>();
let lastGeneration = 0;
/** Own toggles in flight, per message id. */
const toggles = new Map<string, number>();
/** Refreshes held back by a toggle, per message id. */
const held = new Map<string, { queryClient: QueryClient; e: Target }>();

function cached(queryClient: QueryClient, e: Target): boolean {
  return messageCacheKeys(e).some((key) => !!queryClient.getQueryData(key));
}

/** Schedule a refresh of one message's reactions. */
export function refreshReactions(queryClient: QueryClient, e: Target): void {
  // Nothing on screen holds it: skip the request.
  if (!cached(queryClient, e)) return;
  latest.set(e.messageId, { queryClient, e });
  if (timers.has(e.messageId)) return;
  timers.set(
    e.messageId,
    setTimeout(() => {
      timers.delete(e.messageId);
      const next = latest.get(e.messageId);
      latest.delete(e.messageId);
      if (next) void run(next.queryClient, next.e);
    }, COALESCE_MS),
  );
}

async function run(queryClient: QueryClient, e: Target): Promise<void> {
  if ((toggles.get(e.messageId) ?? 0) > 0) {
    held.set(e.messageId, { queryClient, e });
    return;
  }
  const generation = ++lastGeneration;
  generations.set(e.messageId, generation);
  try {
    const next = await fetchReactions(e.workspaceId, e.messageId);
    if (generations.get(e.messageId) !== generation) return;
    // Gone: the delete's own `update` event marks the row.
    if (next === null) return;
    for (const key of messageCacheKeys(e)) {
      queryClient.setQueryData<ChatMessageDto[]>(key, (old) =>
        replaceReactions(old, e.messageId, next),
      );
    }
  } catch (err) {
    console.warn("[chat] reaction refresh failed", err);
  } finally {
    if (generations.get(e.messageId) === generation) {
      generations.delete(e.messageId);
    }
  }
}

/**
 * The reader started a toggle on `messageId`. A refresh already in flight
 * may answer from before it, so its answer is dropped and it runs again
 * once the toggle settles.
 */
export function beginReactionToggle(
  queryClient: QueryClient,
  e: Target,
): void {
  toggles.set(e.messageId, (toggles.get(e.messageId) ?? 0) + 1);
  if (generations.has(e.messageId)) {
    generations.delete(e.messageId);
    held.set(e.messageId, { queryClient, e });
  }
}

/** The reader's toggle settled; run a refresh it held back, if any. */
export function endReactionToggle(messageId: string): void {
  const left = (toggles.get(messageId) ?? 1) - 1;
  if (left > 0) {
    toggles.set(messageId, left);
    return;
  }
  toggles.delete(messageId);
  const waiting = held.get(messageId);
  held.delete(messageId);
  if (waiting) refreshReactions(waiting.queryClient, waiting.e);
}

/** Forget every timer and counter; for tests. */
export function resetReactionRefresh(): void {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  latest.clear();
  generations.clear();
  toggles.clear();
  held.clear();
  lastGeneration = 0;
}
