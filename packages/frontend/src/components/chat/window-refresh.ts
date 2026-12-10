import type { QueryClient } from "@tanstack/react-query";
import {
  CHAT_PAGE_SIZE,
  fetchMessage,
  fetchMessages,
  type ChatMessageDto,
} from "@/api/chat";
import { chatKeys, lastSeqOf, mergeMessages, replaceMessage } from "./chat-cache";

/** A window holds at most ten pages, so re-reading it takes at most this. */
const MAX_WINDOW_PAGES = 10;

/**
 * Re-read a channel's detached window over its own range after a reconnect,
 * so the edits and deletes the outage swallowed show (`ready`). Forward
 * pages from just before its oldest row until past its newest, merged by
 * id; rows past the newest are not kept, so the window neither grows nor
 * meets the tail behind the reader's back. Nothing cached: no request.
 */
export async function rereadWindow(
  queryClient: QueryClient,
  workspaceId: string,
  channelId: string,
): Promise<void> {
  const key = chatKeys.window(channelId);
  const cached = queryClient.getQueryData<ChatMessageDto[]>(key);
  if (!cached || cached.length === 0) return;
  const newest = lastSeqOf(cached)!;
  let after = cached[0].seq - 1;
  let read: ChatMessageDto[] = [];
  try {
    for (let page = 0; page < MAX_WINDOW_PAGES; page++) {
      const batch = await fetchMessages(workspaceId, channelId, { after });
      read = mergeMessages(read, batch.filter((m) => m.seq <= newest));
      const last = lastSeqOf(batch);
      if (batch.length < CHAT_PAGE_SIZE || last === null || last >= newest) {
        break;
      }
      after = last;
    }
  } catch (err) {
    console.warn("[chat] window re-read failed", err);
    return;
  }
  // The window may have been dropped (Jump to latest) while this ran.
  queryClient.setQueryData<ChatMessageDto[]>(key, (old) =>
    old ? mergeMessages(old, read) : old,
  );
}

/**
 * A thread root in the window had a reply: re-read that one row, so its
 * reply count moves. Only when the root is in the window.
 */
export async function refreshWindowRoot(
  queryClient: QueryClient,
  workspaceId: string,
  channelId: string,
  rootId: string,
): Promise<void> {
  const key = chatKeys.window(channelId);
  const held = queryClient
    .getQueryData<ChatMessageDto[]>(key)
    ?.some((m) => m.id === rootId);
  if (!held) return;
  try {
    const root = await fetchMessage(workspaceId, rootId);
    if (root) {
      queryClient.setQueryData<ChatMessageDto[]>(key, (old) =>
        replaceMessage(old, root),
      );
    }
  } catch (err) {
    console.warn("[chat] window root refresh failed", err);
  }
}
